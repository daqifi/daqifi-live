import { type DigitalEnvelope, LINES_BIT, type SampleStore } from '../data/store.ts';
import type { Recording } from '../session/recording.ts';

export interface View {
  /** Seconds at the right edge. */
  end: number;
  span: number;
}

export type Scale = 'full' | 'fit';

interface Theme {
  trace: string;
  fill: string;
  grid: string;
  line: string;
  label: string;
  cursor: string;
  surface: string;
}

const AXIS_HEIGHT = 24;
/** Room at the right for the pen, so that the newest value is not cut off. */
const PEN_ROOM = 14;
const FULL_SCALE: readonly [number, number] = [0, 5];
/** Below this a strip is hard to read, and the strips scroll instead. */
const LOWEST_ANALOG = 28;
/** The space between the analog strips and the block of digital lines. */
const BLOCK_SPACE = 8;
const FONT = '500 11px "IBM Plex Mono", monospace';

/** With fewer samples than this in a pixel, the strip shows the samples themselves, joined by lines. */
const SPARSE = 2;

/** A part of a line starts this many pixels early. Without it, one sample between two gaps would have no length. */
const START = 0.75;

/**
 * How far from the reading line a peak still counts, in pixels. A distance of exactly one pixel can come out as
 * 1.0000000000001. The largest recording has an error of about a ten millionth of a pixel.
 */
const REACH = 1 + 1e-6;

/** Draws one strip per input on a canvas, like a chart recorder. The digital lines are one block below. */
export class Chart {
  scale: Scale = 'full';
  /** Where the reading line is, in seconds, or null. */
  cursor: number | null = null;

  private readonly scroller: HTMLElement;
  private readonly plot: HTMLCanvasElement;
  private readonly axis: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly axisContext: CanvasRenderingContext2D;
  private recording: Recording | null = null;
  private theme!: Theme;
  /** The size of an element has changed since the last layout. */
  private outdated = false;
  private width = 0;
  private height = 0;
  private axisWidth = 0;
  private analogHeight = 0;
  private digitalHeight = 0;
  private min = new Int16Array(0);
  private max = new Int16Array(0);
  /** The number of the first slot in the window. */
  private firstSlot = 0;
  /** Which inputs go on after a gap in each slot, one bit each. */
  private gaps = new Uint32Array(0);
  /** For the strip that is drawn now: the slots that start a new line, and how many pixels each one moves to the side. */
  private starts = new Uint8Array(0);
  private moves = new Int8Array(0);
  private digital: DigitalEnvelope = { lows: new Uint16Array(0), highs: new Uint16Array(0) };
  /** Where the last drawing put the pens, in pixels from the left, and their values. Null when it had none. */
  private pens: { x: number; codes: readonly (number | null)[] } | null = null;
  /** The range each strip shows now. In "fit" it moves smoothly to the range of its data. */
  private ranges: [number, number][] = [];

  constructor(scroller: HTMLElement, plot: HTMLCanvasElement, axis: HTMLCanvasElement) {
    this.scroller = scroller;
    this.plot = plot;
    this.axis = axis;
    this.context = plot.getContext('2d', { alpha: false })!;
    this.axisContext = axis.getContext('2d', { alpha: false })!;
    // A new height changes the elements that are observed, so the browser must be done with its round first.
    const observer = new ResizeObserver(() => {
      this.outdated = true;
      requestAnimationFrame(() => this.settle());
    });
    for (const element of [scroller, plot, axis]) observer.observe(element);
    for (const query of ['(prefers-color-scheme: dark)', '(forced-colors: active)']) {
      matchMedia(query).addEventListener('change', () => this.readTheme());
    }
    this.readTheme();
  }

  get plotWidth(): number {
    return Math.max(1, this.width - PEN_ROOM);
  }

  /** Whether the strips are higher than the space for them. */
  get scrolls(): boolean {
    return this.scroller.scrollHeight > this.scroller.clientHeight + 1;
  }

  timeAt(x: number, view: View): number {
    return view.end - view.span * (1 - x / this.plotWidth);
  }

  /**
   * The lowest and highest volts that the strip shows up to one pixel from `x`: a pointer is seldom exactly on a peak.
   * `code` is the nearest sample. It reads the last drawing. Null when a pixel has no more than one sample.
   */
  rangeAt(lane: number, x: number, view: View, code: number): [number, number] | null {
    const recording = this.recording!;
    const perColumn = view.span / this.plotWidth;
    const perPixel = (recording.measuredHz ?? recording.setup.requestedHz) * perColumn;
    if (perPixel <= 1) return null;
    let [low, high] = [code, code];
    const include = (lowest: number, highest: number): void => {
      low = Math.min(low, lowest);
      high = Math.max(high, highest);
    };
    // Only this decides what counts. Both searches below look further, so that their own rounding leaves nothing out.
    const near = (at: number): boolean => Math.abs(at - x) <= REACH;
    const start = view.end - view.span;
    if (perPixel < SPARSE) {
      // Never outside the window: the strip does not show those samples.
      const [from, to] = [Math.max(start, start + (x - 2) * perColumn), Math.min(view.end, start + (x + 2) * perColumn)];
      recording.store.visit(from, to, (seconds, run, i) => {
        const one = run.code(lane, i);
        if (one !== null && near((seconds - start) / perColumn)) include(one, one);
      });
    } else {
      const columns = Math.ceil(this.plotWidth) + 1;
      const shift = this.firstSlot - start / perColumn;
      this.makeRoom(1 << lane, columns);
      const middle = Math.round(x - shift);
      for (let column = Math.max(0, middle - 3); column <= Math.min(columns - 1, middle + 3); column++) {
        const at = lane * columns + column;
        if (this.min[at] <= this.max[at] && near(column + shift + this.moves[column])) include(this.min[at], this.max[at]);
      }
    }
    const newest = this.pens !== null && near(this.pens.x) ? this.pens.codes[lane] ?? null : null;
    if (newest !== null) include(newest, newest);
    const { gain, offset } = recording.setup.analog[lane];
    return [low * gain + offset, high * gain + offset];
  }

  show(recording: Recording): void {
    this.recording = recording;
    this.ranges = recording.setup.analog.map(() => [...FULL_SCALE]);
    this.resize();
  }

  /** Lets go of the recording. It can hold hundreds of megabytes. */
  clear(): void {
    this.recording = null;
  }

  /** `live`: the strip follows the newest sample, so every pen is on the paper. */
  draw(view: View, live: boolean): void {
    this.settle();
    const { context, theme, width, height, plotWidth, recording } = this;
    if (width === 0 || height === 0 || !recording) return;
    const { store, setup } = recording;
    const rate = recording.measuredHz ?? setup.requestedHz;
    context.fillStyle = theme.surface;
    context.fillRect(0, 0, width, height);
    const marks = this.drawTimeGrid(view);

    const columns = Math.ceil(plotWidth) + 1;
    const perColumn = view.span / plotWidth;
    // Slots sit on fixed times, not on the screen: a peak keeps its shape while the strip moves.
    const first = Math.floor((view.end - view.span) / perColumn);
    const shift = first - (view.end - view.span) / perColumn;
    this.reserve(columns);
    store.envelope(first * perColumn, perColumn, columns, this.min, this.max, this.digital);
    store.gaps(first * perColumn, perColumn, columns, 1.5 / rate, this.gaps);
    this.firstSlot = first;
    const sparse = rate * perColumn < SPARSE;

    const from = this.scroller.scrollTop;
    const to = from + this.scroller.clientHeight;
    this.pens = live || store.latest <= view.end ? this.placePens(recording, view) : null;
    for (let i = 0; i < setup.analog.length; i++) {
      const top = i * this.analogHeight;
      if (top + this.analogHeight < from || top > to) continue;
      this.drawAnalog(recording, i, top, view, rate, columns, sparse ? null : shift);
    }
    const block = this.blockTop;
    if (setup.digital.length > 0 && setup.analog.length > 0) this.rule(Math.round(block) - 0.5, theme.line);
    for (const [i, { channel }] of setup.digital.entries()) {
      const top = block + i * this.digitalHeight;
      if (top + this.digitalHeight < from || top > to) continue;
      this.drawDigital(store, 1 << channel, top, view, rate, columns, sparse ? null : shift);
    }
    if (this.cursor !== null) this.drawCursor(view);
    this.drawAxis(view, marks);
  }

  // --- layout -------------------------------------------------------------------------------------

  private get blockTop(): number {
    const analog = this.recording?.setup.analog.length ?? 0;
    return analog === 0 ? 0 : analog * this.analogHeight + BLOCK_SPACE;
  }

  /** It runs right before a drawing if there is one, because a canvas with a new size is empty. */
  private settle(): void {
    if (this.outdated) this.resize();
  }

  private resize(): void {
    this.outdated = false;
    const analog = this.recording?.setup.analog.length ?? 0;
    const digital = this.recording?.setup.digital.length ?? 0;
    const room = this.scroller.clientHeight;
    this.digitalHeight = analog === 0
      ? Math.min(56, Math.max(20, room / Math.max(1, digital)))
      : digital <= 4 && analog * LOWEST_ANALOG + digital * 28 + BLOCK_SPACE <= room ? 28 : 20;
    const block = digital === 0 ? 0 : digital * this.digitalHeight + BLOCK_SPACE;
    this.analogHeight = Math.max(LOWEST_ANALOG, (room - block) / Math.max(1, analog));
    const height = Math.max(room, analog === 0 ? digital * this.digitalHeight : analog * this.analogHeight + block);
    this.scroller.style.setProperty('--analog-height', `${this.analogHeight}px`);
    this.scroller.style.setProperty('--digital-height', `${this.digitalHeight}px`);
    this.scroller.style.setProperty('--strips-height', `${height}px`);
    // A height between two pixels would else show a scroll bar with nothing to scroll.
    this.scroller.style.overflowY = height > room ? 'auto' : 'hidden';

    this.width = this.plot.clientWidth;
    this.height = height;
    this.axisWidth = this.axis.clientWidth;
    // More than two device pixels in a CSS pixel cost time and are hard to see.
    const ratio = Math.min(2, devicePixelRatio);
    for (const [canvas, context, wide, high] of [
      [this.plot, this.context, this.width, height], [this.axis, this.axisContext, this.axisWidth, AXIS_HEIGHT],
    ] as const) {
      const [deviceWidth, deviceHeight] = [Math.round(wide * ratio), Math.round(high * ratio)];
      if (canvas.width !== deviceWidth) canvas.width = deviceWidth;
      if (canvas.height !== deviceHeight) canvas.height = deviceHeight;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
  }

  private reserve(columns: number): void {
    const size = columns * Math.max(1, this.recording!.setup.analog.length);
    if (this.min.length < size) {
      this.min = new Int16Array(size);
      this.max = new Int16Array(size);
    }
    if (this.gaps.length < columns) {
      this.gaps = new Uint32Array(columns);
      this.starts = new Uint8Array(columns);
      this.moves = new Int8Array(columns);
    }
    if (this.digital.lows.length < columns) this.digital = { lows: new Uint16Array(columns), highs: new Uint16Array(columns) };
  }

  /**
   * A gap that is narrower than a pixel would not show. So the slots on both sides of a gap move one pixel away from
   * it. That hides no peak. With many gaps next to each other, the line becomes a row of dashes, three pixels each.
   */
  private makeRoom(bit: number, columns: number): void {
    const { gaps, starts, moves } = this;
    starts.fill(0, 0, columns);
    moves.fill(0, 0, columns);
    let earlier = -3;
    for (let column = 0; column < columns; column++) {
      if ((gaps[column] & bit) === 0) continue;
      const crowded = column - earlier < 3;
      earlier = column;
      // The slots have fixed times, so the dashes move with the strip and do not flicker.
      if (crowded && (this.firstSlot + column) % 3 !== 0) continue;
      starts[column] = 1;
      moves[column]++;
      if (column > 0) moves[column - 1]--;
    }
  }

  // --- analog strips ------------------------------------------------------------------------------

  /** `shift` is null when the samples themselves are drawn. */
  private drawAnalog(
    recording: Recording, lane: number, top: number, view: View, rate: number, columns: number, shift: number | null,
  ): void {
    const { context, theme, width, analogHeight } = this;
    this.updateRange(recording, lane, columns);
    const labels = this.drawVoltGrid(top, this.ranges[lane]);
    const { gain, offset } = recording.setup.analog[lane];
    const [low, high] = this.ranges[lane];
    const inner = analogHeight - 2 * lanePadding(analogHeight);
    const perVolt = inner / (high - low);
    const base = top + lanePadding(analogHeight) + inner;
    const y = (code: number): number => base - (code * gain + offset - low) * perVolt;

    context.save();
    context.beginPath();
    context.rect(0, top, width, analogHeight);
    context.clip();
    context.strokeStyle = theme.trace;
    context.lineWidth = analogHeight < 40 ? 1.25 : 1.75;
    context.lineJoin = 'round';
    context.beginPath();
    if (shift === null) this.traceSamples(recording.store, lane, view, rate, y);
    else this.traceEnvelope(lane, columns, shift, y);
    context.stroke();
    context.restore();
    // On top of the trace, with a rim in the colour of the paper, so that a trace never hides them.
    context.font = FONT;
    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    context.strokeStyle = theme.surface;
    context.fillStyle = theme.label;
    context.lineWidth = 3;
    for (const [text, at] of labels) {
      context.strokeText(text, 4, at);
      context.fillText(text, 4, at);
    }
    this.drawPen(lane, y);
  }

  private traceSamples(store: SampleStore, lane: number, view: View, rate: number, y: (code: number) => number): void {
    const { context, plotWidth } = this;
    const start = view.end - view.span;
    const longest = 1.5 / rate;
    let previous = -Infinity;
    store.visit(start, view.end, (seconds, run, i) => {
      const code = run.code(lane, i);
      if (code === null) return;
      const x = ((seconds - start) / view.span) * plotWidth;
      if (seconds - previous > longest) context.moveTo(x - START, y(code));
      context.lineTo(x, y(code));
      previous = seconds;
    });
  }

  private traceEnvelope(lane: number, columns: number, shift: number, y: (code: number) => number): void {
    const { context, min, max, starts, moves } = this;
    this.makeRoom(1 << lane, columns);
    let drawing = false;
    for (let column = 0; column < columns; column++) {
      const low = min[lane * columns + column];
      const high = max[lane * columns + column];
      if (high < low) {
        drawing = false;
        continue;
      }
      const x = column + shift + moves[column];
      if (!drawing || starts[column] === 1) context.moveTo(x - START, y(high));
      context.lineTo(x, y(high));
      context.lineTo(x, y(low));
      drawing = true;
    }
  }

  private updateRange(recording: Recording, lane: number, columns: number): void {
    const range = this.ranges[lane];
    let target: readonly [number, number] = FULL_SCALE;
    if (this.scale === 'fit') {
      let low = 32767;
      let high = -32768;
      for (let i = lane * columns; i < (lane + 1) * columns; i++) {
        if (this.min[i] < low) low = this.min[i];
        if (this.max[i] > high) high = this.max[i];
      }
      if (high < low) return;
      const { gain, offset } = recording.setup.analog[lane];
      const bottom = low * gain + offset;
      const top = high * gain + offset;
      const room = Math.max((top - bottom) * 0.08, 0.01);
      target = [bottom - room, top + room];
    }
    for (const side of [0, 1] as const) {
      const distance = target[side] - range[side];
      range[side] = Math.abs(distance) < 0.001 ? target[side] : range[side] + distance * 0.18;
    }
  }

  /** Returns the volt labels and their heights, for the caller to draw later. */
  private drawVoltGrid(top: number, [low, high]: readonly [number, number]): [string, number][] {
    const { theme, analogHeight } = this;
    this.rule(Math.round(top + analogHeight) - 0.5, theme.line);
    const labels: [string, number][] = [];
    if (analogHeight < 64) return labels;
    const padding = lanePadding(analogHeight);
    const step = niceStep((high - low) / Math.max(2, Math.floor(analogHeight / 30)));
    for (let n = Math.ceil(low / step); n * step <= high + 1e-9; n++) {
      const y = Math.round(top + padding + (analogHeight - 2 * padding) * (1 - (n * step - low) / (high - low))) + 0.5;
      this.rule(y, theme.grid);
      if (y - top >= 14) labels.push([(n * step).toFixed(Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))), y - 1]);
    }
    return labels;
  }

  private placePens(recording: Recording, view: View): { x: number; codes: readonly (number | null)[] } | null {
    const seconds = Math.min(recording.store.latest, view.end);
    const newest = recording.at(seconds);
    return newest && { x: (1 - (view.end - seconds) / view.span) * this.plotWidth, codes: newest.codes };
  }

  private drawPen(lane: number, y: (code: number) => number): void {
    const { context, theme, pens } = this;
    const code = pens?.codes[lane] ?? null;
    if (pens === null || code === null) return;
    context.beginPath();
    context.arc(pens.x, y(code), this.analogHeight < 40 ? 2.75 : 4, 0, Math.PI * 2);
    context.fillStyle = theme.trace;
    context.strokeStyle = theme.surface;
    context.lineWidth = 2;
    context.stroke();
    context.fill();
  }

  // --- digital lines ------------------------------------------------------------------------------

  /** Two fixed levels. The area below a high level is tinted, so that a short pulse stands out. */
  private drawDigital(
    store: SampleStore, bit: number, top: number, view: View, rate: number, columns: number, shift: number | null,
  ): void {
    const { context, theme, digitalHeight, plotWidth } = this;
    const padding = Math.min(12, digitalHeight * 0.22);
    const high = top + padding;
    const low = top + digitalHeight - padding;
    this.rule(Math.round(top + digitalHeight) - 0.5, theme.grid);
    const line = new Path2D();
    const area = new Path2D();
    if (shift === null) {
      const start = view.end - view.span;
      let previous = { seconds: -Infinity, x: 0, y: 0 };
      store.visit(start, view.end, (seconds, run, i) => {
        const levels = run.levels(i);
        if (levels === null) return;
        const x = ((seconds - start) / view.span) * plotWidth;
        const y = levels & bit ? high : low;
        if (seconds - previous.seconds > 1.5 / rate) {
          line.moveTo(x - START, y);
        } else {
          // The level is known at the samples. Between two of them the line keeps the older one.
          if (previous.y !== y) line.lineTo(x, previous.y);
          if (previous.y === high) area.rect(previous.x, high, x - previous.x, low - high);
        }
        line.lineTo(x, y);
        previous = { seconds, x, y };
      });
    } else {
      const { starts, moves } = this;
      this.makeRoom(LINES_BIT, columns);
      const { lows, highs } = this.digital;
      let previous: number | null = null;
      for (let column = 0; column < columns; column++) {
        const [wasLow, wasHigh] = [(lows[column] & bit) !== 0, (highs[column] & bit) !== 0];
        if (!wasLow && !wasHigh) {
          previous = null;
          continue;
        }
        const x = column + shift + moves[column];
        if (starts[column] === 1) previous = null;
        if (wasHigh) area.rect(x - 0.5, high, 1, low - high);
        // A slot with both levels has a change in it: the line goes to the other level.
        const y: number = wasHigh && wasLow ? (previous === high ? low : high) : wasHigh ? high : low;
        if (previous === null) line.moveTo(x - START, y);
        else if (previous !== y) line.lineTo(x, previous);
        line.lineTo(x, y);
        previous = y;
      }
    }
    context.fillStyle = theme.fill;
    context.fill(area);
    context.strokeStyle = theme.trace;
    context.lineWidth = 1.5;
    context.lineJoin = 'miter';
    context.stroke(line);
  }

  // --- time ---------------------------------------------------------------------------------------

  private drawTimeGrid(view: View): { x: number; text: string }[] {
    const { context, theme, height, plotWidth } = this;
    const step = niceStep((view.span * 90) / plotWidth);
    const start = view.end - view.span;
    const marks: { x: number; text: string }[] = [];
    context.lineWidth = 1;
    context.strokeStyle = theme.grid;
    context.beginPath();
    for (let n = Math.max(0, Math.ceil(start / step)); n * step <= view.end; n++) {
      const x = Math.round(((n * step - start) / view.span) * plotWidth) + 0.5;
      context.moveTo(x, 0);
      context.lineTo(x, height);
      marks.push({ x, text: clockLabel(n * step, step) });
    }
    context.stroke();
    return marks;
  }

  private drawCursor(view: View): void {
    const { context, theme, height } = this;
    const x = this.cursorX(view);
    if (x === null) return;
    context.strokeStyle = theme.cursor;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(Math.round(x) + 0.5, 0);
    context.lineTo(Math.round(x) + 0.5, height);
    context.stroke();
  }

  private cursorX(view: View): number | null {
    if (this.cursor === null) return null;
    const x = ((this.cursor - (view.end - view.span)) / view.span) * this.plotWidth;
    return x < 0 || x > this.plotWidth ? null : x;
  }

  private drawAxis(view: View, marks: { x: number; text: string }[]): void {
    const { axisContext: context, theme, axisWidth, plotWidth } = this;
    context.fillStyle = theme.surface;
    context.fillRect(0, 0, axisWidth, AXIS_HEIGHT);
    context.strokeStyle = theme.line;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, 0.5);
    context.lineTo(axisWidth, 0.5);
    context.stroke();
    context.font = FONT;
    context.textBaseline = 'middle';
    context.textAlign = 'center';
    context.fillStyle = theme.label;
    const cursor = this.cursorX(view);
    for (const { x, text } of marks) {
      const behindTag = cursor !== null && Math.abs(x - cursor) < 56;
      if (x > 18 && x < plotWidth - 8 && !behindTag) context.fillText(text, x, AXIS_HEIGHT / 2 + 1);
    }
    if (cursor === null) return;
    const text = `${this.cursor!.toFixed(3)} s`;
    const wide = context.measureText(text).width + 12;
    const left = Math.min(Math.max(0, cursor - wide / 2), axisWidth - wide);
    context.fillStyle = theme.cursor;
    context.beginPath();
    context.roundRect(left, 3, wide, AXIS_HEIGHT - 6, 4);
    context.fill();
    context.fillStyle = theme.surface;
    context.textAlign = 'left';
    context.fillText(text, left + 6, AXIS_HEIGHT / 2 + 1);
  }

  private rule(y: number, colour: string): void {
    const { context } = this;
    context.lineWidth = 1;
    context.strokeStyle = colour;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(this.width, y);
    context.stroke();
  }

  private readTheme(): void {
    // A canvas does not know light-dark(), so the browser resolves each colour on an element first.
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.setProperty('forced-color-adjust', 'none'); // or each colour would be the same one
    const read = (name: string): string => {
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    this.theme = {
      trace: read('--trace'), fill: read('--trace-fill'), grid: read('--grid'), line: read('--line'), label: read('--ink-3'),
      cursor: read('--ink'), surface: read('--paper'),
    };
    probe.remove();
  }
}

const lanePadding = (laneHeight: number): number => Math.min(10, laneHeight * 0.12);

/** 1, 2 or 5 times a power of ten, and not below `rough`. */
function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((factor) => factor * power).find((step) => step >= rough * 0.999)!;
}

function clockLabel(seconds: number, step: number): string {
  if (step < 1) return `${seconds.toFixed(step < 0.01 ? 3 : step < 0.1 ? 2 : 1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const rest = Math.round(seconds) % 60;
  return `${Math.floor(Math.round(seconds) / 60)}:${String(rest).padStart(2, '0')}`;
}
