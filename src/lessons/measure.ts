import type { Recording } from '../session/recording.ts';

/** The volts of one analog input in the last seconds of the recording. A missing value is left out. */
export function lastVolts(recording: Recording, channel: number, seconds: number): { times: number[]; volts: number[] } {
  const column = recording.setup.analog.findIndex((input) => input.channel === channel);
  const times: number[] = [];
  const volts: number[] = [];
  if (column < 0) return { times, volts };
  const { gain, offset } = recording.setup.analog[column];
  const { store } = recording;
  store.visit(store.latest - seconds, store.latest, (time, run, i) => {
    const code = run.code(column, i);
    if (code === null) return;
    times.push(time);
    volts.push(code * gain + offset);
  });
  return { times, volts };
}

const meanOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : meanOf(values);
}

/** The lowest value and the highest one. */
function edges(values: readonly number[]): { low: number; high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return { low, high };
}

/** The mean of each `length` values that follow each other. */
export function movingAverage(values: readonly number[], length: number): number[] {
  const averages: number[] = [];
  let sum = 0;
  for (const [i, value] of values.entries()) {
    sum += value;
    if (i >= length) sum -= values[i - length];
    if (i >= length - 1) averages.push(sum / length);
  }
  return averages;
}

/** How far the values lie from their mean, as a standard deviation. */
export function scatter(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const middle = meanOf(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (values.length - 1));
}

/** Volts. */
const FLAT = 0.1;

/**
 * How many waves there are in a second, as the samples show them. A wave counts when it rises through the middle, after
 * it was clearly below it, so that noise near the middle adds none. Null with fewer than two waves, or with a
 * signal so flat that only its noise would be counted.
 */
export function wavesPerSecond({ times, volts }: { times: readonly number[]; volts: readonly number[] }): number | null {
  const { low, high } = edges(volts);
  const height = high - low;
  if (!(height >= FLAT)) return null;
  const middle = (high + low) / 2;
  let below = false;
  let waves = 0;
  let first = 0;
  let last = 0;
  for (const [i, value] of volts.entries()) {
    if (value < middle - height * 0.2) below = true;
    else if (below && value >= middle) {
      below = false;
      // The time between the two samples when it passed the middle.
      last = times[i] - (times[i] - times[i - 1]) * ((value - middle) / (value - volts[i - 1]));
      if (waves++ === 0) first = last;
    }
  }
  return waves < 2 ? null : (waves - 1) / (last - first);
}
