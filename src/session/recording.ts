import { MISSING, SampleStore } from '../data/store.ts';
import type { Sample } from '../protocol/frames.ts';
import { SampleClock } from './clock.ts';
import { INPUT_COUNT, stampsExactly } from './inputs.ts';

export interface AnalogInput {
  name: string;
  channel: number;
  /** Volts = code x gain + offset, from the range and the calibration that the board reported. */
  gain: number;
  offset: number;
  /** What is wired to it, if the page knows. */
  label: string;
}
export interface DigitalLine {
  name: string;
  channel: number;
  label: string;
}

export interface RecordingSetup {
  analog: AnalogInput[];
  digital: DigitalLine[];
  requestedHz: number;
  timestampHz: number;
  /** Codes from 0 up to this one are possible. */
  adcCodes: number;
  /** The rate needed the board to pause its own voltage and temperature readings. */
  monitoringPaused: boolean;
  firmware: string;
  simulated: boolean;
  limitBytes: number;
}

/** What one recording is made of: its samples, its settings, its losses and why it ended. */
export class Recording {
  readonly setup: RecordingSetup;
  readonly store: SampleStore;
  /** In the time zone of that moment: the computer can be in another one when the person saves. */
  readonly startedAt = localTime(new Date());
  /** Samples that arrived without a value for a chosen input. */
  incomplete = 0;
  /** Parts of the stream that had to be skipped. */
  damaged = 0;
  /** Samples that came after the end. */
  late = 0;
  /** The board's own count of dropped samples. Undefined until the stop, null if it did not answer. */
  boardDropped: number | null | undefined;
  /**
   * Samples that the board had taken but not sent when it stopped. They leave no gap: the recording ends earlier.
   * Null when the board gave no count: it did not answer, or its firmware is too old.
   */
  discardedAtStop: number | null = 0;
  /**
   * Samples that the board sent before the first one here, or after the last one. They leave no gap either.
   * Null when the counts of the board are not there, or cannot be right.
   */
  lostAtEnds: number | null = 0;
  /** Null while it runs. The text is for people. */
  endReason: string | null = null;
  saved: 'no' | 'download started' | 'yes' = 'no';
  /** It runs, but no samples arrive. */
  silent = false;

  private readonly clock: SampleClock;
  private readonly values = new Int32Array(INPUT_COUNT);
  private readonly lines: number;

  constructor(setup: RecordingSetup) {
    this.setup = setup;
    this.lines = setup.digital.reduce((mask, { channel }) => mask | (1 << channel), 0);
    this.store = new SampleStore(setup.analog.length, this.lines, setup.limitBytes);
    this.clock = new SampleClock(setup.timestampHz, setup.requestedHz, stampsExactly(setup.firmware));
  }

  get samples(): number {
    return this.store.length;
  }
  get missing(): number {
    return this.clock.missing;
  }
  /** Samples per second from the board's time stamps, or null when that is not known. */
  get measuredHz(): number | null {
    return this.clock.rate;
  }
  get ended(): boolean {
    return this.endReason !== null;
  }
  get memoryFull(): boolean {
    return this.endReason === MEMORY_FULL;
  }
  /** Seconds until the memory limit. */
  get secondsLeft(): number {
    return this.store.room / (this.measuredHz ?? this.setup.requestedHz);
  }

  /** The board and the page can count the same loss as missing samples or as incomplete ones. */
  get boardAgrees(): boolean {
    return this.boardDropped === undefined || this.boardDropped === this.missing || this.boardDropped === this.missing + this.incomplete;
  }
  /** Nothing is missing between the first sample and the last one. */
  get unbroken(): boolean {
    return this.missing === 0 && this.damaged === 0 && this.incomplete === 0 && !this.boardDropped;
  }
  get nothingLost(): boolean {
    return this.unbroken && this.boardDropped !== null && this.discardedAtStop === 0 && this.lostAtEnds === 0 && !this.silent;
  }
  /** Real signals that only this page has. */
  get irreplaceable(): boolean {
    return !this.setup.simulated && this.samples > 0 && this.saved !== 'yes';
  }

  /** The sample at a time, or null in a gap. The newest one counts for every time after it. */
  at(seconds: number): ReturnType<SampleStore['at']> {
    const sample = this.store.at(seconds);
    const inGap = sample !== null && seconds > 0 && seconds < this.store.latest
      && Math.abs(sample.seconds - seconds) * (this.measuredHz ?? this.setup.requestedHz) > 1.5;
    return inGap ? null : sample;
  }

  /** Stores a sample. False = the bytes cannot be a sample of this recording. */
  add(sample: Sample, now = Date.now()): boolean {
    const channels = this.setup.analog.length;
    const { values, count, mask, hasDigital } = sample;
    const short = count !== channels;
    if (short && (count === 0 ? !hasDigital || mask !== 0 : bits(mask) !== count || mask >>> channels !== 0)) return false;
    if (count === 0 && !hasDigital) return false;
    if (sample.ticks === 0) return false; // the board sends 1 for a stamp of 0, so these bytes have no stamp
    for (let i = 0; i < count; i++) if (values[i] < 0 || values[i] >= this.setup.adcCodes) return false;
    if (this.ended) {
      this.late++;
      return true;
    }
    if (!this.clock.accepts(sample.ticks, now)) return false;
    if (this.store.room === 0) {
      this.endReason = MEMORY_FULL;
      this.late++;
      return true;
    }
    let next = 0;
    for (let j = 0; j < channels; j++) this.values[j] = !short || mask & (1 << j) ? values[next++] : MISSING;
    if (short || (this.lines !== 0 && !hasDigital)) this.incomplete++;
    const missing = this.missing;
    const seconds = this.clock.next(sample.ticks, now);
    this.store.append(seconds, this.values, hasDigital ? sample.digital : null, this.missing > missing);
    return true;
  }

  /** Compares with the board, which knows how many samples there must be from its first tick to its last one. */
  compare(due: number | null): void {
    const rest = due === null ? -1 : due - this.samples - this.late - this.missing;
    this.lostAtEnds = rest < 0 ? null : rest;
  }

  /** Damage after the end is no part of the recording. */
  addDamage(): void {
    if (!this.ended) this.damaged++;
  }

  end(reason: string): void {
    this.silent = false;
    this.endReason ??= reason;
  }
}

/** Local time with its difference from UTC, for a file name. Without it, the hour when the clocks go back comes two times. */
function localTime(date: Date): string {
  const ahead = -date.getTimezoneOffset();
  const pad = (value: number): string => String(value).padStart(2, '0');
  const zone = `${ahead < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(ahead) / 60))}${pad(Math.abs(ahead) % 60)}`;
  return date.toLocaleString('sv').replace(/[: ]/g, '-') + zone; // Swedish writes 2026-12-23 14:05:09
}

export const MEMORY_FULL = 'memory full';
export const STOPPED = 'stopped';

function bits(mask: number): number {
  let count = 0;
  for (let rest = mask; rest !== 0; rest &= rest - 1) count++;
  return count;
}
