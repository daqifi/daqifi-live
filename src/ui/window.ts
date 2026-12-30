import type { Recording } from '../session/recording.ts';
import type { Chart, View } from './chart.ts';

/** A finger that moves no further than this has tapped, in pixels. */
const TAP_REACH = 8;
/** How close to the reading line a tap has to be to take it away: a finger is about this wide on each side. */
const LINE_REACH = 20;

/** The part of the recording that is on the screen: it follows the newest sample until the person moves it. */
export class TimeWindow {
  readonly view: View = { end: 0, span: 5 };
  following = true;
  /** Where the pointer or the keyboard put the reading line, in pixels. */
  reading: number | null = null;

  private readonly chart: Chart;
  private readonly current: () => Recording | null;
  private readonly onMove: () => void;

  /** `onMove` runs when the window lets go of the newest sample or takes hold of it. */
  constructor(chart: Chart, plot: HTMLCanvasElement, current: () => Recording | null, onMove: () => void, onRead: () => void) {
    this.chart = chart;
    this.current = current;
    this.onMove = onMove;
    this.listen(plot, onRead);
  }

  reset(): void {
    this.view.end = 0;
    this.reading = null;
    this.follow();
  }

  follow(): void {
    this.following = true;
    this.onMove();
  }

  set span(seconds: number) {
    this.view.span = seconds;
    if (!this.following) this.moveTo(this.view.end); // a longer window would else begin before the recording
  }

  /** Moves with the clock and is pulled gently to the newest sample, because bytes arrive in lumps. */
  advance(elapsed: number, latest: number, running: boolean): void {
    const { view } = this;
    if (!this.following) return;
    const behind = latest - view.end;
    view.end = !running || Math.abs(behind) > 0.5 ? latest : view.end + elapsed + (behind - elapsed) * 0.08;
  }

  private moveTo(end: number): void {
    const recording = this.current();
    if (!recording) return;
    const { latest } = recording.store;
    this.view.end = Math.min(latest, Math.max(Math.min(this.view.span, latest), end));
    const following = !recording.ended && this.view.end >= latest;
    if (following === this.following) return;
    this.following = following;
    this.onMove();
  }

  private listen(plot: HTMLCanvasElement, onRead: () => void): void {
    const { chart, view } = this;
    let drag: { x: number; end: number; moved: boolean } | null = null;
    /** The keys moved the reading line last. A pointer that leaves then does not take it away. */
    let byKeys = false;
    // Only the first finger counts. A second one would else take over the drag, and the window would jump.
    plot.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary) return;
      drag = { x: event.offsetX, end: view.end, moved: false };
      plot.setPointerCapture(event.pointerId);
    });
    plot.addEventListener('pointermove', (event) => {
      if (!event.isPrimary) return;
      if (!drag) {
        this.reading = Math.min(chart.plotWidth, event.offsetX);
        byKeys = false;
      } else if (drag.moved || Math.abs(event.offsetX - drag.x) > (event.pointerType === 'touch' ? TAP_REACH : 2)) {
        drag.moved = true;
        this.reading = null;
        this.moveTo(drag.end - ((event.offsetX - drag.x) / chart.plotWidth) * view.span);
      }
    });
    plot.addEventListener('pointerup', (event) => {
      if (!event.isPrimary) return;
      // A finger cannot point without a touch, so a tap puts the reading line there. A second tap on the line takes it away.
      if (event.pointerType === 'touch' && drag && !drag.moved) {
        const x = Math.min(chart.plotWidth, event.offsetX);
        this.reading = this.reading !== null && Math.abs(this.reading - x) <= LINE_REACH ? null : x;
        byKeys = false;
        onRead();
      }
      drag = null;
    });
    plot.addEventListener('pointercancel', (event) => {
      if (event.isPrimary) drag = null;
    });
    plot.addEventListener('pointerleave', (event) => {
      if (!byKeys && event.pointerType !== 'touch') this.reading = null; // a finger leaves after each tap
    });
    plot.addEventListener('wheel', (event) => {
      const sideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!sideways && chart.scrolls) return; // the wheel moves the strips
      event.preventDefault();
      this.moveTo(view.end + ((event.deltaX || event.deltaY) / chart.plotWidth) * view.span);
    }, { passive: false });
    plot.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      byKeys = true;
      if (event.shiftKey) this.moveTo(view.end + step * view.span * 0.25);
      this.reading = Math.min(chart.plotWidth, Math.max(0, (this.reading ?? chart.plotWidth) + (event.shiftKey ? 0 : step * 8)));
      onRead();
    });
    plot.addEventListener('blur', () => {
      this.reading = null;
    });
  }
}
