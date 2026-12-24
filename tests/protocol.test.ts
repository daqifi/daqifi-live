import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FrameDecoder } from '../src/protocol/frames.ts';
import { scpiError } from '../src/protocol/scpi.ts';
import { type BoardStatus, voltsPerCode } from '../src/protocol/status.ts';
import { Writer } from '../src/protocol/wire.ts';
import { encodeSample } from '../src/sim/board.ts';
import { Noise } from '../src/sim/signals.ts';

// Encoded by Google.Protobuf with Daqifi.Core's message class: see fixtures/generate.cs.
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const stream = fixture('stream.bin');
const masked = fixture('masked.bin');
const statusReply = fixture('status.bin');

const code = (sample: number, channel: number): number => (sample * 37 + channel * 401) % 4096;
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const join = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(parts.flatMap((part) => [...part]));

interface Row { ticks: number; mask: number; values: number[]; digital: number | null }

function collect(chunks: Iterable<Uint8Array>): { rows: Row[]; statuses: BoardStatus[]; damaged: number } {
  const rows: Row[] = [];
  const statuses: BoardStatus[] = [];
  let damaged = 0;
  const decoder = new FrameDecoder({
    sample: (s) => rows.push({
      ticks: s.ticks, mask: s.mask, values: [...s.values.subarray(0, s.count)], digital: s.hasDigital ? s.digital : null,
    }) > 0,
    damaged: () => damaged++,
    status: (status) => statuses.push(status),
  });
  for (const chunk of chunks) decoder.push(chunk);
  decoder.finish();
  return { rows, statuses, damaged };
}

function* split(data: Uint8Array, size: () => number): Generator<Uint8Array> {
  for (let at = 0; at < data.length;) {
    const next = Math.min(data.length, at + Math.max(1, size()));
    yield data.slice(at, next);
    at = next;
  }
}

test('every sample of a 16-input stream decodes to its codes', () => {
  const { rows, damaged } = collect([stream]);
  assert.equal(rows.length, 2000);
  assert.equal(damaged, 0);
  for (const [n, row] of rows.entries()) {
    assert.equal(row.ticks, (4_294_000_000 + n * 42_000) % 2 ** 32);
    assert.deepEqual(row.values, Array.from({ length: 16 }, (_, c) => code(n, c)));
  }
});

test('the result does not depend on where the reads are cut', () => {
  const whole = collect([stream]).rows;
  const noise = new Noise(7);
  for (const size of [() => 1, () => 7, () => 64, () => 4096, () => Math.floor(Math.abs(noise.next()) * 200)]) {
    const { rows, damaged } = collect(split(stream, size));
    assert.deepEqual(rows, whole);
    assert.equal(damaged, 0);
  }
});

test('a missing input comes with a mask, and digital data with its bits', () => {
  const { rows } = collect(split(masked, () => 11));
  assert.equal(rows.length, 300);
  for (const [n, row] of rows.entries()) {
    const missing = n % 10 === 9 ? Math.floor(n / 10) % 8 : -1;
    assert.equal(row.mask, missing < 0 ? 0 : 0xff & ~(1 << missing));
    assert.deepEqual(row.values, [0, 1, 2, 3, 4, 5, 6, 7].filter((c) => c !== missing).map((c) => code(n, c)));
    assert.equal(row.digital, n % 3 === 0 ? n : null);
  }
});

test('the simulated board writes the same bytes as Google.Protobuf', () => {
  const writer = new Writer();
  const values = new Int16Array(16);
  const frames: Uint8Array[] = [];
  for (let n = 0; n < 2000; n++) {
    for (let c = 0; c < 16; c++) values[c] = code(n, c);
    frames.push(encodeSample(writer.reset(), (4_294_000_000 + n * 42_000) >>> 0, values, 0, 16, 0xffff));
  }
  assert.deepEqual(Buffer.concat(frames), Buffer.from(stream));
});

test('the status reply decodes, whole or cut anywhere', () => {
  for (let cut = 0; cut < statusReply.length; cut++) {
    const { statuses, rows } = collect([statusReply.slice(0, cut), statusReply.slice(cut)]);
    assert.equal(statuses.length, 1, `cut at ${cut}`);
    assert.equal(rows.length, 0, `cut at ${cut}`);
    const [status] = statuses;
    assert.equal(status.timestampHz, 42_000_000);
    assert.equal(status.analogInputs, 16);
    assert.equal(status.adcCodes, 4096);
    assert.equal(status.enabledMask, 0x8005);
    assert.equal(status.temperature, -4);
    assert.equal(status.name, 'Bench 3');
    assert.equal(status.partNumber, 'Nq1');
    assert.equal(status.firmware, '3.10.0');
    assert.equal(status.serial, '7E28000000000123');
    assert.equal(status.portRange.length, 16);
  }
});

test('INV-028: volts follow the range and the calibration that the board reports', () => {
  const [status] = collect([statusReply]).statuses;
  const { gain, offset } = voltsPerCode(status, 3);
  assert.ok(Math.abs(2048 * gain + offset - (2.5 * 1.003 - 0.006)) < 1e-6);
});

test('echoed text and prompts before the first frame are stepped over', () => {
  for (const noise of ['SYSTem:SYSInfoPB?\r\n', 'DAQIFI> ', 'SYSTem:StartStreamData 1000\r\nDAQIFI> ', '\r\n']) {
    const { statuses } = collect([join(text(noise), statusReply)]);
    assert.equal(statuses.length, 1, noise);
    const { rows } = collect([join(text(noise), stream.slice(0, 4300))]);
    assert.ok(rows.length >= 99, `${noise}: ${rows.length}`);
  }
});

test('INV-025: lost bytes cost a few samples, not the stream', () => {
  const noise = new Noise(3);
  let good = 0;
  const trials = 200;
  for (let trial = 0; trial < trials; trial++) {
    const at = 2000 + Math.floor(Math.abs(noise.next()) * 60_000);
    const lost = 1 + Math.floor(Math.abs(noise.next()) * 60);
    const { rows } = collect(split(join(stream.slice(0, at), stream.slice(at + lost)), () => 512));
    const right = rows.filter((row) => row.values.length === 16
      && row.values.every((value, c) => value === code(((row.ticks - 4_294_000_000) >>> 0) / 42_000, c)));
    assert.ok(right.length >= 1990, `trial ${trial}: ${right.length}`);
    good += right.length;
  }
  assert.ok(good / trials > 1996);
});

test('random bytes never throw and never stall the stream behind them', () => {
  const noise = new Noise(11);
  for (let trial = 0; trial < 200; trial++) {
    const garbage = Uint8Array.from({ length: 1 + trial }, () => Math.floor(Math.abs(noise.next()) * 256));
    const { rows } = collect(split(join(garbage, stream), () => 512));
    assert.ok(rows.length >= 1900, `trial ${trial}: ${rows.length}`);
  }
});

test('the reply behind a stop ends the stream, also behind a message that was cut off', () => {
  const frame = encodeSample(new Writer(), 42_000, Int16Array.of(48, 13, 10), 0, 3, 0b111);
  // A shorter cut takes the answer for the rest of its message. The page then asks again.
  for (const cut of [0, 5, 8]) {
    for (const [text, on] of [['0\r\n', false], ['1\r\n', true]] as const) {
      const seen: (string | boolean)[] = [];
      const decoder = new FrameDecoder({
        sample: () => seen.push('sample') > 0, damaged: () => void seen.push('damaged'), status: () => {}, streaming: (state) => void seen.push(state),
      });
      decoder.reset('samples');
      const bytes = [...frame, ...frame.subarray(0, frame.length - cut), ...new TextEncoder().encode(text)];
      for (const byte of bytes) decoder.push(Uint8Array.of(byte));
      if (cut > 0) {
        assert.deepEqual([seen, decoder.endsWithReply], [['sample'], true]);
        decoder.finish();
      }
      assert.deepEqual(seen, cut === 0 ? ['sample', 'sample', on] : ['sample', 'damaged', on]);
      assert.equal(decoder.endsWithReply, false);
    }
  }
});

test('error lines are read in both forms', () => {
  assert.deepEqual(scpiError('0,"No error"'), { code: 0, text: 'No error' });
  assert.deepEqual(scpiError('**ERROR: -222, "Data out of range"'), { code: -222, text: 'Data out of range' });
  assert.equal(scpiError('1'), null);
});
