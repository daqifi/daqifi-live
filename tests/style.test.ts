import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8');
type Colour = [number, number, number];
const parse = (hex: string): Colour => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Colour;
const mix = (a: Colour, b: Colour, part: number): Colour => a.map((value, i) => value * part + b[i] * (1 - part)) as Colour;
function brightness(colour: Colour): number {
  const [r, g, b] = colour.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The contrast as WCAG 2.2 defines it. */
function contrast(a: Colour, b: Colour): number {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

for (const [i, mode] of ['light', 'dark'].entries()) {
  test(`text has a contrast of 4.5 and marks have 3, in the ${mode} colours`, () => {
    const token = Object.fromEntries([...css.matchAll(/--([\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map((match) => [match[1], parse(match[2 + i])]));
    const { bench, paper, ink, blue, stop, warn, edge } = token;
    const control = mix(ink, bench, 0.07); // behind the choices for the window and the volts
    const pairs: [string, Colour, Colour, number][] = [
      ...['ink', 'ink-2', 'ink-3', 'blue', 'blue-deep', 'good', 'warn', 'stop'].map((name): [string, Colour, Colour, number] => [`${name} on the bench`, token[name], bench, 4.5]),
      ...['ink', 'ink-2', 'ink-3', 'blue', 'blue-deep'].map((name): [string, Colour, Colour, number] => [`${name} on paper`, token[name], paper, 4.5]),
      ['a choice', token['ink-2'], control, 4.5],
      ['a blue button', token['on-blue'], blue, 4.5],
      ['the stop button', token['on-blue'], stop, 4.5],
      ['the mark of the demo', warn, mix(warn, bench, 0.16), 4.5],
      ['a message', paper, ink, 4.5],
      ['the edge of a list', edge, bench, 3],
      ['the edge of the chosen one', edge, control, 3],
    ];
    const weak = pairs.map(([name, a, b, least]) => [name, contrast(a, b), least] as const).filter(([, found, least]) => !(found >= least));
    assert.deepEqual(weak, []);
  });
}
