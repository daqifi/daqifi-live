import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerText, checkAnswer, findLesson, type Lesson, type LessonId, lessons, missingFor, scatterOfAverages } from '../src/lessons/lessons.ts';
import type { Recording } from '../src/session/recording.ts';
import { Session } from '../src/session/session.ts';
import { SimulatedBoard } from '../src/sim/board.ts';
import { lessonSignals } from '../src/sim/lesson-signals.ts';
import type { Signal } from '../src/sim/signals.ts';
import { TestLink } from './link.ts';

const lesson = (id: LessonId): Lesson => findLesson(id)!;

/** Records the circuit of a lesson, as the page does. */
async function record(id: LessonId, hz: number, seconds: number, { ohms = 1000, wiring, analog = lesson(id).analog }: { ohms?: number; wiring?: Signal[]; analog?: number } = {}): Promise<Recording> {
  const board = new SimulatedBoard();
  board.wiring = wiring ?? lessonSignals(id, ohms);
  const session = new Session(new TestLink(board, 'simulated'), { limitBytes: 64 * 1024 * 1024 });
  await session.open();
  session.requestedHz = hz;
  await session.choose({ analog, digital: 0 });
  await session.start();
  const recording = session.recording!;
  while (recording.store.latest < seconds) await new Promise((resolve) => setTimeout(resolve, 20));
  await session.release();
  return recording;
}
const sine = (hz: number): Signal[] => [{ name: '', volts: (t) => 2.5 + 1.5 * Math.sin(2 * Math.PI * hz * t) }];

test('lessons', { concurrency: true }, async (t) => {
  const it = (name: string, run: () => Promise<void> | void): void => void t.test(name, run);

  it('INV-092, INV-094: the right rates show a wave of 9 Hz, and 10 Hz shows one of 1 Hz', async () => {
    const { steps } = lesson('sample-rate');
    const [fast, slow, enough] = await Promise.all([record('sample-rate', 1000, 3), record('sample-rate', 10, 5), record('sample-rate', 50, 3)]);
    assert.deepEqual([answerText(steps[0], fast), answerText(steps[1], slow), answerText(steps[2], enough)], ['9 per second', '1 per second', '9 per second']);
    assert.equal(checkAnswer(steps[0], '9', fast), 'right');
    assert.equal(checkAnswer(steps[0], '1', fast), 'wrong');
    assert.equal(checkAnswer(steps[1], '9', slow), 'wrong');
  });

  it('INV-094: with a generator at 7 Hz, 7 is right', async () => {
    const [step] = lesson('sample-rate').steps;
    const recording = await record('sample-rate', 1000, 2, { wiring: sine(7) });
    assert.equal(checkAnswer(step, '7', recording), 'right');
    assert.equal(checkAnswer(step, '9', recording), 'wrong');
    assert.equal(answerText(step, recording), '7 per second');
  });

  it('INV-094: no text after an answer claims a frequency that the recording can contradict', () => {
    // The student can set the generator to another frequency. So 9 Hz is only in a sentence that says "at 9 Hz".
    for (const { question } of lesson('sample-rate').steps) assert.doesNotMatch(question.after.replaceAll(/\bat 9 Hz/g, ''), /\b9\b/);
  });

  it('INV-094: a constant voltage has no waves to count', async () => {
    const recording = await record('sample-rate', 1000, 1, { wiring: [{ name: '', volts: (_, n) => 2 + 0.01 * n.next() }] });
    assert.equal(checkAnswer(lesson('sample-rate').steps[0], '0', recording), 'too little');
  });

  it('INV-092, INV-094: the divider gives half, a predicted voltage and the unknown resistor', async () => {
    const { steps } = lesson('divider');
    const [equal, small, unknown] = await Promise.all([1000, 470, 2200].map((ohms) => record('divider', 1000, 1, { ohms })));
    assert.equal(answerText(steps[0], equal)!.slice(0, 3), '2.4'); // half would be 2.465: the input is like 20 kΩ beside R2
    assert.equal(checkAnswer(steps[0], '2.46', equal), 'right');
    assert.equal(checkAnswer(steps[1], '1.58', equal), 'right');
    assert.equal(checkAnswer(steps[1], '2.46', equal), 'wrong');
    assert.equal(checkAnswer(steps[2], '1.58', small), 'right');
    assert.equal(answerText(steps[3], unknown), '2.2 kΩ');
    assert.equal(checkAnswer(steps[3], '2.2', unknown), 'right');
    assert.equal(checkAnswer(steps[3], '1.98', unknown), 'right'); // the formula, without the input
    assert.equal(checkAnswer(steps[3], '1.5', unknown), 'wrong');
    const other = await record('divider', 1000, 1, { ohms: 1500 });
    for (const answer of ['1.5', '1.4']) assert.equal(checkAnswer(steps[3], answer, other), 'right');
    const open = await record('divider', 1000, 1, { ohms: 1e9 });
    assert.notEqual(checkAnswer(steps[3], '2.2', open), 'right');
    assert.equal(checkAnswer(steps[3], '10', unknown), 'wrong');
  });

  it('INV-092: averages of 100 samples have a tenth of the noise, and 17 samples remove a hum of 60 Hz', async () => {
    const { steps } = lesson('noise');
    const recording = await record('noise', 1000, 5);
    const ratio = steps[1].question.expected(recording)!;
    assert.ok(ratio > 7.5 && ratio < 13, String(ratio));
    const hum = new Map(scatterOfAverages(recording, 1).map(({ length, volts }) => [length, volts!]));
    assert.ok(hum.get(17)! < hum.get(25)! / 3);
    assert.equal(checkAnswer(steps[2], '17', recording), 'right');
    assert.equal(checkAnswer(steps[2], '25', recording), 'wrong');
  });

  it('INV-092: where the mains have 50 Hz, 20 samples are right', async () => {
    const hum: Signal = { name: '', volts: (t) => 1.2 + 0.25 * Math.sin(2 * Math.PI * 50 * t) };
    assert.equal(checkAnswer(lesson('noise').steps[2], '20', await record('noise', 1000, 5, { wiring: [hum, hum] })), 'right');
  });

  it('INV-095: numbers can have a comma, and a word is no wrong answer', () => {
    const rule = lesson('sample-rate').steps[3];
    for (const answer of ['1000', '1,000', ' 1000 ']) assert.equal(checkAnswer(rule, answer, null), 'right', answer);
    for (const answer of ['500', '10,00', '100,0', '1,0,00', '0,1000']) assert.notEqual(checkAnswer(rule, answer, null), 'right', answer);
    for (const answer of ['', 'fast', '1 000 Hz']) assert.equal(checkAnswer(rule, answer, null), 'not a number', answer);
    const voltage = { ...rule, question: { ...rule.question, expected: () => 1.576, within: () => 0.05 } };
    for (const answer of ['1.58', '1,58', '1,576']) assert.equal(checkAnswer(voltage, answer, null), 'right', answer);
    const noise = { ...rule, question: { ...rule.question, expected: () => 20.1, within: () => 4 } };
    for (const answer of ['2,0', '0,20', '2,01']) assert.equal(checkAnswer(noise, answer, null), 'wrong', answer);
    for (const answer of ['20,1', '20.1']) assert.equal(checkAnswer(noise, answer, null), 'right', answer);
    const large = { ...rule, question: { ...rule.question, expected: () => 1234567.5, within: () => 0 } };
    assert.equal(checkAnswer(large, '1,234,567.5', null), 'right');
  });

  it('INV-091: the page says what is missing, one thing at a time', async () => {
    const [first, slow] = lesson('sample-rate').steps;
    const divider = lesson('divider');
    const missing = (step: typeof first, from: Lesson, recording: Recording | null, running: boolean, ohms: number | null = null) => missingFor(step, from, recording, { running, ohms });
    assert.equal(missing(first, lesson('sample-rate'), null, false), 'Choose 1,000 Hz and select Start.');
    assert.equal(missing(divider.steps[0], divider, null, false), 'Select Start.');
    assert.equal(missing(lesson('sample-rate').steps[3], lesson('sample-rate'), null, false), null);

    const recording = await record('divider', 1000, 1, { analog: 0b1 });
    assert.equal(missing(first, lesson('sample-rate'), recording, true), 'Wait a few seconds for enough samples.');
    assert.equal(missing(first, lesson('sample-rate'), recording, false), 'The recording is too short. Record at least 3 s.');
    assert.equal(missing(slow, lesson('sample-rate'), recording, true), 'Select Stop, choose 10 Hz and select Start.');
    assert.equal(missing(divider.steps[1], divider, recording, true), 'Select Stop. Choose AI0 and AI1 on the left, and select Start.');

    const both = await record('divider', 1000, 1);
    assert.equal(missing(divider.steps[2], divider, both, true, 1000), 'Select Swap R2 for 470 Ω.');
    assert.equal(missing(divider.steps[2], divider, both, false, 470), 'Select Start, so that the page sees the voltage of this moment.');
    assert.equal(missing(divider.steps[2], divider, both, true, 470), null);
    assert.equal(missing(divider.steps[2], divider, both, true, null), null); // a real board can't tell
  });

  it('INV-089: each lesson says how to build it, and warns before a voltage that is not allowed', () => {
    assert.equal(lessons.length, 3);
    for (const { own } of lessons) assert.match(own, /^You need /);
    assert.match(lesson('sample-rate').own, /Never give an input less than 0 V or more than 5 V/);
    assert.match(lesson('divider').own, /Never connect \+5 V to ground without a resistor/);
    assert.equal(findLesson('cooking'), null);
    assert.equal(findLesson(null), null);
  });
});
