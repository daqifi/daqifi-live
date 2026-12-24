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
  document: { createElement: () => ({ style: {}, remove() {} }), body: { appendChild: (element: unknown) => element } },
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
function draw(recording: Recording, span: number, { end = recording.store.latest, scale = 'full' as Scale, frames = 1 } = {}) {
  const [plot, axis] = [new Canvas(), new Canvas()];
  const element = (context?: Canvas) => ({
    clientWidth: WIDTH, clientHeight: HEIGHT, scrollHeight: HEIGHT, scrollTop: 0, style: { setProperty() {} }, getContext: () => context,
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
  return { lines, boxes, texts: plot.texts, heights: lines.flat().map(([, y]) => y) };
}
const WINDOWS = [1, 2, 5, 10, 30, 60];

test('INV-029: one high sample in a minute reaches the top of the strip, at every zoom', () => {
  const recording = record(60_000, (n) => ({ code: n === 59_700 ? 4095 : 2048 }));
  for (const span of WINDOWS) {
    const { lines, heights } = draw(recording, span);
    assert.deepEqual([lines.length, Math.min(...heights) < 12, Math.max(...heights) > 95], [1, true, true], `${span} s`);
  }
});

test('INV-065: a line that is high for one sample in a minute shows a pulse, at every zoom', () => {
  const recording = record(60_000, (n) => ({ levels: n === 59_700 ? 1 : 0 }), 0, 1);
  for (const span of WINDOWS) {
    const { lines, boxes, heights } = draw(recording, span);
    assert.deepEqual([lines.length, new Set(heights).size, boxes.length], [1, 2, 1], `${span} s`);
  }
});

test('INV-030: a wide gap cuts the line of each input, and no line crosses it', () => {
  const recording = record(3000, (n) => (n >= 2000 && n < 2100 ? null : { code: 1000, levels: 1 }), 1, 1);
  for (const span of [1, 2, 5, 10]) {
    const { lines, boxes } = draw(recording, span);
    assert.equal(lines.length, 4, `${span} s`);
    const at = (seconds: number): number => 900 * (1 - (recording.store.latest - seconds) / span);
    for (const part of [...lines, ...boxes]) {
      const [left, right] = [Math.min(...part.map(([x]) => x)), Math.max(...part.map(([x]) => x))];
      assert.ok(right <= at(1.999) + 2 || left >= at(2.1) - 2, `${span} s: ${left} to ${right}`);
    }
  }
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

test('INV-065: the voltage scale moves the analog strip only', () => {
  const recording = record(2000, (n) => ({ code: 2000 + (n % 100), levels: Math.floor(n / 100) % 2 }), 1, 1);
  const [full, fit] = [draw(recording, 2), draw(recording, 2, { scale: 'fit', frames: 200 })];
  const spread = (points: [number, number][]): number => Math.max(...points.map(([, y]) => y)) - Math.min(...points.map(([, y]) => y));
  assert.ok(spread(full.lines[0]) < 10 && spread(fit.lines[0]) > 100, `${spread(full.lines[0])} ${spread(fit.lines[0])}`);
  assert.deepEqual(fit.lines[1], full.lines[1]);
});
