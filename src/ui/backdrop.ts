import { analogSignals, Noise } from '../sim/signals.ts';

/** The welcome screen's moving strips: three of the demo's signals. Returns the function that stops them. */
export function runBackdrop(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext('2d')!;
  const noise = new Noise();
  const strips = [analogSignals[0], analogSignals[2], analogSignals[3]];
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
    const end = 20 + (still ? 0 : now / 1000);
    const strip = height / strips.length;
    for (const [i, signal] of strips.entries()) {
      context.beginPath();
      for (let x = 0; x <= width; x += 1.5) {
        // The time of a point stays on a fixed raster, so the trace moves without flicker.
        const t = Math.floor((end - (width - x) / 170) * 400) / 400;
        context.lineTo(x, strip * (i + 1) - (signal.volts(Math.max(0, t), noise) / 5) * strip * 0.92);
      }
      context.stroke();
    }
    if (!still) frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}
