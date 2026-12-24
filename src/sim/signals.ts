/** The demo's inputs: what a class would really wire to the board. */

const TAU = Math.PI * 2;
const bump = (phase: number, at: number, width: number): number => Math.exp(-(((phase - at) / width) ** 2));

/** Small deterministic noise source, so that a test run is the same every time. */
export class Noise {
  private state: number;
  constructor(seed = 0x9e3779b9) {
    this.state = seed >>> 0;
  }
  /** Uniform in -1..1. */
  next(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 0x80000000 - 1;
  }
}

export interface Signal {
  name: string;
  volts(t: number, noise: Noise): number;
}

/** Where the pendulum is, in volts from the middle. It is released every 24 s and loses height. */
const pendulum = (t: number): number => 2 * Math.exp(-(t % 24) / 14) * Math.cos(TAU * 0.6 * (t % 24));

/** The time since the ball last touched the floor and its height, 0 to 1. */
function ball(t: number): { sinceBounce: number; height: number } {
  let left = t % 5;
  let flight = 0.95;
  while (left > flight && flight > 0.04) {
    left -= flight;
    flight *= 0.8;
  }
  const flying = flight > 0.04;
  return { sinceBounce: flying ? left : 0, height: flying ? 4 * (left / flight) * (1 - left / flight) * (flight / 0.95) ** 2 : 0 };
}

/** Volts between 0 and 5. */
export const analogSignals: readonly Signal[] = [
  {
    name: 'Heartbeat', // 72 beats a minute: P, Q, R, S and T waves
    volts: (t, n) => {
      const p = (t * 1.2) % 1;
      return 1.5 + 0.22 * bump(p, 0.2, 0.028) - 0.28 * bump(p, 0.335, 0.009) + 2.6 * bump(p, 0.36, 0.011)
        - 0.55 * bump(p, 0.388, 0.011) + 0.48 * bump(p, 0.6, 0.05) + 0.02 * n.next();
    },
  },
  {
    name: 'Pendulum',
    volts: (t, n) => 2.5 + pendulum(t) + 0.01 * n.next(),
  },
  {
    name: 'Bouncing ball',
    volts: (t, n) => 0.4 + 4 * ball(t).height + 0.012 * n.next(),
  },
  {
    name: 'Guitar string',
    volts: (t, n) => {
      const s = t % 2.5;
      return 2.5 + Math.exp(-s * 1.7) * (1.3 * Math.sin(TAU * 82.4 * s) + 0.6 * Math.sin(TAU * 164.8 * s)
        + 0.3 * Math.sin(TAU * 247.2 * s)) + 0.012 * n.next();
    },
  },
  {
    name: 'Capacitor',
    volts: (t, n) => {
      const s = t % 4;
      return (s < 2 ? 4.6 * (1 - Math.exp(-s / 0.38)) : 4.6 * Math.exp(-(s - 2) / 0.38)) + 0.15 + 0.008 * n.next();
    },
  },
  {
    name: 'Room light', // lamp flicker at twice the mains frequency, and a cloud
    volts: (t, n) => 3 + 0.7 * Math.sin(TAU * 0.07 * t) + 0.28 * Math.abs(Math.sin(TAU * 60 * t)) + 0.02 * n.next(),
  },
  {
    name: 'Warm water', // a thermistor put in warm water every 40 s
    volts: (t, n) => {
      const s = t % 40;
      return 1.1 + 2.5 * (1 - Math.exp(-s / 6)) * Math.exp(-s / 45) + 0.01 * n.next();
    },
  },
  { name: 'Breathing', volts: (t, n) => 2.4 + 1.1 * Math.sin(TAU * 0.25 * t + 0.6 * Math.sin(TAU * 0.25 * t)) + 0.02 * n.next() },
  { name: 'Sine 1 Hz', volts: (t) => 2.5 + 2 * Math.sin(TAU * t) },
  { name: 'Cosine 1 Hz', volts: (t) => 2.5 + 2 * Math.cos(TAU * t) },
  { name: 'Square 2 Hz', volts: (t, n) => ((t * 2) % 1 < 0.5 ? 4.2 : 0.6) + 0.008 * n.next() },
  { name: 'Triangle', volts: (t) => 0.5 + 4 * Math.abs(((t * 0.8) % 1) * 2 - 1) },
  { name: 'Two tones', volts: (t) => 2.5 + 1.1 * Math.sin(TAU * 20 * t) + 1.1 * Math.sin(TAU * 21 * t) },
  {
    name: 'Sweep', // 1 to 41 Hz in 8 s
    volts: (t) => {
      const s = t % 8;
      return 2.5 + 1.8 * Math.sin(TAU * (s + 2.5 * s * s));
    },
  },
  {
    name: 'Motor start', // inrush, then commutator ripple
    volts: (t, n) => {
      const s = t % 6;
      if (s > 4.2) return 0.12 + 0.01 * n.next();
      return 1.7 + 2.6 * Math.exp(-s / 0.16) + 0.22 * Math.sin(TAU * 48 * s) + 0.05 * n.next();
    },
  },
  { name: 'Open input', volts: (t, n) => 0.9 + 0.25 * Math.sin(TAU * 60 * t) + 0.16 * n.next() },
];

export interface DigitalSignal {
  name: string;
  high(t: number): boolean;
}

const clock = (hz: number) => (t: number): boolean => (t * hz) % 1 < 0.5;
/** Turns of a knob that someone turns back and forth, with 20 steps in a turn. */
const knob = (t: number): number => 20 * 0.8 * Math.sin(TAU * 0.1 * t);

export const digitalSignals: readonly DigitalSignal[] = [
  { name: 'Light gate', high: (t) => Math.abs(pendulum(t)) < 0.06 }, // the pendulum blocks it at the middle
  { name: 'Ball on floor', high: (t) => ball(t).sinceBounce < 0.012 },
  { name: 'Push button', high: (t) => [0.4, 1.9, 2.3, 5.1].some((at) => t % 7 >= at && t % 7 < at + 0.18) },
  { name: 'Wheel turns', high: (t) => (t * 2.2) % 1 < 0.06 },
  { name: 'Knob A', high: (t) => Math.sin(TAU * knob(t)) > 0 },
  { name: 'Knob B', high: (t) => Math.cos(TAU * knob(t)) > 0 },
  { name: 'Clock 1 Hz', high: clock(1) },
  { name: 'Clock 10 Hz', high: clock(10) },
  { name: 'Clock 100 Hz', high: clock(100) },
  { name: 'Servo', high: (t) => (t % 0.02) < 0.0015 + 0.0005 * Math.sin(TAU * 0.25 * t) },
  { name: 'Motion', high: (t) => t % 13 > 4 && t % 13 < 7.5 },
  { name: 'Door', high: (t) => t % 17 < 11 },
  { name: 'Heater', high: (t) => t % 9 < 3.2 },
  { name: 'Water drops', high: (t) => (t % 1.3) < 0.01 },
  { name: 'Always high', high: () => true },
  { name: 'Always low', high: () => false },
];
