import { analogSignals, Noise } from '../sim/signals.ts';

const PIXELS_PER_SECOND = 170;
/** Seconds between two points of a line, less than a pixel. */
const STEP = 1 / 240;

/** A heartbeat, a bouncing ball, and a string that vibrates slowly enough to see it. */
const STRIPS: readonly ((t: number) => number)[] = [
  ...[analogSignals[0], analogSignals[2]].map(({ volts }) => (t: number) => volts(t, SILENCE)),
  (t) => 2.5 + 1.9 * Math.exp(-(t % 2.5) * 1.7) * Math.sin(Math.PI * 2 * 14 * (t % 2.5)),
];
/** Noise that differs in each frame would make the lines shiver. */
const SILENCE = Object.assign(new Noise(), { next: () => 0 });

/** The start page's moving strips. Returns the function that stops them. */
export function runBackdrop(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext('2d')!;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame = 0;

  const draw = (now: number): void => {
    const ratio = Math.min(2, devicePixelRatio);
    const { clientWidth: width, clientHeight: height } = canvas;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = getComputedStyle(canvas).color;
    context.lineWidth = 2;
    context.lineJoin = 'round';
    const end = 60 + (still ? 0 : now / 1000);
    const strip = height / STRIPS.length;
    // The points stay on fixed times and move with the paper. On fixed places they would hit a peak in one
    // frame and miss it in the next.
    const first = Math.max(0, Math.floor((end - width / PIXELS_PER_SECOND) / STEP));
    const last = Math.ceil(end / STEP);
    for (const [i, volts] of STRIPS.entries()) {
      context.beginPath();
      for (let n = first; n <= last; n++) {
        context.lineTo(width - (end - n * STEP) * PIXELS_PER_SECOND, strip * (i + 1) - (volts(n * STEP) / 5) * strip * 0.92);
      }
      context.stroke();
    }
    if (!still) frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}
