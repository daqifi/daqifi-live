import type { LessonId } from '../lessons/lessons.ts';
import { type Noise, type Signal, analogSignals } from './signals.ts';

const TAU = Math.PI * 2;
/** A USB supply is rarely 5 V exactly. */
const SUPPLY = 4.93;
const R1 = 1000;
/** An input of a Nyquist 1 is like a resistor to ground. Measured on 2026-12-29: 5.02 V through 9.85 kΩ gave 3.33 V. */
const INPUT = 20_000;

/** The voltage between R1 and R2, with the input beside R2. */
function divided(r2: number): number {
  const beside = (r2 * INPUT) / (r2 + INPUT);
  return (SUPPLY * beside) / (R1 + beside);
}

/** Noise with a bell curve and a standard deviation of 1: eight even numbers together come close enough. */
function bell(n: Noise): number {
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += n.next();
  return sum / Math.sqrt(8 / 3);
}

/** The circuit of a lesson, from AI0 on. `ohms` is the resistor that the person can swap. */
function circuit(lesson: LessonId, ohms: number): Signal[] {
  switch (lesson) {
    case 'sample-rate':
      return [{ name: 'Signal generator', volts: (t, n) => 2.5 + 1.8 * Math.sin(TAU * 9 * t) + 0.004 * n.next() }];
    case 'divider':
      return [
        { name: 'Supply', volts: (_, n) => SUPPLY + 0.003 * n.next() },
        { name: 'Between R1 and R2', volts: (_, n) => divided(ohms) + 0.003 * n.next() },
      ];
    case 'noise':
      return [
        // As on a free input of a real Nyquist 1 on 2026-12-30: a mean of 15.7 mV, a scatter of 0.68 mV, and no hum.
        { name: 'Battery', volts: (_, n) => 1.52 + 0.0006 * bell(n) },
        { name: 'Nothing connected', volts: (_, n) => 0.0157 + 0.0006 * bell(n) },
      ];
  }
}

/** The inputs that the lesson does not use keep the signals of the demo. */
export function lessonSignals(lesson: LessonId, ohms: number): Signal[] {
  const wired = circuit(lesson, ohms);
  return [...wired, ...analogSignals.slice(wired.length)];
}
