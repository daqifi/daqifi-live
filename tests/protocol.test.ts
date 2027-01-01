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

test('INV-025: the end of a line between two messages is not damage', () => {
  const newLine = text('\r\n');
  for (const size of [1, 4096]) {
    const { rows, statuses, damaged } = collect(split(join(statusReply, newLine, stream, newLine, stream), () => size));
    assert.deepEqual([statuses.length, rows.length, damaged], [1, 4000, 0]);
  }
});

test('INV-025: a new start forgets the message that was still open', () => {
  let samples = 0;
  let damaged = 0;
  const decoder = new FrameDecoder({
    sample: () => ++samples > 0, damaged: () => damaged++, status: () => assert.fail('a stream has no status'),
  });
  for (const open of [stream.slice(0, 20), join(stream.slice(0, 20), stream.slice(40, 50))]) {
    decoder.push(open);
    samples = damaged = 0;
    decoder.reset('samples');
    decoder.push(stream);
    assert.deepEqual([samples, damaged], [2000, 0]);
  }
  // Damage at the very start counts as well, although the recording before it ended with some.
  decoder.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0xff, 0xff));
  damaged = 0;
  decoder.reset('samples');
  decoder.push(stream.slice(5));
  assert.equal(damaged, 1);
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

test('INV-028: every number of the board counts for the volts of an input', () => {
  const body = new Writer().uint32(16, 42_000_000).uint32(17, 2).uint32(27, 65_536)
    .floats(25, [5, 10]).floats(29, [1, 0.5]).floats(31, [1, 1.25]).floats(32, [0, -0.25])
    .text(55, 'bench-host').text(66, 'Nq3').text(67, '2.0').take();
  const [status] = collect([new Writer().varint(body.length).raw(body).take()]).statuses;
  assert.deepEqual(voltsPerCode(status, 1), { gain: (10 / 65_536) * 1.25 * 0.5, offset: -0.25 });
  assert.deepEqual([status.hostName, status.partNumber, status.hardware], ['bench-host', 'Nq3', '2.0']);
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

test('INV-025: an answer between the samples or behind a stop is read, and never completes a message that was cut off', () => {
  const answer = (text: string): number[] => [...new TextEncoder().encode(text)];
  const run = (bytes: number[], whole: boolean): { seen: (string | boolean)[]; waits: boolean } => {
    const seen: (string | boolean)[] = [];
    const decoder = new FrameDecoder({
      sample: ({ values, count }) => seen.push(values.slice(0, count).join(' ')) > 0,
      damaged: () => void seen.push('damaged'), status: () => {}, streaming: (on) => void seen.push(on),
      answer: ({ streaming, target, sdLogging }) => void seen.push(`${streaming} ${target} ${sdLogging}`),
    });
    decoder.reset('samples');
    decoder.expectAnswer();
    for (const part of whole ? [bytes] : bytes.map((byte) => [byte])) decoder.push(Uint8Array.from(part));
    const waits = decoder.endsWithReply;
    if (waits) decoder.finish(); // the session does this when nothing more arrives
    return { seen, waits };
  };
  // The last one has codes that end like an answer: 24 is the byte 0x30, and -7 and 5 give 0x0d and 0x0a.
  for (const codes of [[48, 13, 10], [1, 2, 24], [2, 24, -7], [24, -7, 5]]) {
    const frame = [...encodeSample(new Writer(), 42_000, Int16Array.from(codes), 0, 3, 0b111)];
    const name = codes.join(' ');
    for (const whole of [true, false]) {
      for (const [text, on] of [
        ['0\r\n', false], ['1\r\n', true], ['1;0;0;-1\r\n', 'true 0 false'], ['1;2;1;-1\r\n', 'true 2 true'], ['0;0;0;-1\r\n', 'false 0 false'],
      ] as const) {
        assert.deepEqual(run([...frame, ...frame, ...answer(text)], whole).seen, [name, name, on]);
        for (let cut = 1; cut < frame.length; cut++) {
          const { seen } = run([...frame, ...frame.slice(0, -cut), ...answer(text)], whole);
          assert.deepEqual(seen, [name, 'damaged', on], `${name}: ${cut} bytes cut, ${whole ? 'in one read' : 'byte by byte'}`);
        }
      }
    }
  }
});

test('error lines are read in both forms', () => {
  assert.deepEqual(scpiError('0,"No error"'), { code: 0, text: 'No error' });
  assert.deepEqual(scpiError('**ERROR: -222, "Data out of range"'), { code: -222, text: 'Data out of range' });
  assert.equal(scpiError('1'), null);
});
