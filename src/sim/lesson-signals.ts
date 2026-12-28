import type { LessonId } from '../lessons/lessons.ts';
import { type Noise, type Signal, analogSignals } from './signals.ts';

const TAU = Math.PI * 2;
/** A USB supply is rarely 5 V exactly. */
const SUPPLY = 4.93;
const R1 = 10_000;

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
        { name: 'Between R1 and R2', volts: (_, n) => (SUPPLY * ohms) / (R1 + ohms) + 0.003 * n.next() },
      ];
    case 'noise':
      return [
        { name: 'Battery', volts: (_, n) => 1.52 + 0.02 * bell(n) },
        { name: 'Loose wire', volts: (t, n) => 1.2 + 0.25 * Math.sin(TAU * 60 * t) + 0.02 * bell(n) },
      ];
  }
}

/** The inputs that the lesson does not use keep the signals of the demo. */
export function lessonSignals(lesson: LessonId, ohms: number): Signal[] {
  const wired = circuit(lesson, ohms);
  return [...wired, ...analogSignals.slice(wired.length)];
}
