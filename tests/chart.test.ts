import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Recording } from '../src/session/recording.ts';
import type { Chart as ChartType, Scale } from '../src/ui/chart.ts';

const HZ = 42_000_000;
const WIDTH = 914; // 900 pixels of paper, and the room for the pen
const HEIGHT = 200;

/** A line or a filled box that the chart drew, in the pixels of the page. */
interface Mark { kind: 'line' | 'box'; colour: string; points: [number, number][] }

/** Keeps what is drawn. Each new part of a path starts a new line, as on a real canvas. */
class Path {
  parts: { kind: 'line' | 'box'; points: [number, number][] }[] = [];
  moveTo(x: number, y: number): void { this.parts.push({ kind: 'line', points: [[x, y]] }); }
  lineTo(x: number, y: number): void { this.parts.at(-1)!.points.push([x, y]); }
  rect(x: number, y: number, w: number, h: number): void { this.parts.push({ kind: 'box', points: [[x, y], [x + w, y + h]] }); }
}
class Canvas extends Path {
  strokeStyle = '';
  fillStyle = '';
  marks: Mark[] = [];
  texts: string[] = [];
  beginPath(): void { this.parts = []; }
  stroke(path: Path = this): void { this.keep(path, 'line', this.strokeStyle); }
  fill(path: Path = this): void { this.keep(path, 'box', this.fillStyle); }
  private keep(path: Path, kind: 'line' | 'box', colour: string): void {
    for (const part of path.parts) if (part.kind === kind) this.marks.push({ colour, ...part });
  }
  fillText(text: string): void { this.texts.push(text); }
  measureText(text: string): { width: number } { return { width: text.length * 7 }; }
  save(): void {} restore(): void {} clip(): void {} arc(): void {} roundRect(): void {} strokeText(): void {} fillRect(): void {} setTransform(): void {}
}
Object.assign(globalThis, {
  Path2D: Path, devicePixelRatio: 1, ResizeObserver: class { observe(): void {} },
  matchMedia: () => ({ addEventListener() {} }),
  getComputedStyle: (probe: { style: { color: string } }) => ({ color: probe.style.color }),
  document: { createElement: () => ({ style: { setProperty() {} }, remove() {} }), body: { appendChild: (element: unknown) => element } },
});
const { Chart } = await import('../src/ui/chart.ts');

const setup = { requestedHz: 1000, timestampHz: HZ, adcCodes: 4096, monitoringPaused: false, firmware: '3.10.0', simulated: false, limitBytes: 1e9 };
const input = (channel: number) => ({ name: `AI${channel}`, channel, gain: 5 / 4096, offset: 0, label: '' });
/** Samples at 1,000 Hz. Null = the board did not send this one. */
function record(count: number, sample: (n: number) => { code?: number | null; levels?: number | null } | null, analog = 1, digital = 0): Recording {
  const made = new Recording({ ...setup, analog: analog ? [input(0)] : [], digital: digital ? [{ name: 'DIO0', channel: 0, label: '' }] : [] });
  for (let n = 0; n < count; n++) {
    const one = sample(n);
    if (one === null) continue;
    const codes = analog ? [one.code ?? null] : [];
    const present = codes.filter((code) => code !== null) as number[];
    const kept = made.add({
      ticks: (1000 + n * (HZ / 1000)) >>> 0, count: present.length, values: Int32Array.from(present),
      mask: 0, hasDigital: (one.levels ?? null) !== null, digital: one.levels ?? 0,
    }, n);
    assert.ok(kept, String(n));
  }
  return made;
}
function draw(recording: Recording, span: number, { end = recording.store.latest, scale = 'full' as Scale, frames = 1, width = WIDTH } = {}) {
  const [plot, axis] = [new Canvas(), new Canvas()];
  const element = (context?: Canvas) => ({
    clientWidth: width, clientHeight: HEIGHT, scrollHeight: HEIGHT, scrollTop: 0, style: { setProperty() {} }, getContext: () => context,
  }) as never;
  const chart: ChartType = new Chart(element(), element(plot), element(axis));
  chart.scale = scale;
  chart.show(recording);
  for (let i = 0; i < frames; i++) {
    plot.marks = [];
    plot.texts = [];
    chart.draw({ end, span }, false);
  }
  const lines = plot.marks.filter(({ kind, colour }) => kind === 'line' && colour === 'var(--trace)').map(({ points }) => points);
  const boxes = plot.marks.filter(({ kind, colour }) => kind === 'box' && colour === 'var(--trace-fill)').map(({ points }) => points);
  return { lines, boxes, texts: plot.texts, heights: lines.flat().map(([, y]) => y), chart, view: { end, span } };
}
const WINDOWS = [1, 2, 5, 10, 30, 60];

test('INV-029: one high sample in a minute reaches the top of the strip, at every zoom', () => {
  const recording = record(60_000, (n) => ({ code: n === 59_700 ? 4095 : 2048 }));
  for (const span of WINDOWS) {
    const { lines, heights } = draw(recording, span);
    assert.deepEqual([lines.length, Math.min(...heights) < 12, Math.max(...heights) > 95], [1, true, true], `${span} s`);
  }
});

/** What the page shows when the pointer is `x` pixels from the left. */
function read(recording: Recording, { chart, view }: ReturnType<typeof draw>, x: number) {
  const code = recording.at(chart.timeAt(x, view))?.codes[0] ?? null;
  return { volts: code === null ? null : code * 5 / 4096, range: code === null ? null : chart.rangeAt(0, x, view, code) };
}
const highest = (points: [number, number][]) => points.reduce((top, point) => (point[1] < top[1] ? point : top));

test('INV-082: the reading line on a peak has the value of the peak, at every zoom', () => {
  const recording = record(60_000, (n) => ({ code: n === 59_700 ? 4095 : 2000 + (n % 7) }));
  for (const span of WINDOWS) {
    const drawing = draw(recording, span);
    const [x] = highest(drawing.lines[0]);
    // A pointer is seldom exactly on a line that is two pixels wide.
    for (const pointer of [Math.floor(x), Math.ceil(x)]) {
      const [low, high] = read(recording, drawing, pointer).range!;
      assert.equal(high, 4095 * 5 / 4096, `${span} s, ${pointer}`);
      assert.ok(low >= 2000 * 5 / 4096 && low <= 2006 * 5 / 4096, `${span} s: ${low}`);
    }
    assert.ok(read(recording, drawing, Math.floor(x) - 3).range![1] < 2.5, `${span} s: the peak is three pixels away`);
  }
});

test('INV-082: a peak beside a gap has its value where the strip shows it', () => {
  // The strip moves the slots beside a gap by one pixel, so that the gap can be seen.
  for (const peak of [2797, 2801]) {
    for (const from of [0, 11, 23, 37, 52]) {
      const recording = record(3000 + from, (n) => (n >= 2798 && n <= 2800 ? null : { code: n === peak ? 4095 : 2048 }));
      for (const span of [5, 10, 30, 60]) {
        const drawing = draw(recording, span);
        const [x] = highest(drawing.lines.flat());
        // The time of the pointer can be in the gap, where no value is shown. The next pixel is then outside it.
        const here = read(recording, drawing, Math.round(x));
        const { range } = here.volts === null ? read(recording, drawing, Math.round(x) + (peak < 2798 ? -1 : 1)) : here;
        assert.equal(range?.[1], 4095 * 5 / 4096, `${peak} of ${3000 + from}, ${span} s, ${x}`);
      }
    }
  }
});

test('INV-082: a peak that is exactly one pixel away counts, and one that is two pixels away does not', () => {
  // At 1 s the strip draws the samples themselves, and at 60 s the slots.
  for (const [count, span, peaks] of [[3001, 1, [2100, 2300, 2700, 2710, 2990]], [4106, 1, [4095]], [60_001, 60, [2000, 20_000, 41_000, 59_000]]] as const) {
    for (const peak of peaks) {
      const recording = record(count, (n) => ({ code: n === peak ? 4095 : 2048 }));
      const drawing = draw(recording, span);
      const x = Math.round(highest(drawing.lines[0])[0]);
      assert.ok(Math.abs(highest(drawing.lines[0])[0] - x) < 1e-6, `the peak is on a whole pixel: ${highest(drawing.lines[0])[0]}`);
      const seen = [-2, -1, 0, 1, 2].map((away) => read(recording, drawing, x + away).range![1] > 4.9);
      assert.deepEqual(seen, [false, true, true, true, false], `${peak}, ${span} s, ${x}`);
    }
  }
});

test('INV-082: a peak counts up to one pixel away and no further, for each width, pixel ratio and place in the memory', () => {
  // The last and the first sample of a block of the store, and others.
  for (const peak of [4094, 4095, 4096, 4097, 5000, 8191, 8192]) {
    const recording = record(9000, (n) => ({ code: n === peak ? 4095 : 2048 }));
    for (const plot of [320, 361, 500, 747, 900, 901, 1000, 1351]) {
      for (const milliseconds of [1000, 2000, 5000]) {
        for (let later = 1; later <= 60; later++) {
          const drawing = draw(recording, milliseconds / 1000, { end: (peak + later) / 1000, width: plot + 14 });
          // Times are whole milliseconds, so in parts of a pixel (one for each millisecond) each place is a whole number.
          const place = highest(drawing.lines.flat())[0] * milliseconds;
          assert.ok(Math.abs(place - Math.round(place)) < 1e-3, String(place));
          // The pointer has whole pixels of the screen: `parts` of them are `pixels` pixels of the page.
          for (const [parts, pixels] of [[1, 1], [5, 4], [3, 2], [2, 1], [3, 1]]) {
            const middle = Math.round(place / milliseconds * parts / pixels);
            for (let pointer = Math.max(0, middle - 7); pointer <= Math.min(plot * parts / pixels, middle + 7); pointer++) {
              const { volts, range } = read(recording, drawing, pointer * pixels / parts);
              if (range === null) continue; // one sample in a pixel, or less
              // The range always has the nearest sample, also when its slot is drawn a little further away.
              const expected = volts! > 4.9 || Math.abs(Math.round(place) * parts - pointer * pixels * milliseconds) <= milliseconds * parts;
              assert.equal(range[1] > 4.9, expected, `${peak}, ${plot} px, ${milliseconds} ms, ${later} ms later, ${pointer} * ${pixels}/${parts}`);
            }
          }
        }
      }
    }
  }
});

test('INV-082: the sample at the reading line is never outside the lowest and the highest value', () => {
  const recording = record(60_000, (n) => ({ code: (n * 2654435761) % 4096 }));
  for (const span of WINDOWS) {
    const drawing = draw(recording, span, { end: 59.4567 });
    for (let x = 0; x <= 900; x += 0.5) {
      const { volts, range } = read(recording, drawing, x);
      const [low, high] = range!;
      assert.ok(low <= volts! && volts! <= high, `${span} s, ${x}: ${volts} is not from ${low} to ${high}`);
    }
  }
});

test('INV-082: the dot at the newest sample counts, also when the line does not reach it', () => {
  // The slot of the last sample is outside the window, so only the dot shows it.
  const end = record(4096, (n) => ({ code: n === 4095 ? 4095 : 2048 }));
  // The gap moves the slot of the peak away from the dot.
  const gap = record(4001, (n) => (n >= 3997 && n <= 3999 ? null : { code: n === 4000 ? 4095 : 2048 }));
  for (const [recording, span, width] of [[end, 5, 1014], [gap, 1, 334]] as const) {
    const drawing = draw(recording, span, { width });
    const pen = drawing.chart.plotWidth;
    assert.equal(read(recording, drawing, pen - 1).range![1], 4095 * 5 / 4096, `${span} s`);
    assert.equal(read(recording, drawing, pen - 2).range?.[1] ?? 2.5, 2.5, `${span} s, two pixels away`);
    // Earlier in the recording, the paper has no pen.
    const earlier = draw(recording, span, { width, end: recording.store.latest - 0.05 });
    assert.equal(read(recording, earlier, pen - 1).range?.[1] ?? 2.5, 2.5, `${span} s, without a pen`);
  }
});

test('INV-082: one sample in a pixel has no lowest and highest value', () => {
  const recording = record(60_000, () => ({ code: 2048 }));
  assert.equal(read(recording, draw(recording, 0.5), 500).range, null);
  assert.deepEqual(read(recording, draw(recording, 60), 500).range, [2.5, 2.5]);
});

test('INV-065: a line that is high for one sample in a minute shows a pulse, at every zoom', () => {
  const recording = record(60_000, (n) => ({ levels: n === 59_700 ? 1 : 0 }), 0, 1);
  for (const span of WINDOWS) {
    const { lines, boxes, heights } = draw(recording, span);
    assert.deepEqual([lines.length, new Set(heights).size, boxes.length], [1, 2, 1], `${span} s`);
  }
});

test('INV-030: a gap of any width cuts the line of each input, at every zoom', () => {
  // A gap can start anywhere in a pixel. At 60 seconds, one pixel is 67 samples.
  for (const [from, count] of [[2000, 100], [2020, 100], [2047, 100], [2010, 3]]) {
    const recording = record(3000, (n) => (n >= from && n < from + count ? null : { code: 1000 + (n % 60), levels: n & 1 }), 1, 1);
    for (const span of WINDOWS) {
      if (count === 3 && span < 5) continue; // fewer than two samples in a pixel: the samples themselves are drawn
      const { lines, boxes } = draw(recording, span);
      const at = (n: number): number => 900 * (1 - (recording.store.latest - n / 1000) / span);
      assert.equal(lines.length, 4, `${count} from ${from}, ${span} s`);
      for (const [name, [before, after]] of [['analog', lines.slice(0, 2)], ['digital', lines.slice(2, 4)]] as const) {
        const [left, right] = [Math.max(...before.map(([x]) => x)), Math.min(...after.map(([x]) => x))];
        const what = `${name}, ${count} from ${from}, ${span} s: ${left} to ${right}`;
        assert.ok(right - left >= 2.2, what);
        assert.ok(left <= at(from - 1) + 1.6 && right >= at(from + count) - 2.6, what);
        for (const [[start], [end]] of boxes) assert.ok(end <= left + 0.6 || start >= right - 0.6 || start < 0, `${what}, area ${start} to ${end}`);
      }
    }
  }
});

test('INV-030: a value that is missing cuts the line of that input only, at every zoom', () => {
  for (const [lacks, cut] of [[{ code: 1000, levels: null }, 'DIO0'], [{ code: null, levels: 1 }, 'AI0']] as const) {
    const recording = record(3000, (n) => (n >= 2020 && n < 2120 ? lacks : { code: 1000, levels: 1 }), 1, 1);
    for (const span of WINDOWS) {
      const { lines } = draw(recording, span);
      // DIO0 is high in the lowest strip, and AI0 is above it.
      const [analog, digital] = [lines.filter(([[, y]]) => y < HEIGHT / 2 + 45).length, lines.filter(([[, y]]) => y >= HEIGHT / 2 + 45).length];
      assert.deepEqual([analog, digital], cut === 'AI0' ? [2, 1] : [1, 2], `${cut}, ${span} s: ${lines.map(([[, y]]) => y)}`);
    }
  }
});

test('INV-029, INV-030: with a gap in each pixel the line becomes dashes, and a peak still shows', () => {
  const recording = record(60_000, (n) => (n % 40 < 4 ? null : { code: n === 59_700 ? 4095 : 2048 }));
  const { lines, heights } = draw(recording, 60);
  assert.ok(lines.length > 280 && lines.length < 320, String(lines.length));
  assert.ok(Math.min(...heights) < 12);
});

test('INV-030: a sample between two gaps can be seen', () => {
  const alone = (n: number) => (n === 2000 || n < 1500 || n > 2500 ? { code: 1000, levels: 0 } : null);
  for (const span of [1, 2, 5, 10]) {
    const recording = record(3000, alone, 1, 1);
    const { lines } = draw(recording, span);
    assert.equal(lines.length, 6, `${span} s`);
    for (const part of lines) assert.ok(part.length > 1 && part.some(([x]) => Math.abs(x - part[0][0]) >= 0.5), `${span} s: ${JSON.stringify(part.slice(0, 3))}`);
  }
});

test('INV-028: each number at the side of a strip is the voltage of its line', () => {
  for (const codes of [4, 8, 16, 40, 100, 400, 4000]) {
    const { texts } = draw(record(3000, (n) => ({ code: 90 + (n % 100 < 50 ? 0 : codes) })), 2, { scale: 'fit', frames: 200 });
    const steps = texts.map(Number).slice(1).map((volts, i) => volts - Number(texts[i]));
    assert.ok(texts.length > 1, String(codes));
    for (const step of steps) assert.ok(Math.abs(step - steps[0]) < 1e-9 && step !== 0, `${codes} codes: ${texts}`);
  }
});

test('INV-065: the voltage scale moves the analog strip only', () => {
  const recording = record(2000, (n) => ({ code: 2000 + (n % 100), levels: Math.floor(n / 100) % 2 }), 1, 1);
  const [full, fit] = [draw(recording, 2), draw(recording, 2, { scale: 'fit', frames: 200 })];
  const spread = (points: [number, number][]): number => Math.max(...points.map(([, y]) => y)) - Math.min(...points.map(([, y]) => y));
  assert.ok(spread(full.lines[0]) < 10 && spread(fit.lines[0]) > 100, `${spread(full.lines[0])} ${spread(fit.lines[0])}`);
  assert.deepEqual(fit.lines[1], full.lines[1]);
});
