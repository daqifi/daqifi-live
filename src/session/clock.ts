/**
 * Turns the board's 32-bit tick counter, which wraps every 102 seconds at 42 MHz, into seconds since
 * the first sample, and counts the samples that are missing between two stamps.
 *
 * The board stamps sample N at exactly `first + N x period`, so a longer step is a loss and nothing else.
 * Firmware before 3.8.0 is not `exact`: each stamp can be some microseconds late.
 * After a gap the counter can have wrapped more than once, for example while the computer slept. The clock of
 * the computer (`now`, in milliseconds) then tells how often. The step since the last sample is no help there:
 * after a pause of the page, the old samples that waited arrive at the same moment as the first new one.
 */
export class SampleClock {
  /** How late one stamp of older firmware can be, in seconds. Nobody has measured it, so this is generous. */
  private static readonly LATE = 25e-6;
  private static readonly MINUTE = 60_000;
  /**
   * In milliseconds: samples that keep pace within STEADY for as long as SOON were not waiting. A clock that is
   * then ahead by more than AHEAD was set. A shorter SOON would take a slow wake-up from sleep for a clock that was
   * set. Only 5,860 Hz needs this: the raster cannot tell there, because a gap of 7 wraps more fits it too.
   */
  private static readonly STEADY = 500;
  private static readonly SOON = 3000;
  private static readonly AHEAD = 3000;
  /** After this many stamps that do not fit, the next one is believed, so that a recording never stays stuck. */
  private static readonly SUSPECTS = 8;
  /** How far the clock of the computer can be off, in wraps of the counter. This is about four hours. */
  private static readonly WRAPS = 150;
  private readonly tickHz: number;
  /** The period that was asked for. The board rounds it up to whole cycles of its timer. */
  private readonly requested: number;
  private readonly exact: boolean;
  private period = 0;
  private previous = 0;
  /**
   * When the first sample was taken by the clock of the computer: the smallest difference between its time and ours.
   * It is taken anew each minute, because the two clocks drift and a person can set one. The minute before still
   * counts, so that samples that waited do not spoil it.
   */
  private origin = Infinity;
  private originBefore = Infinity;
  private originSince = -Infinity;
  /** The difference between the two clocks that the samples have now, and since when. */
  private level = -Infinity;
  private levelSince = 0;
  private elapsed = 0;
  private started = false;
  private gaps = 0;
  /** Steps with a gap from before the period was known. */
  private earlyGaps: number[] = [];
  /** The stamps since the last sample that did not fit, oldest first. Damaged bytes can add some that no sample had. */
  private suspects: number[] = [];
  /** The step of the last sample, and how many samples in a row had it. */
  private lastStep = 0;
  private sameSteps = 0;
  private clockIsWrong = false;
  /** Without exact stamps, one step says little about the rate. All of them together do. */
  private periods = 0;

  constructor(tickHz: number, requestedHz: number, exact = true) {
    this.exact = exact;
    this.tickHz = tickHz;
    this.requested = tickHz / requestedHz;
  }

  /** Samples per second by the board's own stamps, or null before a step without a gap. */
  get rate(): number | null {
    if (this.period === 0) return null;
    return this.exact ? this.tickHz / this.period : (this.tickHz * this.periods) / this.elapsed;
  }

  get missing(): number {
    return this.gaps + this.earlyGaps.reduce((sum, step) => sum + this.lost(step), 0);
  }

  /**
   * Whether a stamp fits the raster of the ones before. Damaged bytes can look like a sample with a wrong
   * stamp, and one of those would move every later sample. Three that keep a pace among themselves are believed:
   * then the raster moved, or the clock of the computer is wrong. If that pace is another one than the period, the
   * period came from a damaged stamp. That is asked first: with a wrong period, a number of wraps that fits is chance.
   */
  accepts(ticks: number, now: number): boolean {
    if (!this.started) return true;
    const pace = this.exact && this.period !== 0 ? this.paceUpTo(ticks) : 0;
    const corrected = pace !== 0 && pace !== this.period;
    if (corrected) this.period = pace;
    this.clockIsWrong = !corrected && this.keepsRaster(ticks);
    const believed = corrected || this.clockIsWrong || this.suspects.length === SampleClock.SUSPECTS;
    const step = this.step(this.stampOf(ticks), now);
    const periods = Math.round(step / (this.period || this.requested));
    // Before the period is known, nearly every long step fits, and a stamp from before the first sample is a long step.
    const backwards = this.period === 0 && step >= 2 ** 31;
    if (believed || (periods >= 1 && !backwards && this.fits(step))) {
      this.suspects = [];
      return true;
    }
    this.suspects.push(ticks);
    return false;
  }

  /** The step that leads to this stamp by way of two suspects, if it is near the one that was asked for. 0 = none. */
  private paceUpTo(ticks: number): number {
    for (const one of this.suspects) {
      const pace = (ticks - one) >>> 0;
      if (Math.abs(pace - this.requested) < 0.5 * this.requested && this.suspects.includes((one - pace) >>> 0)) return pace;
    }
    return 0;
  }

  /** Whether two suspects and this stamp lie on one raster, whatever its distance from the samples before. */
  private keepsRaster(ticks: number): boolean {
    const follows = (from: number, to: number): boolean => {
      const step = (to - from) >>> 0;
      return Math.round(step / (this.period || this.requested)) >= 1 && this.fits(step);
    };
    return this.suspects.some((second, i) => follows(second, ticks) && this.suspects.slice(0, i).some((first) => follows(first, second)));
  }

  /** Whether a step is a whole number of periods, as well as that is known. */
  private fits(step: number): boolean {
    const period = this.period || this.requested;
    const slack = this.exact && this.period !== 0 ? 1
      : Math.min(0.45 * period, 0.1 * period + 0.002 * step + (this.exact ? 0 : SampleClock.LATE * this.tickHz));
    return Math.abs(step - Math.round(step / period) * period) <= slack;
  }

  next(sent: number, now: number): number {
    const ticks = this.stampOf(sent);
    const step = this.started ? this.step(ticks, now) : 0;
    this.clockIsWrong = false;
    const unsure = ticks === 1 || this.previous === 1; // one of them can be a 0, and the step is then one tick off
    this.previous = ticks;
    if (!this.started) {
      this.started = true;
      this.compareClocks(now);
      return 0;
    }
    this.elapsed += step;
    this.compareClocks(now);
    this.periods += this.lost(step) + 1;
    if (step > 1.5 * this.requested) {
      if (this.period === 0) this.earlyGaps.push(step);
      else this.gaps += this.lost(step);
    } else if (!this.exact) {
      this.period = this.requested;
    } else if (!unsure) {
      this.sameSteps = step === this.lastStep ? this.sameSteps + 1 : 1;
      this.lastStep = step;
      // The shortest step is the period, unless a damaged stamp made it one tick too short.
      if (this.period === 0 || step < this.period || this.sameSteps === 3) this.period = step;
    }
    return this.elapsed / this.tickHz;
  }

  private compareClocks(now: number): void {
    const origin = now - (this.elapsed / this.tickHz) * 1000;
    if (Math.abs(origin - this.level) > SampleClock.STEADY) {
      this.level = origin;
      this.levelSince = now;
    } else if (now - this.levelSince > SampleClock.SOON && origin - Math.min(this.origin, this.originBefore) > SampleClock.AHEAD) {
      // Samples that waited arrive faster than they were taken. These keep pace, so somebody has set the clock forward.
      this.origin = this.originBefore = Infinity;
      this.originSince = now;
    }
    if (Math.abs(now - this.originSince) > SampleClock.MINUTE) {
      this.originBefore = this.origin;
      this.origin = Infinity;
      this.originSince = now;
    }
    this.origin = Math.min(this.origin, origin);
  }

  /** The board sends 1 for a stamp of 0. */
  private stampOf(ticks: number): number {
    return ticks === 1 && this.period !== 0 && (-this.previous >>> 0) % this.period === 0 ? 0 : ticks;
  }

  private step(ticks: number, now: number): number {
    const step = (ticks - this.previous) >>> 0;
    if (step <= 1.5 * this.requested) return step; // no gap, whatever the clock of the computer says
    const sinceFirst = ((now - Math.min(this.origin, this.originBefore)) / 1000) * this.tickHz;
    const byClock = Math.max(0, Math.round((sinceFirst - this.elapsed - step) / 2 ** 32));
    return step + this.wraps(step, byClock) * 2 ** 32;
  }

  /**
   * A person or a time server can have set the clock of the computer. With exact stamps, only a few numbers of
   * wraps put a sample on the raster: at the usual rates, none fits by chance within hours of the right one.
   */
  private wraps(step: number, byClock: number): number {
    const { period } = this;
    if (!this.exact || period === 0) return byClock;
    const fits = (wraps: number): boolean => {
      const rest = (step + wraps * 2 ** 32) % period;
      return wraps >= 0 && (rest <= 1 || rest >= period - 1);
    };
    if (fits(byClock)) return byClock;
    if (fits(0)) return 0;
    for (let away = 1; this.clockIsWrong && away <= SampleClock.WRAPS; away++) {
      const near = [byClock - away, byClock + away].find(fits);
      if (near !== undefined) return near;
    }
    return byClock;
  }

  private lost(step: number): number {
    return Math.round(step / (this.period || this.requested)) - 1;
  }
}
