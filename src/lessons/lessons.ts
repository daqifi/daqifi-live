import type { Recording } from '../session/recording.ts';
import { channelsOf } from '../session/inputs.ts';
import { lastVolts, mean, movingAverage, scatter, wavesPerSecond } from './measure.ts';

export type LessonId = 'sample-rate' | 'divider' | 'noise';

export interface Step {
  title: string;
  /** One paragraph each. */
  text: string[];
  /** The rate that the recording must have, if the step depends on it. */
  hz?: number;
  /** How long the recording must be. 0 = the step needs no recording. */
  seconds: number;
  /** The resistor R2 that this step needs, in ohms. The simulated board has a button for it. */
  swap?: { ohms: number; button: string; byHand: string };
  /** Shows the scatter of averages of this analog input. */
  averagesOf?: number;
  question: {
    text: string;
    unit: string;
    /** The right answer, from what this recording shows. Null when it shows too little. */
    expected(recording: Recording | null): number | null;
    /** How far an answer may be from it. */
    within(expected: number): number;
    /** Decimals of the answer that the page shows. */
    decimals: number;
    hint: string;
    /** What to learn from it, after the answer. */
    after: string;
  };
}

export interface Lesson {
  id: LessonId;
  title: string;
  summary: string;
  /** The analog inputs, one bit each. */
  analog: number;
  /** What the simulated board has on its inputs, and how to build the same on a real one. */
  simulated: string;
  own: string;
  /** R2 at the start. */
  ohms: number;
  steps: Step[];
}

/** The lengths of the averages that the noise lesson compares, in samples. */
export const AVERAGES = [1, 10, 17, 20, 25, 100] as const;
/** An input of a Nyquist 1 is like this resistor to ground. */
const INPUT_KOHM = 20;
/** How much of the recording the lesson looks at, in seconds. */
const LOOK = 5;

const exactly = (): number => 0;
const share = (part: number) => (expected: number): number => Math.abs(expected) * part;
const volts = (recording: Recording | null, channel: number, seconds = LOOK): number[] =>
  (recording ? lastVolts(recording, channel, seconds).volts : []);
const waves = (recording: Recording | null): number | null =>
  (recording ? wavesPerSecond(lastVolts(recording, 0, LOOK)) : null);

/** The scatter that is left in averages of each length, in volts. */
export function scatterOfAverages(recording: Recording, channel: number): { length: number; volts: number | null }[] {
  const values = volts(recording, channel);
  return AVERAGES.map((length) => ({ length, volts: scatter(movingAverage(values, length)) }));
}

export const lessons: readonly Lesson[] = [
  {
    id: 'sample-rate',
    title: 'Sample rate',
    summary: 'See what happens to a wave when the board samples it too slowly.',
    analog: 0b1,
    simulated: 'A signal generator is on AI0. It makes a steady wave.',
    own: 'You need a signal generator. Set it to a sine wave of 9 Hz between 1 V and 4 V. Connect its output to AI0 and its ground to a ground pin of the board. Never give an input less than 0 V or more than 5 V.',
    ohms: 0,
    steps: [
      {
        title: 'Look at the wave',
        text: ['Choose 1,000 Hz and select Start. The board now measures the voltage 1,000 times a second.', 'Set the time shown to 1 s and count the waves.'],
        hz: 1000,
        seconds: 3,
        question: {
          text: 'How many waves are there in one second?',
          unit: 'per second',
          expected: waves,
          within: () => 1,
          decimals: 1,
          hint: 'Count from one top to the next. With 1 s shown, the number of tops in the window is the answer.',
          after: 'This number is the frequency of the signal. Its unit is the hertz (Hz): one wave in a second is 1 Hz.',
        },
      },
      {
        title: 'Sample it slowly',
        text: ['Select Stop, choose 10 Hz and select Start again. Set the time shown to 5 s. The generator has not changed.'],
        hz: 10,
        seconds: 5,
        question: {
          text: 'How many waves are there in one second now?',
          unit: 'per second',
          expected: waves,
          within: () => 0.3,
          decimals: 1,
          hint: 'Count the tops in 5 s and divide by 5.',
          after: 'A generator at 9 Hz makes no such slow wave. The board looks every 0.1 s, and by then the real wave has made almost one full turn. The samples catch it a little earlier in its turn each time, and together they look like a slow wave. That is called aliasing. Nothing in the picture tells you that it is wrong.',
        },
      },
      {
        title: 'Sample it faster',
        text: ['To see a wave, you need more than two samples in each one. For 9 Hz, that is more than 18 Hz.', 'Stop, choose 50 Hz and start again. Show 1 s.'],
        hz: 50,
        seconds: 3,
        question: {
          text: 'How many waves are there in one second?',
          unit: 'per second',
          expected: waves,
          within: () => 1,
          decimals: 1,
          hint: 'The tops have corners now. Count them as before.',
          after: 'The number is right again. The shape is still rough: at 9 Hz, a wave has only five or six samples. For a good picture, take ten or more.',
        },
      },
      {
        title: 'Use the rule',
        text: ['You want to record a tone of 400 Hz.'],
        seconds: 0,
        question: {
          text: 'Which is the lowest rate in the list of this page that counts its waves correctly?',
          unit: 'Hz',
          expected: () => 1000,
          within: exactly,
          decimals: 0,
          hint: 'You need more than two samples in each wave. The list has 100, 250, 500, 1,000 and 2,000 Hz.',
          after: '400 Hz needs more than 800 samples a second, and 1,000 Hz is the first rate above that. If you don’t know how fast a signal is, start with a high rate.',
        },
      },
    ],
  },
  {
    id: 'divider',
    title: 'Voltage divider',
    summary: 'Predict the voltage between two resistors, measure it, and find an unknown resistor.',
    analog: 0b11,
    simulated: 'Two resistors, R1 and R2, are in a row from +5 V to ground. AI0 measures the supply, and AI1 the point between the resistors.',
    own: 'You need two resistors of 1 kΩ, one of 470 Ω and one that someone else picks for you, between 220 Ω and 2.2 kΩ. Connect R1 (1 kΩ) from +5 V to a free row of the breadboard, and R2 (1 kΩ) from that row to ground. Connect AI0 to +5 V and AI1 to the row between them. Never connect +5 V to ground without a resistor.',
    ohms: 1000,
    steps: [
      {
        title: 'Two equal resistors',
        text: ['R1 and R2 both have 1 kΩ. Select Start. The supply on AI0 is close to 5 V.'],
        seconds: 1,
        swap: { ohms: 1000, button: 'Put 1 kΩ back', byHand: 'R2 must be the 1 kΩ resistor.' },
        question: {
          text: 'What is the voltage on AI1?',
          unit: 'V',
          expected: (recording) => mean(volts(recording, 1, 0.5)),
          within: () => 0.1,
          decimals: 2,
          hint: 'Read the number next to AI1.',
          after: 'Without the board, the same current goes through both resistors, and they are equal. So each one takes half of the voltage. With the board, AI1 is a little lower than half, because the input takes a part of the current. It is like a third resistor of 20 kΩ beside R2.',
        },
      },
      {
        title: 'Predict before you measure',
        text: ['Each resistor takes a share of the voltage that fits its resistance: AI1 = AI0 × R2 ÷ (R1 + R2).', 'You will swap R2 for one of 470 Ω. Do the calculation first.'],
        seconds: 1,
        question: {
          text: 'What will AI1 show with R2 = 470 Ω?',
          unit: 'V',
          expected: (recording) => {
            const supply = mean(volts(recording, 0, 0.5));
            return supply === null ? null : (supply * 470) / 1470;
          },
          within: () => 0.05,
          decimals: 2,
          hint: 'R1 + R2 is 1,470 Ω. Divide 470 by 1,470 and multiply by the voltage on AI0.',
          after: 'Good. Now see if the circuit agrees.',
        },
      },
      {
        title: 'Measure it',
        text: ['Swap the resistor and watch AI1 while the recording runs.'],
        seconds: 1,
        swap: { ohms: 470, button: 'Swap R2 for 470 Ω', byHand: 'Swap R2 for the resistor of 470 Ω now.' },
        question: {
          text: 'What is the voltage on AI1 now?',
          unit: 'V',
          expected: (recording) => mean(volts(recording, 1, 0.5)),
          within: () => 0.05,
          decimals: 2,
          hint: 'Read the number next to AI1 while the recording runs.',
          after: 'A small difference from your prediction is normal. Most resistors may be 1 % or 5 % off, and the input takes a little current too.',
        },
      },
      {
        title: 'Find the unknown resistor',
        text: ['Now a resistor without a label is in the place of R2. The formula also works the other way round: R2 = R1 × AI1 ÷ (AI0 − AI1).'],
        seconds: 1,
        swap: { ohms: 2200, button: 'Swap R2 for the unknown one', byHand: 'Swap R2 for the resistor that someone picked for you.' },
        question: {
          text: 'How large is it?',
          unit: 'kΩ',
          expected: (recording) => {
            const supply = mean(volts(recording, 0, 0.5));
            const middle = mean(volts(recording, 1, 0.5));
            if (supply === null || middle === null || supply - middle < 0.05) return null;
            const both = middle / (supply - middle); // R2 with the input beside it
            return both < INPUT_KOHM ? (INPUT_KOHM * both) / (INPUT_KOHM - both) : null;
          },
          // Up to 2.2 kΩ, the formula of this step gives at most 10 % less, because it leaves the input out.
          within: share(0.12),
          decimals: 2,
          hint: 'Read AI0 and AI1. Subtract them first, then divide AI1 by the result, and multiply by 1 kΩ.',
          after: 'You have just measured a resistance with a board that measures only voltages. The formula gives a little less than the resistor has, 10 % less at 2.2 kΩ, because the 20 kΩ of the input are beside R2. This answer counts them. Many sensors for temperature and light work like this: their resistance changes, and a divider makes a voltage of it.',
        },
      },
    ],
  },
  {
    id: 'noise',
    title: 'Noise',
    summary: 'See how averages make a measurement steadier, and which ones remove the hum of the mains.',
    analog: 0b11,
    simulated: 'A battery is on AI0. A long wire that ends nowhere is on AI1.',
    own: 'You need an AA battery and a loose wire of about 1 m. Connect the + of the battery to AI0 and its − to ground. Connect one end of the wire to AI1 and leave the other end free. It must touch nothing.',
    ohms: 0,
    steps: [
      {
        title: 'Nothing is quite steady',
        text: ['Choose 1,000 Hz and select Start. Then set Volts to Fit and look at AI0. The voltage of a battery does not jump, but the samples do. That is noise.'],
        hz: 1000,
        seconds: 5,
        averagesOf: 0,
        question: {
          text: 'The first row of the table shows the scatter of single samples. How large is it?',
          unit: 'mV',
          expected: (recording) => inMillivolts(scatter(volts(recording, 0))),
          within: (expected) => Math.max(1, expected * 0.2),
          decimals: 1,
          hint: 'Read the row for 1 sample.',
          after: 'The scatter is the standard deviation. If the noise is random, about two of three samples are no further than this from the mean.',
        },
      },
      {
        title: 'Take averages',
        text: ['In an average, the noise that goes up cancels a part of the noise that goes down. Select the rows of the table. The blue line is the average, and the grey one the samples.'],
        hz: 1000,
        seconds: 5,
        averagesOf: 0,
        question: {
          text: 'How many times smaller is the scatter with 100 samples than with 1?',
          unit: 'times',
          expected: (recording) => {
            if (!recording) return null;
            const table = scatterOfAverages(recording, 0);
            const [one, hundred] = [1, 100].map((length) => table.find((row) => row.length === length)!.volts);
            return one && hundred ? one / hundred : null;
          },
          within: share(0.3),
          decimals: 0,
          hint: 'Divide the scatter in the row for 1 by the one in the row for 100.',
          after: 'For random noise it is about 10, the square root of 100. Four times as many samples halve the noise. The price is time: 100 samples take 0.1 s, and anything faster is gone from the average.',
        },
      },
      {
        title: 'Hum is not random',
        text: ['The table now shows AI1, the loose wire. It picks up the mains from the cables in the walls. Set the time shown to 1 s to see the waves.'],
        hz: 1000,
        seconds: 5,
        averagesOf: 1,
        question: {
          text: 'Which length works best, apart from 100 samples?',
          unit: 'samples',
          expected: (recording) => {
            if (!recording) return null;
            const table = scatterOfAverages(recording, 1).filter(({ length }) => length !== 1 && length !== 100);
            if (table.some((row) => row.volts === null)) return null;
            return table.reduce((best, row) => (row.volts! < best.volts! ? row : best)).length;
          },
          within: exactly,
          decimals: 0,
          hint: 'Look for the smallest scatter in the rows for 10, 17, 20 and 25.',
          after: 'More samples are not always better. At 1,000 Hz, 17 samples take 17 ms, and that is one full wave of 60 Hz. Its upper half cancels its lower half. Where the mains have 50 Hz, one wave takes 20 ms. An average over 0.1 s holds only full waves of both.',
        },
      },
    ],
  },
];

function inMillivolts(value: number | null): number | null {
  return value === null ? null : value * 1000;
}

export const findLesson = (id: string | null): Lesson | null => lessons.find((lesson) => lesson.id === id) ?? null;

const listed = (names: string[]): string => names.join(' and ');

/** What the person still has to do before the page can check an answer, or null. */
export function missingFor(step: Step, lesson: Lesson, recording: Recording | null, state: { running: boolean; ohms: number | null }): string | null {
  if (step.seconds === 0) return null;
  const channels = channelsOf(lesson.analog);
  const rate = step.hz === undefined ? '' : `${step.hz.toLocaleString('en-US')} Hz`;
  if (recording === null) return rate ? `Choose ${rate} and select Start.` : 'Select Start.';
  if (!channels.every((channel) => recording.setup.analog.some((input) => input.channel === channel))) {
    return `${state.running ? 'Select Stop. ' : ''}Choose ${listed(channels.map((channel) => `AI${channel}`))} on the left, and select Start.`;
  }
  if (step.hz !== undefined && recording.setup.requestedHz !== step.hz) return `${state.running ? 'Select Stop, choose' : 'Choose'} ${rate} and select Start.`;
  if (step.swap && state.ohms !== null && state.ohms !== step.swap.ohms) return `Select ${step.swap.button}.`;
  if (step.swap && !state.running) return 'Select Start, so that the page sees the voltage of this moment.';
  if (recording.store.latest < step.seconds) return state.running ? 'Wait a few seconds for enough samples.' : `The recording is too short. Record at least ${step.seconds} s.`;
  return null;
}

export type Verdict = 'right' | 'wrong' | 'not a number' | 'too little';

/** The numbers that a text can mean. "1,58" has a decimal comma, "1,000.5" a separator of thousands, and "1,576" can be both. */
function readings(text: string): number[] {
  const decimal = /^[^,]*,[^,.]*$/.test(text) ? text.replace(',', '.') : text;
  const thousands = /^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(text) ? [text.replaceAll(',', '')] : [];
  return text === '' ? [] : [decimal, ...thousands].map(Number).filter(Number.isFinite);
}

/** Compares an answer with the recording. It is right if one way to read it is. */
export function checkAnswer({ question }: Step, text: string, recording: Recording | null): Verdict {
  const answers = readings(text.trim());
  if (answers.length === 0) return 'not a number';
  const expected = question.expected(recording);
  if (expected === null) return 'too little';
  return answers.some((answer) => Math.abs(answer - expected) <= question.within(expected) + 1e-9) ? 'right' : 'wrong';
}

/** The answer that this recording gives, with its unit. */
export function answerText({ question }: Step, recording: Recording | null): string | null {
  const expected = question.expected(recording);
  return expected === null ? null : `${expected.toLocaleString('en-US', { maximumFractionDigits: question.decimals })} ${question.unit}`;
}
