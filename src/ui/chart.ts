import type { SampleStore } from '../data/store.ts';

export interface Lane {
  gain: number;
  offset: number;
}

export interface View {
  /** Seconds at the right edge. */
  end: number;
  span: number;
}

export type Scale = 'full' | 'fit';

interface Theme {
  trace: string;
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

/** Draws one strip per input on a canvas, like a chart recorder. */
export class Chart {
  scale: Scale = 'full';
  /** Where the reading line is, in seconds, or null. */
  cursor: number | null = null;
  lanes: Lane[] = [];

  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private theme!: Theme;
  private width = 0;
  private height = 0;
  private min = new Int16Array(0);
  private max = new Int16Array(0);
  /** The range each strip shows now. In "fit" it moves smoothly to the range of its data. */
  private ranges: [number, number][] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false })!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.readTheme());
    this.readTheme();
    this.resize();
  }

  get plotWidth(): number {
    return Math.max(1, this.width - PEN_ROOM);
  }

  get laneHeight(): number {
    return (this.height - AXIS_HEIGHT) / Math.max(1, this.lanes.length);
  }

  timeAt(x: number, view: View): number {
    return view.end - view.span * (1 - x / this.plotWidth);
  }

  setLanes(lanes: Lane[]): void {
    this.lanes = lanes;
    this.ranges = lanes.map(() => [...FULL_SCALE]);
  }

  /** `live`: the strip follows the newest sample, so every pen is on the paper. */
  draw(store: SampleStore, view: View, sampleRate: number, live: boolean): void {
    const { context, theme, width, height, plotWidth } = this;
    if (width === 0 || height === 0) return;
    context.fillStyle = theme.surface;
    context.fillRect(0, 0, width, height);
    this.drawTimeGrid(view);

    const columns = Math.ceil(plotWidth) + 1;
    const perColumn = view.span / plotWidth;
    // Slots sit on fixed times, not on the screen: a peak keeps its shape while the strip moves.
    const first = Math.floor((view.end - view.span) / perColumn);
    const shift = first - (view.end - view.span) / perColumn;
    const size = columns * this.lanes.length;
    if (this.min.length < size) {
      this.min = new Int16Array(size);
      this.max = new Int16Array(size);
    }
    store.envelope(first * perColumn, perColumn, columns, this.min, this.max);
    // Fewer than two samples in a slot: draw the samples themselves, joined by lines.
    const sparse = sampleRate * perColumn < 2;

    const laneHeight = this.laneHeight;
    for (let lane = 0; lane < this.lanes.length; lane++) {
      const top = lane * laneHeight;
      this.updateRange(lane, columns);
      const labels = this.drawLaneGrid(top, laneHeight, this.ranges[lane]);
      const { gain, offset } = this.lanes[lane];
      const [low, high] = this.ranges[lane];
      const inner = laneHeight - 2 * lanePadding(laneHeight);
      const perVolt = inner / (high - low);
      const base = top + lanePadding(laneHeight) + inner;
      const y = (code: number): number => base - (code * gain + offset - low) * perVolt;

      context.save();
      context.beginPath();
      context.rect(0, top, width, laneHeight);
      context.clip();
      context.strokeStyle = theme.trace;
      context.lineWidth = laneHeight < 40 ? 1.25 : 1.75;
      context.lineJoin = 'round';
      context.beginPath();
      if (sparse) this.traceSamples(store, lane, view, sampleRate, y);
      else this.traceEnvelope(lane, columns, shift, y);
      context.stroke();
      context.restore();
      // On top of the trace, with a rim in the colour of the paper, so that a trace never hides them.
      context.textAlign = 'left';
      context.textBaseline = 'bottom';
      context.strokeStyle = theme.surface;
      context.fillStyle = theme.label;
      context.lineWidth = 3;
      for (const [text, at] of labels) {
        context.strokeText(text, 4, at);
        context.fillText(text, 4, at);
      }

      if (live || store.latest <= view.end) this.drawPen(store, lane, view, y, laneHeight);
    }
    if (this.cursor !== null) this.drawCursor(view);
  }

  private traceSamples(store: SampleStore, lane: number, view: View, sampleRate: number, y: (code: number) => number): void {
    const { context, plotWidth } = this;
    const start = view.end - view.span;
    const longest = 1.5 / sampleRate;
    let previous = -Infinity;
    store.visit(start, view.end, lane, (seconds, code) => {
      if (code === null) return;
      const x = ((seconds - start) / view.span) * plotWidth;
      if (seconds - previous > longest && previous !== -Infinity) context.moveTo(x, y(code));
      else context.lineTo(x, y(code));
      previous = seconds;
    });
  }

  private traceEnvelope(lane: number, columns: number, shift: number, y: (code: number) => number): void {
    const { context, min, max } = this;
    let drawing = false;
    for (let column = 0; column < columns; column++) {
      const low = min[lane * columns + column];
      const high = max[lane * columns + column];
      if (high < low) {
        drawing = false;
        continue;
      }
      const x = column + shift;
      if (drawing) context.lineTo(x, y(high));
      else context.moveTo(x, y(high));
      context.lineTo(x, y(low));
      drawing = true;
    }
  }

  private updateRange(lane: number, columns: number): void {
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
      const { gain, offset } = this.lanes[lane];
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

  private drawTimeGrid(view: View): void {
    const { context, theme, height, plotWidth } = this;
    const step = niceStep((view.span * 90) / plotWidth);
    const start = view.end - view.span;
    const tag = this.cursor === null ? -Infinity : ((this.cursor - start) / view.span) * plotWidth;
    context.font = '500 11px "IBM Plex Mono", monospace';
    context.textBaseline = 'middle';
    context.textAlign = 'center';
    context.lineWidth = 1;
    for (let n = Math.max(0, Math.ceil(start / step)); n * step <= view.end; n++) {
      const x = Math.round(((n * step - start) / view.span) * plotWidth) + 0.5;
      context.strokeStyle = theme.grid;
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, height - AXIS_HEIGHT);
      context.stroke();
      context.fillStyle = theme.label;
      const hidden = Math.abs(x - tag) < 56; // behind the tag of the reading line
      if (x > 18 && x < plotWidth - 8 && !hidden) context.fillText(clockLabel(n * step, step), x, height - AXIS_HEIGHT / 2 + 1);
    }
  }

  /** Returns the volt labels and their heights, for the caller to draw later. */
  private drawLaneGrid(top: number, laneHeight: number, [low, high]: readonly [number, number]): [string, number][] {
    const { context, theme, width } = this;
    context.lineWidth = 1;
    context.strokeStyle = theme.line;
    const bottom = Math.round(top + laneHeight) - 0.5;
    context.beginPath();
    context.moveTo(0, bottom);
    context.lineTo(width, bottom);
    context.stroke();
    const labels: [string, number][] = [];
    if (laneHeight < 64) return labels;

    const padding = lanePadding(laneHeight);
    const step = niceStep((high - low) / Math.max(2, Math.floor(laneHeight / 30)));
    for (let n = Math.ceil(low / step); n * step <= high + 1e-9; n++) {
      const y = Math.round(top + padding + (laneHeight - 2 * padding) * (1 - (n * step - low) / (high - low))) + 0.5;
      context.strokeStyle = theme.grid;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
      if (y - top >= 14) labels.push([(n * step).toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0), y - 1]);
    }
    return labels;
  }

  private drawPen(store: SampleStore, lane: number, view: View, y: (code: number) => number, laneHeight: number): void {
    const seconds = Math.min(store.latest, view.end);
    const code = store.at(seconds)?.codes[lane];
    if (code === null || code === undefined) return;
    const { context, theme, plotWidth } = this;
    const x = (1 - (view.end - seconds) / view.span) * plotWidth;
    context.beginPath();
    context.arc(x, y(code), laneHeight < 40 ? 2.75 : 4, 0, Math.PI * 2);
    context.fillStyle = theme.trace;
    context.strokeStyle = theme.surface;
    context.lineWidth = 2;
    context.stroke();
    context.fill();
  }

  private drawCursor(view: View): void {
    const { context, theme, height, plotWidth } = this;
    const x = ((this.cursor! - (view.end - view.span)) / view.span) * plotWidth;
    if (x < 0 || x > plotWidth) return;
    context.strokeStyle = theme.cursor;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(Math.round(x) + 0.5, 0);
    context.lineTo(Math.round(x) + 0.5, height - AXIS_HEIGHT);
    context.stroke();
    const text = `${this.cursor!.toFixed(3)} s`;
    context.font = '500 11px "IBM Plex Mono", monospace';
    const wide = context.measureText(text).width + 12;
    const left = Math.min(Math.max(0, x - wide / 2), this.width - wide);
    context.fillStyle = theme.cursor;
    context.beginPath();
    context.roundRect(left, height - AXIS_HEIGHT + 3, wide, AXIS_HEIGHT - 6, 4);
    context.fill();
    context.fillStyle = theme.surface;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(text, left + 6, height - AXIS_HEIGHT / 2 + 1);
  }

  private resize(): void {
    // More than two device pixels in a CSS pixel cost time and are hard to see.
    const ratio = Math.min(2, devicePixelRatio);
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  private readTheme(): void {
    // A canvas does not know light-dark(), so the browser resolves each colour on an element first.
    const probe = document.body.appendChild(document.createElement('i'));
    const read = (name: string): string => {
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    this.theme = {
      trace: read('--trace'), grid: read('--grid'), line: read('--line'), label: read('--ink-3'),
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
