import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestedName } from '../src/data/csv.ts';
import { MISSING, SampleStore } from '../src/data/store.ts';
import type { Sample } from '../src/protocol/frames.ts';
import { FrameDecoder } from '../src/protocol/frames.ts';
import { Writer } from '../src/protocol/wire.ts';
import { SampleClock } from '../src/session/clock.ts';
import { MEMORY_FULL, Recording, type RecordingSetup } from '../src/session/recording.ts';
import { encodeSample } from '../src/sim/board.ts';
import { Noise } from '../src/sim/signals.ts';

const HZ = 42_000_000;
const PERIOD = 42_000; // 1,000 Hz

const input = (channel: number) => ({ name: `AI${channel}`, channel, gain: 5 / 4096, offset: 0, label: '' });
const line = (channel: number) => ({ name: `DIO${channel}`, channel, label: '' });
const setup = (more: Partial<RecordingSetup> = {}): RecordingSetup => ({
  analog: [input(0)], digital: [line(0)], requestedHz: 1000, timestampHz: HZ, adcCodes: 4096, monitoringPaused: false,
  firmware: '3.10.0', simulated: false, limitBytes: 1024 * 1024, ...more,
});

/** Sends whole messages through the decoder into a recording, as the session does. */
function feed(recording: Recording, ...parts: Uint8Array[]): FrameDecoder {
  const decoder = new FrameDecoder({
    sample: (sample: Sample) => recording.add(sample), damaged: () => recording.addDamage(), status: () => assert.fail(),
  });
  decoder.reset('samples');
  for (const part of parts) decoder.push(part);
  return decoder;
}
/** The message of sample `n`: codes for the inputs that are present, and the digital levels or null. */
const message = (n: number, codes: (number | null)[], levels: number | null, start = 1): Uint8Array => {
  const present = codes.reduce((mask: number, code, i) => (code === null ? mask : mask | (1 << i)), 0);
  return encodeSample(new Writer(), (start + n * PERIOD) >>> 0 || 1, codes.map((code) => code ?? 0), 0, codes.length, present, levels ?? -1);
};
const counts = ({ samples, missing, damaged, incomplete, late }: Recording) => ({ samples, missing, damaged, incomplete, late });
const good = { missing: 0, damaged: 0, incomplete: 0, late: 0 };

test('INV-024: time stays right when the counter of the board wraps', () => {
  const clock = new SampleClock(HZ, 1000);
  const first = 2 ** 32 - 5 * PERIOD;
  const seconds = [0, 1, 2, 3, 4, 5, 6, 9, 10].map((n) => clock.next((first + n * PERIOD) >>> 0, n));
  assert.deepEqual(seconds, [0, 1, 2, 3, 4, 5, 6, 9, 10].map((n) => n / 1000));
  assert.equal(clock.missing, 2);
});

test('INV-024: a computer that slept for ten minutes leaves a gap of ten minutes', () => {
  const recording = new Recording(setup({ digital: [] }));
  const add = (n: number, now: number): boolean => recording.add(
    { ticks: (1 + n * PERIOD) >>> 0, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 }, now);
  // The samples come up to three seconds late, and the clock of the computer is set back by an hour.
  for (const [n, now] of [[0, 0], [1, 1], [2, 2], [600_000, 603_000], [600_001, 603_000], [600_002, -3_000_000], [600_003, -3_000_000]]) {
    assert.equal(add(n, now), true, `${n}`);
  }
  assert.deepEqual([recording.samples, recording.missing, recording.damaged, recording.store.latest], [7, 599_997, 0, 600.003]);
});

test('INV-024: the length stays right when the page pauses, although old samples wait in the board', () => {
  for (const hz of [1000, 100]) {
    const period = HZ / hz;
    for (const pause of [10, 45, 60, 120, 300, 600, 7200]) {
      const clock = new SampleClock(HZ, hz);
      let seconds = 0;
      const read = (n: number, now: number): void => {
        const ticks = (1 + n * period) >>> 0 || 1;
        assert.ok(clock.accepts(ticks, now), `${hz} Hz, ${pause} s, sample ${n}`);
        seconds = clock.next(ticks, now);
      };
      const last = 200 * hz; // the recording has run for 200 seconds
      const drift = 1.0001; // the clocks of the board and the computer differ
      for (let n = 0; n <= last; n++) read(n, (n / hz) * 1000 * drift);
      const resumed = (200 + pause) * 1000 * drift;
      for (let n = 1; n <= 5 * hz; n++) read(last + n, resumed + n / 100); // these waited, and all come at once
      const next = last + pause * hz;
      for (let n = 0; n <= 5 * hz; n++) read(next + n, resumed + 100 + (n / hz) * 1000 * drift);
      assert.ok(Math.abs(seconds - (205 + pause)) < 1e-6, `${hz} Hz, ${pause} s: ${seconds}`);
    }
  }
});

test('INV-024: a clock that a person sets forward does not make a gap longer, once two minutes have passed', () => {
  const clock = new SampleClock(HZ, 10);
  const period = HZ / 10;
  let seconds = 0;
  for (let n = 0; n <= 3000; n++) if (n < 2500 || n > 2520) seconds = clock.next((1 + n * period) >>> 0, n * 100 + (n > 1000 ? 3_600_000 : 0));
  assert.deepEqual([seconds, clock.missing], [300, 21]);
});

test('INV-023, INV-024: a clock that was just set forward does not make a gap longer', () => {
  // [clock set forward by, seconds until a sample is lost]
  for (const [forward, later] of [[60, 5], [3600, 5], [3600, 59], [86_400, 5]]) {
    const recording = new Recording(setup({ digital: [], limitBytes: 1e8 }));
    for (let n = 0; n <= 200_000; n++) {
      if (n === (95 + later) * 1000) continue;
      const kept = recording.add({ ticks: (1 + n * PERIOD) >>> 0 || 1, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 },
        1e12 + n + (n > 95_000 ? forward * 1000 : 0));
      assert.ok(kept);
    }
    assert.deepEqual([recording.store.latest, recording.missing], [200, 1], `${forward} s, ${later} s later`);
  }
});

test('INV-023, INV-024: a clock that was set forward is found out, also at a rate where several gaps fit', () => {
  // At 5,860 Hz the counter wraps seven times in a whole number of periods, so the stamps fit 0 and 35 wraps.
  const period = 7168;
  for (const lost of [43_000, 52_740]) { // 3.3 s and 5 s after the change
    const recording = new Recording(setup({ digital: [], requestedHz: 5860, limitBytes: 1e8 }));
    for (let n = 0; n <= 58_600; n++) {
      if (n === lost) continue;
      const ms = (n * period * 1000) / HZ;
      // The samples come in lumps of 50 ms, as from a busy browser.
      recording.add({ ticks: (1 + n * period) >>> 0 || 1, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 },
        1e12 + Math.ceil(ms / 50) * 50 + (n >= 23_440 ? 3_600_000 : 0));
    }
    assert.deepEqual([recording.store.latest, recording.missing], [(58_600 * period) / HZ, 1], String(lost));
  }
});

test('INV-023, INV-024: samples that waited during a sleep do not hide its length', () => {
  const period = 7168; // the same rate, where the stamps cannot tell
  const hz = HZ / period;
  for (const wake of [0, 20, 100, 400, 550, 2000]) { // the samples from before the sleep take this many milliseconds to arrive
    const recording = new Recording(setup({ digital: [], requestedHz: 5860, limitBytes: 1e8 }));
    const at = (n: number, now: number): boolean =>
      recording.add({ ticks: (1 + n * period) >>> 0 || 1, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 }, 1e12 + now);
    const asleep = Math.round(10 * hz);
    const waiting = Math.round(0.5 * hz);
    const awake = Math.round(1210 * hz);
    for (let n = 0; n <= asleep; n++) at(n, (n * 1000) / hz);
    for (let n = 1; n <= waiting; n++) at(asleep + n, 1_210_000 + (n / waiting) * wake - wake - 1);
    for (let n = 0; n <= hz; n++) at(awake + n, 1_210_000 + (n * 1000) / hz);
    assert.equal(recording.missing, awake - asleep - waiting - 1, `${wake} ms`);
  }
});

test('INV-023, INV-024: a short gap between samples that waited is not taken for the pause of the page', () => {
  const recording = new Recording(setup({ digital: [], requestedHz: 100 }));
  for (let n = 0; n <= 26_500; n++) {
    if (n === 20_200 || (n > 20_500 && n < 26_000)) continue; // one is lost, and then the buffers were full
    const now = n > 20_000 && n < 26_000 ? 260_000 : n * 10;
    const kept = recording.add({ ticks: (1 + n * 420_000) >>> 0 || 1, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 }, 1e12 + now);
    assert.ok(kept, String(n));
  }
  assert.deepEqual([recording.store.latest, recording.missing], [265, 5500]);
});

test('INV-023, INV-024: a clock that is corrected when the computer wakes up does not change the gap', () => {
  for (const correction of [-300, 300]) {
    const recording = new Recording(setup({ digital: [], limitBytes: 1e8 }));
    for (let n = 0; n <= 900_000; n++) {
      if (n > 100_000 && n < 700_000) continue;
      recording.add({ ticks: (1 + n * PERIOD) >>> 0 || 1, count: 1, values: Int32Array.of(5), mask: 0, hasDigital: false, digital: 0 },
        1e12 + n + (n >= 700_000 ? correction * 1000 : 0));
    }
    // Two samples do not fit the clock, and the third one is believed.
    assert.deepEqual([recording.store.latest, recording.missing], [900, 599_999 + 2], String(correction));
  }
});

test('INV-030: a time in a gap has no value', () => {
  const recording = new Recording(setup());
  feed(recording, ...[0, 1, 2, 3, 9, 10].map((n) => message(n, [n], 0)));
  const code = (ms: number): number | null | undefined => recording.at(ms / 1000)?.codes[0];
  assert.deepEqual([0, 1.4, 3, 4, 6, 8, 9, 10, 12].map(code), [0, 1, 3, 3, undefined, 9, 9, 10, 10]);
});

test('INV-023, INV-056: a stamp of 0, which the board sends as 1, moves neither the rate nor the raster', () => {
  const period = 8536; // 4,921 Hz, as the board rounds it
  for (let zeroAt = 0; zeroAt < 5; zeroAt++) {
    const clock = new SampleClock(HZ, 4921);
    const stamps = [0, 1, 2, 3, 4, 5, 16, 17, 18].map((n) => ((n - zeroAt) * period) >>> 0 || 1);
    for (const [i, ticks] of stamps.entries()) {
      assert.ok(clock.accepts(ticks, i), `${zeroAt}: ${i}`);
      clock.next(ticks, i);
    }
    assert.deepEqual([clock.rate, clock.missing], [HZ / period, 10], String(zeroAt));
  }
});

test('INV-023: missing samples are counted from the time stamps and not filled', () => {
  const recording = new Recording(setup());
  feed(recording, ...[0, 1, 2, 6, 7].map((n) => message(n, [n], 1)));
  assert.deepEqual(counts(recording), { ...good, samples: 5, missing: 3 });
  assert.deepEqual([...recording.store.runs()].flatMap((run) => Array.from({ length: run.length }, (_, i) => run.time(i))), [0, 0.001, 0.002, 0.006, 0.007]);
  feed(recording, ...[8, 9].map((n) => message(n, [n], 1)));
  assert.equal(recording.missing, 3, 'good samples do not reset the count');
});

test('INV-056: the measured rate comes from the time stamps', () => {
  // The board rounds the period up to whole cycles of its 10.5 MHz timer: 4,921 Hz becomes 4,920.3 Hz.
  const recording = new Recording(setup({ requestedHz: 4921 }));
  const period = Math.ceil(10_500_000 / 4921) * 4;
  const at = (n: number) => encodeSample(new Writer(), 1 + n * period, [5], 0, 1, 1, 0);
  feed(recording, at(0));
  assert.equal(recording.measuredHz, null, 'one sample says nothing about the rate');
  feed(recording, at(1000));
  assert.equal(recording.measuredHz, null, 'the first two samples have a gap between them');
  assert.equal(recording.missing, 999);
  feed(recording, at(1001));
  assert.equal(recording.measuredHz!.toFixed(1), '4920.3');
  assert.equal(recording.missing, 999);
});

test('INV-025: a cut message is one damaged part, and the next samples are kept', () => {
  const recording = new Recording(setup());
  const messages = Array.from({ length: 20 }, (_, n) => message(n, [100 + n], n % 2));
  feed(recording, ...messages.slice(0, 5), messages[5].slice(0, 7), ...messages.slice(6)).finish();
  assert.deepEqual(counts(recording), { ...good, samples: 19, missing: 1, damaged: 1 });
});

test('INV-025: a last message that is cut off counts as one damaged part', () => {
  const recording = new Recording(setup());
  feed(recording, message(0, [1], 0), message(1, [2], 0), message(2, [3], 0).slice(0, 6)).finish();
  assert.deepEqual(counts(recording), { ...good, samples: 2, damaged: 1 });
});

test('INV-064: a whole last message without its digital reading is incomplete, and not damaged', () => {
  const recording = new Recording(setup());
  feed(recording, message(0, [1], 1), message(1, [2], null)).finish();
  assert.deepEqual(counts(recording), { ...good, samples: 2, incomplete: 1 });
  assert.deepEqual(recording.store.at(1), { seconds: 0.001, codes: [2], levels: null });
  assert.equal(recording.nothingLost, false);
});

test('INV-064: a sample without one analog input keeps the others and counts once', () => {
  const recording = new Recording(setup({ analog: [input(0), input(3), input(5)] }));
  feed(recording, message(0, [1, 2, 3], 1), message(1, [4, null, 6], 1), message(2, [null, null, null], 1));
  assert.deepEqual(counts(recording), { ...good, samples: 3, incomplete: 2 });
  assert.deepEqual(recording.store.at(0.001)!.codes, [4, null, 6]);
  assert.deepEqual(recording.store.at(0.002), { seconds: 0.002, codes: [null, null, null], levels: 1 });
});

test('INV-062: only the digital lines that were chosen are kept', () => {
  const recording = new Recording(setup({ analog: [], digital: [line(0), line(4)] }));
  feed(recording, message(0, [], 0b10011), message(1, [], 0b00010));
  assert.deepEqual([recording.store.at(0)!.levels, recording.store.at(1)!.levels], [0b10001, 0]);
});

test('INV-025: bytes that look like a sample with a wrong time never move the recording', () => {
  const noise = new Noise(5);
  let kept = 0;
  for (let trial = 0; trial < 2000; trial++) {
    const analog = [0, 1, 2, 3].slice(0, 1 + (trial % 4)).map(input);
    const recording = new Recording(setup({ analog }));
    const all = Buffer.concat(Array.from({ length: 300 }, (_, n) => message(n, analog.map((_, c) => (n * 37 + c * 401) % 4096), n & 1, 4_294_000_000)));
    const at = 200 + Math.floor(Math.abs(noise.next()) * 1500);
    const lost = 1 + Math.floor(Math.abs(noise.next()) * 60);
    feed(recording, all.subarray(0, at), all.subarray(at + lost)).finish();
    assert.equal(recording.store.latest, 0.299, `trial ${trial}`);
    assert.equal(recording.samples + recording.missing, 300, `trial ${trial}`);
    assert.ok(recording.damaged <= 2, `trial ${trial}: ${recording.damaged}`);
    kept += recording.samples;
  }
  assert.ok(kept / 2000 > 297, `${kept / 2000}`);
});

test('INV-025: wrong stamps now and then are each refused, and nine in a row are not taken for noise', () => {
  const clock = new SampleClock(HZ, 1000);
  const add = (ticks: number, now: number): number | null => (clock.accepts(ticks >>> 0, now) ? clock.next(ticks >>> 0, now) : null);
  for (let n = 0; n < 500; n++) {
    assert.equal(add(1 + n * PERIOD, n), n / 1000);
    // No two of them lie on one raster, and the first one is from before the start.
    if (n % 20 === 0) assert.equal(add(1 + n * PERIOD - 7000 * (n + 1) - n * n, n), null, `behind sample ${n}`);
  }
  assert.equal(clock.missing, 0);
  const strange = Array.from({ length: 9 }, (_, i) => add(500 * PERIOD + 11_003 * (i + 1) + 997 * i * i, 500 + i));
  assert.deepEqual(strange.map((seconds) => seconds === null), [...Array.from({ length: 8 }, () => true), false], 'the recording goes on');
});

test('INV-023, INV-056: the late stamps of older firmware change neither the rate nor the count', () => {
  // 4,921 Hz is 4,920.3 Hz on the board. Each stamp is up to 20 microseconds late.
  const [period, noise] = [8536, new Noise(9)];
  const clock = new SampleClock(HZ, 4921, false);
  let [taken, seconds] = [0, 0];
  for (let n = 0; n < 50_000; n++) {
    if (n % 5000 > 4990) continue; // nine lost samples, ten times
    const ticks = (4_000_000_000 + n * period + Math.floor(Math.abs(noise.next()) * 840)) >>> 0;
    assert.ok(clock.accepts(ticks, n / 4.9203), String(n));
    seconds = clock.next(ticks, n / 4.9203);
    taken = n;
  }
  assert.equal(clock.missing, 81, 'the last nine have no sample behind them');
  assert.ok(Math.abs(seconds - (taken * period) / HZ) < 20e-6, `${seconds} s`);
  assert.ok(Math.abs(clock.rate! / (HZ / period) - 1) < 1e-4, `${clock.rate} Hz`);
});

test('INV-025, INV-056: a wrong stamp in one of the first samples costs a few samples, and moves neither the time nor the rate', () => {
  // The bytes behind a sample that is refused are looked at one by one, and some of them read as a sample at tick 0.
  // So the sweep goes through the decoder. The far ones made a wrong number of wraps of the counter fit.
  const offsets = [...Array.from({ length: 401 }, (_, i) => i - 200), -1498, -1239, -1225, -881, -511, 875, 889].filter((offset) => offset !== 0);
  for (const [requestedHz, period] of [[1000, PERIOD], [4921, 8536]]) {
    for (const damaged of [1, 2]) {
      for (const start of [1, 2 ** 32 - 50 * period - 9]) {
        for (const wrong of offsets) {
          const recording = new Recording(setup({ requestedHz }));
          const stamp = (n: number): number => (start + n * period + (n === damaged ? wrong : 0)) >>> 0 || 1;
          feed(recording, ...Array.from({ length: 60 }, (_, n) => encodeSample(new Writer(), stamp(n), [(n * 37) % 4096], 0, 1, 1, n & 1)));
          const at = `${requestedHz} Hz, sample ${damaged} off by ${wrong}, from ${start}`;
          assert.ok(recording.samples >= 54, `${at}: ${recording.samples} samples`);
          assert.equal(recording.samples + recording.missing, 60, at);
          assert.equal(recording.measuredHz, HZ / period, at);
          assert.ok(Math.abs(recording.store.latest - (59 * period) / HZ) < 1e-9, `${at}: ${recording.store.latest} s`);
        }
      }
    }
  }
});

test('INV-048, INV-058, INV-027: at the memory limit the recording ends and keeps everything', () => {
  const recording = new Recording(setup({ limitBytes: 1 })); // one block: 4,096 samples
  const all = Array.from({ length: 4136 }, (_, n) => message(n, [n % 4096], 0));
  const decoder = feed(recording, ...all.slice(0, 4096));
  assert.equal(recording.ended, false, 'a sample that fits does not end it');
  feed(recording, ...all.slice(4096));
  recording.end('stopped');
  decoder.finish();
  assert.deepEqual(counts(recording), { ...good, samples: 4096, late: 40 });
  assert.equal(recording.endReason, MEMORY_FULL);
  assert.equal(recording.store.at(0)!.seconds, 0);
  assert.equal(recording.nothingLost, true);
  recording.addDamage();
  assert.equal(recording.damaged, 0, 'damage after the end is no part of the recording');
});

test('INV-048: the limit counts the memory that the samples really take', () => {
  const sizeOf = (value: unknown): number => (ArrayBuffer.isView(value) ? value.byteLength
    : typeof value === 'object' && value !== null ? Object.values(value).reduce((sum: number, part) => sum + sizeOf(part), 0) : 0);
  for (const [channels, lines] of [[16, 0xffff], [1, 0], [0, 1]]) {
    const store = new SampleStore(channels, lines, 1e9);
    for (let n = 0; n < 5000; n++) store.append(n / 1000, new Int32Array(channels), lines);
    assert.equal(store.bytes, sizeOf(store), `${channels} analog inputs, lines ${lines}`);
  }
});

test('INV-032: nothing was lost only when no count says otherwise', () => {
  const loss = (change: (recording: Recording) => void): boolean => {
    const recording = new Recording(setup());
    feed(recording, message(0, [1], 0));
    change(recording);
    return recording.nothingLost;
  };
  assert.equal(loss((recording) => { recording.boardDropped = 0; }), true);
  assert.equal(loss((recording) => feed(recording, message(2, [1], 0))), false);
  assert.equal(loss((recording) => recording.addDamage()), false);
  assert.equal(loss((recording) => feed(recording, message(1, [1], null))), false);
  assert.equal(loss((recording) => { recording.boardDropped = 12; }), false);
});

test('INV-029, INV-065: the summary shows every peak and every change of level, at every zoom', () => {
  const store = new SampleStore(1, 0b101, 64 * 1024 * 1024);
  const total = 100_000;
  for (let n = 0; n < total; n++) store.append(n / 1000, Int32Array.of(n === 54_321 ? 4000 : 2000), n === 33_333 ? 0b111 : 0b110);
  for (const [columns, span] of [[1000, 100], [1000, 60], [300, 100], [2000, 20]]) {
    const [min, max] = [new Int16Array(columns), new Int16Array(columns)];
    const digital = { lows: new Uint16Array(columns), highs: new Uint16Array(columns) };
    for (const [at, spike, pulse] of [[54.321, 4000, null], [33.333, null, 1]] as const) {
      const from = Math.max(0, Math.min(100 - span, at - span / 2));
      store.envelope(from, span / columns, columns, min, max, digital);
      if (spike) assert.equal(Math.max(...max), spike, `${columns} columns of ${span} s`);
      if (pulse) assert.equal(digital.highs.filter((highs) => highs & 1).length, 1, `${columns} columns of ${span} s`);
      assert.ok(digital.highs.every((highs) => (highs & 0b10) === 0), 'a line that was not chosen');
      assert.equal(Math.min(...min), 2000);
    }
  }
});

test('INV-029, INV-065: a peak and a pulse stay on their side of a gap, and at the edge of the window', () => {
  const store = new SampleStore(1, 1, 1e6);
  // 1,000 samples in the first second, a gap of two seconds, then a peak and a pulse in the first sample behind it.
  for (let n = 0; n < 6000; n++) store.append((n < 1000 ? n : n + 2000) / 1000, Int32Array.of(n === 1000 ? 4000 : 2000), n === 1000 ? 1 : 0);
  const slots = (from: number): { peaks: number[]; pulses: number[] } => {
    const [min, max] = [new Int16Array(100), new Int16Array(100)];
    const digital = { lows: new Uint16Array(100), highs: new Uint16Array(100) };
    store.envelope(from, 0.06, 100, min, max, digital);
    const all = Array.from({ length: 100 }, (_, i) => i);
    return { peaks: all.filter((i) => max[i] === 4000), pulses: all.filter((i) => digital.highs[i] === 1) };
  };
  assert.deepEqual(slots(0), { peaks: [50], pulses: [50] });
  assert.deepEqual(slots(1.02), { peaks: [33], pulses: [33] });
  assert.deepEqual(slots(2.999), { peaks: [0], pulses: [0] });
});

test('INV-029, INV-030, INV-065: with several inputs, the summary agrees with the samples themselves, at every zoom', () => {
  const [channels, lines, noLevels] = [3, 0b11, 1 << 16];
  const store = new SampleStore(channels, lines, 1e7);
  const samples: { time: number; codes: number[]; levels: number | null }[] = [];
  let seed = 1;
  const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
  for (let n = 0; n < 9000; n++) {
    // Lost samples: now and then some, and always the one between two blocks of memory.
    const lost = samples.length === 4096 ? 5 : random(700) === 0 ? 1 + random(60) : 0;
    const time = (samples.at(-1)?.time ?? -0.001) + 0.001 * (1 + lost);
    // Each input has its own range, and now and then no value for a while. So do the lines.
    const codes = Array.from({ length: channels }, (_, c) => (Math.floor(n / 37) % 11 === c + 2 ? MISSING : 1000 * c + random(900)));
    const levels = Math.floor(n / 50) % 9 === 4 ? null : random(40) === 0 ? random(4) : 0b01;
    samples.push({ time, codes, levels });
    store.append(time, Int32Array.from(codes), levels, lost > 0);
  }
  const without = ({ codes, levels }: (typeof samples)[number]): number =>
    codes.reduce((mask, code, c) => (code === MISSING ? mask | (1 << c) : mask), levels === null ? noLevels : 0);

  // The arrays still have the result of the last window, as in the page.
  const [min, max] = [new Int16Array(channels * 100), new Int16Array(channels * 100)];
  const [digital, marks] = [{ lows: new Uint16Array(100), highs: new Uint16Array(100) }, new Uint32Array(100)];
  for (const width of [0.0004, 0.003, 0.02, 0.04, 0.3, 0.7]) {
    for (const from of [-width * 30.5, 0, 1.2345, 4.05, 6.789]) {
      store.envelope(from, width, 100, min, max, digital);
      store.gaps(from, width, 100, 0.0015, marks);
      const gaps = new Uint32Array(100);
      for (const [i, sample] of samples.entries()) {
        const column = Math.floor((sample.time - from) / width);
        if (i === 0 || column < 0 || column >= 100) continue;
        gaps[column] |= sample.time - samples[i - 1].time > 0.0015 ? 2 * noLevels - 1 : without(samples[i - 1]) & ~without(sample);
      }
      const where = `${width} s for each slot from ${from}`;
      assert.deepEqual(marks, gaps, where);
      for (let column = 0; column < 100; column++) {
        // A group of samples goes into the slot where it starts, and lasts half a slot at most.
        const start = from + column * width;
        const surely = samples.filter(({ time }) => time >= start + width * 0.501 && time < start + width * 0.999);
        const possibly = samples.filter(({ time }) => time >= start - 1e-9 && time < start + width * 1.501);
        for (let c = 0; c < channels; c++) {
          const codesOf = (some: typeof samples): number[] => some.map(({ codes }) => codes[c]).filter((code) => code !== MISSING);
          const [low, high, inside, around] = [min[c * 100 + column], max[c * 100 + column], codesOf(surely), codesOf(possibly)];
          assert.ok(low <= Math.min(32767, ...inside) && high >= Math.max(-32768, ...inside), `input ${c}, slot ${column}: a value is not there, ${where}`);
          assert.ok(low >= Math.min(32767, ...around) && high <= Math.max(-32768, ...around), `input ${c}, slot ${column}: a value too many, ${where}`);
        }
        const levelsOf = (some: typeof samples): [number, number] => some.reduce<[number, number]>(([highs, lows], { levels }) =>
          (levels === null ? [highs, lows] : [highs | levels, lows | (~levels & lines)]), [0, 0]);
        const [[highs, lows], [maybeHigh, maybeLow]] = [levelsOf(surely), levelsOf(possibly)];
        assert.ok((highs & ~digital.highs[column]) === 0 && (lows & ~digital.lows[column]) === 0, `slot ${column}: a level is not there, ${where}`);
        assert.ok((digital.highs[column] & ~maybeHigh) === 0 && (digital.lows[column] & ~maybeLow) === 0, `slot ${column}: a level too many, ${where}`);
      }
    }
  }
});

test('the reading line takes the nearest sample, also between two blocks of memory', () => {
  for (const gap of [0, 5]) {
    const store = new SampleStore(1, 1, 1e6);
    for (let n = 0; n < 5000; n++) store.append(n / 1000 + (n >= 4096 ? gap : 0), Int32Array.of(n), n >= 4096 ? 1 : 0);
    assert.deepEqual(store.at(4.0951), { seconds: 4.095, codes: [4095], levels: 0 });
    assert.equal(store.at(4.096 + gap - 0.0001)!.levels, 1);
    assert.equal(store.at(-1)!.codes[0], 0);
    assert.equal(store.at(99)!.codes[0], 4999);
  }
});

test('INV-030: missing samples and missing levels leave empty slots', () => {
  const recording = new Recording(setup());
  feed(recording, ...Array.from({ length: 1000 }, (_, n) => n).filter((n) => n < 400 || n >= 500)
    .map((n) => message(n, [2000], n >= 700 && n < 800 ? null : 1)));
  const [min, max] = [new Int16Array(100), new Int16Array(100)];
  const digital = { lows: new Uint16Array(100), highs: new Uint16Array(100) };
  recording.store.envelope(0, 0.01, 100, min, max, digital);
  const empty = Array.from({ length: 100 }, (_, i) => i);
  assert.deepEqual(empty.filter((i) => max[i] < min[i]), empty.slice(40, 50));
  assert.deepEqual(empty.filter((i) => !digital.lows[i] && !digital.highs[i]), [...empty.slice(40, 50), ...empty.slice(70, 80)]);
  assert.ok(digital.lows.every((lows) => lows === 0), 'a missing level is not low');
});

test('INV-055: the file name has the local time of the start, with its difference from UTC', (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  t.mock.timers.enable({ apis: ['Date'] });
  for (const [place, utc, name] of [
    ['America/Denver', '2026-12-24T23:21:34Z', '2026-12-24-16-21-34-0700'],
    // The clocks go back at 2:00, so the hour from 1:00 comes two times in this night.
    ['America/Denver', '2026-11-01T07:30:00Z', '2026-11-01-01-30-00-0600'],
    ['America/Denver', '2026-11-01T08:30:00Z', '2026-11-01-01-30-00-0700'],
    ['Asia/Kolkata', '2026-12-24T23:21:34Z', '2026-12-25-04-51-34+0530'],
    ['America/St_Johns', '2026-12-24T23:21:34Z', '2026-12-24-19-51-34-0330'],
    ['UTC', '2026-12-24T23:21:34Z', '2026-12-24-23-21-34+0000'],
  ]) {
    process.env.TZ = place;
    t.mock.timers.setTime(Date.parse(utc));
    const recording = new Recording(setup());
    process.env.TZ = 'America/New_York'; // a laptop can move to another zone before the person saves
    assert.equal(suggestedName(recording), `daqifi-${name}-1000Hz-fw3.10.0-missing0.csv`, `${place}, ${utc}`);
  }
});
