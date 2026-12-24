import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvParts } from '../src/data/csv.ts';
import { FrameDecoder } from '../src/protocol/frames.ts';
import { Writer } from '../src/protocol/wire.ts';
import { Recording } from '../src/session/recording.ts';
import { encodeSample } from '../src/sim/board.ts';

const HZ = 42_000_000;
const CHANNELS = 16;

/** What the board measured at tick `n`. Neighbours and channels differ, so that a mix-up of any two is found. */
const codeOf = (n: number, channel: number): number => (Math.imul(n * CHANNELS + channel, 2_654_435_761) >>> 13) & 4095;
const levelsOf = (n: number): number => Math.imul(n + 1, 40_503) & 0xffff;
/** Ticks whose sample never arrives, whose sample has no digital reading, and whose sample lacks one analog input. */
const isLost = (n: number): boolean => n % 50_000 > 49_700 || n % 9973 === 5000;
const hasLines = (n: number): boolean => n % 7919 !== 100;
const lackingInput = (n: number): number | null => (n % 6007 === 200 ? n % CHANNELS : null);

const inputs = Array.from({ length: CHANNELS }, (_, channel) => ({
  name: `AI${channel}`, channel, label: '', gain: (5 / 4096) * (0.97 + channel * 0.004), offset: (channel - 8) * 0.0031,
}));
const lines = Array.from({ length: CHANNELS }, (_, channel) => ({ name: `DIO${channel}`, channel, label: '' }));

/**
 * Sends samples as bytes through the decoder into a recording, saves it, and works back from each cell of the file
 * to what the board had measured. Nothing in the file is compared with what the page says about itself.
 * `spoil` changes the file first, to show that a fault in it is found.
 */
function prove(ticks: number, requestedHz: number, period: number, spoil = (part: string): string => part): { rows: number; megabytes: number; missing: number; incomplete: number } {
  const recording = new Recording({
    analog: inputs, digital: lines, requestedHz, timestampHz: HZ, adcCodes: 4096, monitoringPaused: true,
    firmware: '3.10.0', simulated: false, limitBytes: 2 ** 40,
  });
  const decoder = new FrameDecoder({ sample: (sample) => recording.add(sample, now), damaged: () => assert.fail('damaged'), status: () => assert.fail() });
  decoder.reset('samples');
  let now = 0; // the clock of the computer, in milliseconds
  const [writer, codes, first] = [new Writer(), new Int32Array(CHANNELS), 4_000_000_000];
  let [sent, missing, incomplete, last] = [0, 0, 0, 0];
  for (let n = 0; n < ticks; n++) {
    now = (n * period * 1000) / HZ;
    if (isLost(n)) {
      missing++;
      continue;
    }
    const lacking = lackingInput(n);
    if (lacking !== null || !hasLines(n)) incomplete++;
    for (let c = 0; c < CHANNELS; c++) codes[c] = codeOf(n, c);
    const bytes = encodeSample(writer.reset(), (first + n * period) % 2 ** 32 || 1, codes, 0, CHANNELS, lacking === null ? 0xffff : 0xffff & ~(1 << lacking), hasLines(n) ? levelsOf(n) : -1);
    const cut = n % bytes.length; // most messages arrive in two parts
    decoder.push(bytes.subarray(0, cut));
    decoder.push(bytes.subarray(cut));
    sent++;
    last = n;
  }
  assert.deepEqual([recording.samples, recording.missing, recording.incomplete], [sent, missing - (ticks - 1 - last), incomplete]);

  let [n, rows, bytes, isFirst] = [0, 0, 0, true];
  for (const written of csvParts(recording)) {
    const part = spoil(written);
    bytes += part.length;
    assert.ok(part.endsWith('\r\n'));
    for (const row of part.slice(0, -2).split('\r\n')) {
      const cells = row.split(',');
      if (isFirst) {
        assert.deepEqual(cells, ['time_s', ...inputs.map(({ name }) => `${name} (V)`), ...lines.map(({ name }) => name)]);
        isFirst = false;
        continue;
      }
      while (isLost(n)) n++; // a missing sample has no row
      const fail = (cell: number): never => assert.fail(`tick ${n}, column ${cell}: ${row}`);
      if (cells.length !== 1 + 2 * CHANNELS) fail(cells.length);
      if (!/^\d+\.\d{6}$/.test(cells[0])) fail(0);
      if (Math.abs(Number(cells[0]) * HZ - n * period) > 0.5e-6 * HZ + 0.01) fail(0);
      for (let c = 0; c < CHANNELS; c++) {
        const cell = cells[1 + c];
        const { gain, offset } = inputs[c];
        const code = (Number(cell) - offset) / gain;
        const right = lackingInput(n) === c ? cell === '' : /^-?\d\.\d{4}$/.test(cell) && Math.round(code) === codeOf(n, c) && Math.abs(code - codeOf(n, c)) * gain < 0.0000501;
        if (!right) fail(1 + c);
        if (cells[1 + CHANNELS + c] !== (hasLines(n) ? String((levelsOf(n) >> c) & 1) : '')) fail(1 + CHANNELS + c);
      }
      n++;
      rows++;
    }
  }
  assert.equal(rows, sent);
  return { rows, megabytes: Math.round(bytes / 1e6), missing, incomplete };
}

// npm run prove-csv checks ten minutes, or the minutes that it gets.
const minutes = Number(process.env.CSV_MINUTES ?? 0.6);

test(`INV-023, INV-024, INV-039, INV-064, INV-066: each cell of the file leads back to what the board measured, over ${minutes} minutes`, (t) => {
  const { rows, megabytes, missing, incomplete } = prove(Math.round((minutes * 60 * HZ) / 8536), 4921, 8536); // the board rounds the period like this
  assert.ok(missing > 0 && incomplete > 0);
  t.diagnostic(`${rows} rows, ${megabytes} MB, ${missing} missing, ${incomplete} incomplete`);
});

test('INV-023, INV-024, INV-039: the same for two days at one sample per second, where a gap is longer than the counter of the board', () => {
  const { rows, missing } = prove(2 * 24 * 3600, 1, HZ);
  assert.ok(rows > 170_000 && missing > 800);
});

test('the check above finds one wrong cell, one missing row and one row too many', () => {
  const spoilt = (change: (rows: string[]) => void) => (): unknown => prove(6000, 4921, 8536, (part) => {
    const rows = part.split('\r\n');
    if (rows.length > 1000) change(rows);
    return rows.join('\r\n');
  });
  const cell = (row: number, column: number, change: (text: string) => string) => (rows: string[]): void => {
    const cells = rows[row].split(',');
    cells[column] = change(cells[column]);
    rows[row] = cells.join(',');
  };
  spoilt(() => {})();
  const faults: Record<string, (rows: string[]) => void> = {
    'a time that is no number': cell(513, 0, () => 'NaN'), 'no time in the first row': cell(0, 0, () => ''),
    'a time that is 2 µs late': cell(7, 0, (text) => (Number(text) + 0.000002).toFixed(6)),
    'a value that is one reading off': cell(9, 3, (text) => (Number(text) + 5 / 4096).toFixed(4)), 'no value': cell(9, 16, () => ''),
    'a value that is no number': cell(9, 1, () => 'NaN'), 'the other level': cell(9, 17, (text) => (text === '1' ? '0' : '1')),
    'one row less': (rows) => void rows.splice(20, 1), 'one row twice': (rows) => void rows.splice(20, 0, rows[20]),
    'no last row': (rows) => void rows.splice(-2, 1),
  };
  for (const [what, change] of Object.entries(faults)) assert.throws(spoilt(change), assert.AssertionError, what);
});

test('INV-039: four decimals keep all 4,096 readings of an input apart', () => {
  for (const { gain, offset } of inputs) {
    assert.equal(new Set(Array.from({ length: 4096 }, (_, code) => (code * gain + offset).toFixed(4))).size, 4096);
  }
});
