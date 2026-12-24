/**
 * Turns the board's 32-bit tick counter, which wraps every 102 seconds at 42 MHz, into seconds since
 * the first sample, and counts the samples that are missing between two stamps.
 *
 * The board stamps sample N at exactly `first + N x period`, so a longer step is a loss and nothing else.
 * After a gap the counter can have wrapped more than once, for example while the computer slept. The clock of
 * the computer (`now`, in milliseconds) then tells how often.
 */
export class SampleClock {
  private readonly tickHz: number;
  /** The period that was asked for. The board rounds it up to whole cycles of its timer. */
  private readonly requested: number;
  private period = 0;
  private previous = 0;
  private previousAt = 0;
  private elapsed = 0;
  private started = false;
  private gaps = 0;
  /** Steps with a gap from before the period was known. */
  private earlyGaps: number[] = [];
  private suspects = 0;

  constructor(tickHz: number, requestedHz: number) {
    this.tickHz = tickHz;
    this.requested = tickHz / requestedHz;
  }

  /** Samples per second by the board's own stamps, or null before a step without a gap. */
  get rate(): number | null {
    return this.period === 0 ? null : this.tickHz / this.period;
  }

  get missing(): number {
    return this.gaps + this.earlyGaps.reduce((sum, step) => sum + this.lost(step), 0);
  }

  /**
   * Whether a stamp fits the raster of the ones before. Damaged bytes can look like a sample with a wrong
   * stamp, and one of those would move every later sample. Three in a row are believed: then the raster moved.
   */
  accepts(ticks: number, now: number): boolean {
    if (!this.started) return true;
    const step = this.step(ticks, now);
    const period = this.period || this.requested;
    const periods = Math.round(step / period);
    // The raster is exact, but the board sends 1 for a stamp of 0.
    const slack = this.period === 0 ? 0.1 * period + 0.002 * step : 1;
    if ((periods >= 1 && Math.abs(step - periods * period) <= slack) || ++this.suspects === 3) {
      this.suspects = 0;
      return true;
    }
    return false;
  }

  next(ticks: number, now: number): number {
    const step = this.started ? this.step(ticks, now) : 0;
    this.previous = ticks;
    this.previousAt = now;
    if (!this.started) {
      this.started = true;
      return 0;
    }
    this.elapsed += step;
    if (step > 1.5 * this.requested) {
      if (this.period === 0) this.earlyGaps.push(step);
      else this.gaps += this.lost(step);
    } else if (this.period === 0 || step < this.period) {
      this.period = step;
    }
    return this.elapsed / this.tickHz;
  }

  private step(ticks: number, now: number): number {
    const step = (ticks - this.previous) >>> 0;
    if (step <= 1.5 * this.requested) return step; // no gap, whatever the clock of the computer says
    const wraps = Math.round((((now - this.previousAt) / 1000) * this.tickHz - step) / 2 ** 32);
    return step + Math.max(0, wraps) * 2 ** 32;
  }

  private lost(step: number): number {
    return Math.round(step / (this.period || this.requested)) - 1;
  }
}
