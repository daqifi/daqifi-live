import { AVERAGES, answerText, checkAnswer, findLesson, type Lesson, type LessonId, missingFor, scatterOfAverages, type Step } from '../lessons/lessons.ts';
import { lastVolts, movingAverage } from '../lessons/measure.ts';
import type { Recording } from '../session/recording.ts';

const NS = 'http://www.w3.org/2000/svg';
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
/** How much the picture of the averages shows, in seconds. */
const PICTURE_SECONDS = 0.5;
/** Longer than what a lesson averages for one voltage. */
const SETTLE_SECONDS = 0.7;

export interface LessonState {
  recording: Recording | null;
  running: boolean;
  simulated: boolean;
}

/** A lesson that a person takes, next to the signals. The answers stay in this object, and go nowhere. */
export class LessonPanel {
  lesson: Lesson | null = null;
  /** R2 on the simulated breadboard. */
  ohms = 0;
  /** When the resistor was swapped, in seconds of the recording. */
  private swappedAt: number | null = null;
  private step = 0;
  private answered = false;
  private wrong = 0;
  private average: number = 16;
  private state: LessonState = { recording: null, running: false, simulated: true };
  private readonly onSwap: (lesson: LessonId, ohms: number) => void;

  constructor(onSwap: (lesson: LessonId, ohms: number) => void, onClose: () => void) {
    this.onSwap = onSwap;
    $('lesson-close').addEventListener('click', onClose);
    $('lesson-swap').addEventListener('click', () => {
      this.ohms = this.current.swap!.ohms;
      this.swappedAt = this.state.recording?.store.latest ?? null;
      onSwap(this.lesson!.id, this.ohms);
      this.update();
    });
    $('lesson-form').addEventListener('submit', (event) => {
      event.preventDefault();
      this.check();
    });
    $('lesson-show').addEventListener('click', () => this.reveal());
    $('lesson-back').addEventListener('click', () => this.go(this.step - 1));
    $('lesson-next').addEventListener('click', () => (this.step + 1 < this.lesson!.steps.length ? this.forward() : onClose()));
  }

  start(lesson: Lesson, simulated: boolean): void {
    this.lesson = lesson;
    this.state = { recording: null, running: false, simulated };
    this.ohms = lesson.ohms;
    if (simulated) this.onSwap(lesson.id, this.ohms);
    $('lesson-name').textContent = lesson.title;
    $('lesson-setup').textContent = simulated ? lesson.simulated : lesson.own;
    $('lesson-picture').replaceChildren(...(lesson.id === 'divider' ? [dividerPicture()] : []));
    $<HTMLDetailsElement>('lesson-wiring').open = !simulated || lesson.id === 'divider';
    this.go(0);
  }

  close(): void {
    this.lesson = null;
    this.state = { ...this.state, recording: null }; // its samples take memory
  }

  /** Shows what changes with the recording. It runs a few times a second. */
  render(state: LessonState): void {
    if (!this.lesson) return;
    if (state.recording !== this.state.recording) this.swappedAt = null;
    this.state = state;
    this.update();
  }

  private get current(): Step {
    return this.lesson!.steps[this.step];
  }

  private forward(): void {
    if (this.state.simulated) $<HTMLDetailsElement>('lesson-wiring').open = false; // the room is for the step
    this.go(this.step + 1);
  }

  private go(step: number): void {
    this.step = step;
    this.answered = false;
    this.wrong = 0;
    const { title, text, question, averagesOf } = this.current;
    const count = this.lesson!.steps.length;
    $('lesson-count').textContent = `Step ${step + 1} of ${count}`;
    $('lesson-step').textContent = title;
    $('lesson-text').replaceChildren(...text.map((paragraph) => Object.assign(document.createElement('p'), { textContent: paragraph })));
    $('lesson-question').textContent = question.text;
    $('lesson-unit').textContent = question.unit;
    $<HTMLInputElement>('lesson-answer').value = '';
    $('lesson-feedback').textContent = '';
    $('lesson-averages').hidden = averagesOf === undefined;
    $('lesson-next').textContent = step + 1 < count ? 'Next step' : 'Finish';
    $('lesson-back').hidden = step === 0;
    if (averagesOf !== undefined) this.buildTable();
    this.update();
    $('lesson-step').focus({ preventScroll: true });
    $('lesson').scrollTop = 0;
  }

  private get missing(): string | null {
    const { recording, running, simulated } = this.state;
    const missing = missingFor(this.current, this.lesson!, recording, { running, ohms: simulated ? this.ohms : null });
    if (missing !== null || this.swappedAt === null || !recording) return missing;
    // An average over the moment of the swap would be the voltage of neither resistor.
    return recording.store.latest < this.swappedAt + SETTLE_SECONDS ? 'Wait a moment for the new voltage.' : null;
  }

  private update(): void {
    const { swap, averagesOf } = this.current;
    const { recording, simulated } = this.state;
    const missing = this.missing;
    $('lesson-swap').hidden = !swap || !simulated || this.ohms === swap.ohms;
    $('lesson-swap').textContent = swap?.button ?? '';
    $('lesson-by-hand').textContent = swap && !simulated ? swap.byHand : '';
    // Once the answer is given, the person can stop the recording and read on.
    setText($('lesson-missing'), this.answered ? '' : missing ?? '');
    $<HTMLInputElement>('lesson-answer').disabled = $<HTMLButtonElement>('lesson-check').disabled = this.answered || missing !== null;
    $('lesson-show').hidden = this.answered || this.wrong === 0;
    $<HTMLButtonElement>('lesson-show').disabled = missing !== null;
    $('lesson-next').classList.toggle('primary', this.answered);
    if (averagesOf !== undefined) this.showAverages(missing === null ? recording : null, averagesOf);
  }

  private check(): void {
    const { recording } = this.state;
    if (this.answered || this.missing !== null) return;
    const verdict = checkAnswer(this.current, $<HTMLInputElement>('lesson-answer').value, recording);
    if (verdict === 'right') return this.finish('Right.');
    if (verdict === 'wrong') this.wrong++;
    this.say({
      wrong: `Not yet. ${this.current.question.hint}`,
      'not a number': 'Type a number.',
      'too little': 'This recording does not show it clearly enough. Check the signal, and record a little longer.',
    }[verdict]);
    this.update();
    $('lesson-answer').focus();
  }

  private reveal(): void {
    const text = answerText(this.current, this.state.recording);
    if (text !== null) this.finish(`The answer is ${text}.`);
  }

  private finish(verdict: string): void {
    const text = answerText(this.current, this.state.recording);
    const measured = verdict === 'Right.' && text !== null && this.current.seconds > 0 ? ` This recording gives ${text}.` : '';
    this.answered = true;
    this.say(`${verdict}${measured} ${this.current.question.after}`);
    this.update();
    $('lesson-next').focus();
  }

  private say(text: string): void {
    $('lesson-feedback').textContent = text;
  }

  // --- averages ---

  private buildTable(): void {
    $('lesson-table').replaceChildren(...AVERAGES.map((length) => {
      const row = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'average', value: String(length), checked: length === this.average });
      input.addEventListener('change', () => {
        this.average = length;
        this.update();
      });
      label.append(input, ` ${length}`);
      name.append(label);
      row.append(name, document.createElement('td'));
      return row;
    }));
  }

  private showAverages(recording: Recording | null, channel: number): void {
    const rows = [...$('lesson-table').children];
    const table = recording ? scatterOfAverages(recording, channel) : [];
    for (const [i, row] of rows.entries()) {
      const volts = table[i]?.volts ?? null;
      setText(row.lastElementChild!, volts === null ? '–' : `${(volts * 1000).toFixed(volts < 0.01 ? 2 : 1)} mV`);
    }
    drawAverages($<HTMLCanvasElement>('lesson-plot'), recording ? lastVolts(recording, channel, PICTURE_SECONDS).volts : [], this.average);
  }
}

/** The samples in grey, and their averages in blue on top. */
function drawAverages(canvas: HTMLCanvasElement, volts: number[], length: number): void {
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = devicePixelRatio;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  if (volts.length < length + 1 || width === 0) return;
  const context = canvas.getContext('2d')!;
  // The style resolves only the colours of real properties for a light or a dark page.
  const { color, borderTopColor } = getComputedStyle(canvas);
  const low = Math.min(...volts);
  const high = Math.max(...volts);
  const line = (values: number[], from: number, ink: string, thickness: number): void => {
    context.strokeStyle = ink;
    context.lineWidth = thickness * scale;
    context.beginPath();
    for (const [i, value] of values.entries()) {
      context.lineTo(((from + i) / (volts.length - 1)) * canvas.width, (0.95 - (0.9 * (value - low)) / (high - low || 1)) * canvas.height);
    }
    context.stroke();
  };
  line(volts, 0, borderTopColor, 1);
  line(movingAverage(volts, length), length - 1, color, 2);
}

/** The two resistors, from +5 V down to ground, and the two inputs. */
function dividerPicture(): SVGSVGElement {
  const make = (tag: string, attributes: Record<string, string | number>, text = ''): SVGElement => {
    const made = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, String(value));
    made.textContent = text;
    return made;
  };
  const picture = make('svg', { viewBox: '0 0 220 150', role: 'img', 'aria-label': 'R1 from +5 V to a middle point, and R2 from there to ground. AI0 is on +5 V, AI1 on the middle point.' }) as SVGSVGElement;
  picture.append(
    make('path', { d: 'M90 14V30M90 62V88M90 120V136M76 136H104M81 141H99M86 146H94M90 20H150M90 75H150' }),
    make('rect', { x: 80, y: 30, width: 20, height: 32 }),
    make('rect', { x: 80, y: 88, width: 20, height: 32 }),
    make('circle', { cx: 90, cy: 20, r: 3 }),
    make('circle', { cx: 90, cy: 75, r: 3 }),
    make('text', { x: 72, y: 18, 'text-anchor': 'end' }, '+5 V'),
    make('text', { x: 72, y: 51, 'text-anchor': 'end' }, 'R1'),
    make('text', { x: 72, y: 109, 'text-anchor': 'end' }, 'R2'),
    make('text', { x: 72, y: 145, 'text-anchor': 'end' }, 'Ground'),
    make('text', { x: 156, y: 25 }, 'AI0'),
    make('text', { x: 156, y: 80 }, 'AI1'),
  );
  return picture;
}

/** A screen reader repeats a text that is written again, also when it is the same. */
function setText(target: Element, text: string): void {
  if (target.textContent !== text) target.textContent = text;
}

/** The lesson that the address asks for: ?lesson=divider */
export const lessonInAddress = (search: string): Lesson | null => findLesson(new URLSearchParams(search).get('lesson'));
