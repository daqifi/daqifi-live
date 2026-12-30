import './style.css';
import { type Lesson, lessons } from '../lessons/lessons.ts';
import { startDemo } from '../session/demo.ts';
import type { Choice } from '../session/inputs.ts';
import type { Recording } from '../session/recording.ts';
import { type Refusal, RefusalError } from '../session/refusal.ts';
import { Session } from '../session/session.ts';
import { lessonSignals } from '../sim/lesson-signals.ts';
import { analogSignals, digitalSignals } from '../sim/signals.ts';
import { SimulatedTransport } from '../transport/simulated.ts';
import { TransportError } from '../transport/transport.ts';
import { pickPort, type SerialLike, WebSerialTransport } from '../transport/web-serial.ts';
import { runBackdrop } from './backdrop.ts';
import { Chart, type Scale } from './chart.ts';
import { LessonPanel, lessonInAddress } from './lesson.ts';
import { save, SaveError } from './save.ts';
import {
  boardText, closedPromptHelp, countInputs, discardQuestion, endText, facts, hertz, isAndroid, missingSupport, notes, type Question, rateChoices, refusalText, releaseText, startHint, unavailableText,
} from './text.ts';
import { countVisit } from './visits.ts';
import { TimeWindow } from './window.ts';

const SPANS = [1, 2, 5, 10, 30, 60];
const BANKS = [{ id: 'analog', prefix: 'AI', title: 'Analog' }, { id: 'digital', prefix: 'DIO', title: 'Digital' }] as const;
const EVERY = 0xffff;

/** The most memory that the samples may take. A smaller one, to see the page stop: ?memoryMB=1 */
const LIMIT_MB = 256;
const askedMb = Number(new URLSearchParams(location.search).get('memoryMB'));
const limitBytes = (askedMb > 0 && askedMb < LIMIT_MB ? askedMb : LIMIT_MB) * 1024 * 1024;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
};

let session: Session | null = null;
/** The recording that the strips show. */
let shown: Recording | null = null;
/** On a phone, the inputs and the strips take turns in the same place. The style decides when a window is that small. */
let choosing = false;
/** The simulated board, whose circuit a lesson can change. */
let breadboard: SimulatedTransport | null = null;

const chart = new Chart($('strips'), $<HTMLCanvasElement>('plot'), $<HTMLCanvasElement>('axis'));
const time = new TimeWindow(chart, $<HTMLCanvasElement>('plot'), () => shown, () => render(), () => readAloud());

const panel = new LessonPanel((lesson, ohms) => breadboard?.wire({ lesson, ohms }), () => {
  panel.close();
  render();
  $('plot').focus({ preventScroll: true });
});

// --- actions --------------------------------------------------------------------------------------

/** Runs one action at a time. A click while the board is still busy with the last one does nothing. */
let busy = false;
async function act(action: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  render();
  try {
    await action();
  } catch (error) {
    if (!isLoss(error)) report(error);
  } finally {
    busy = false;
    render();
  }
}

/** The page already shows that the board is gone, with the cause. */
const isLoss = (error: unknown): boolean => error instanceof TransportError && session?.phase === 'closed';

function report(error: unknown): void {
  const known = error instanceof TransportError || error instanceof SaveError;
  if (!known) console.error(error);
  toast(known ? error.message : 'Something went wrong. Reload the page to start again.');
}

async function openDemo(lesson: Lesson | null = null): Promise<void> {
  const source = URL.createObjectURL(new Blob([BOARD_WORKER_SOURCE], { type: 'text/javascript' }));
  const board = new SimulatedTransport(new Worker(source));
  const signals = lesson ? lessonSignals(lesson.id, lesson.ohms) : analogSignals;
  const demo = new Session(board, {
    limitBytes,
    labels: { analog: signals.map(({ name }) => name), digital: digitalSignals.map(({ name }) => name) },
    onChange: () => render(),
  });
  session = demo;
  try {
    if (lesson) {
      await demo.open();
      breadboard = board;
      await startLesson(lesson);
    } else {
      await startDemo(demo);
      $('plot').focus({ preventScroll: true });
    }
  } catch (error) {
    session = null;
    await demo.release();
    throw error;
  } finally {
    URL.revokeObjectURL(source);
  }
}

/** The person starts the recording: what the rate does is a part of the lesson. */
async function startLesson(lesson: Lesson): Promise<void> {
  choosing = false;
  session!.requestedHz = 1000;
  await session!.choose({ analog: lesson.analog, digital: 0 });
  panel.start(lesson, session!.simulated);
}

/** Asks which board to use for a lesson. A real one needs a browser that can connect it. */
async function offerLesson(lesson: Lesson): Promise<void> {
  const own = noSupport === null;
  const chosen = await pick({
    title: lesson.title,
    text: `${lesson.summary} It takes about 10 minutes.${own ? ' The simulated board has the circuit already. With your own board, you build it.' : ''}`,
    answers: ['Close', ...(own ? ['Use my own board'] : []), 'Use the simulated board'],
    usual: own ? 2 : 1,
  });
  if (chosen === (own ? 2 : 1)) await openDemo(lesson);
  else if (own && chosen === 1) await connect(lesson);
}

const serial = (navigator as { serial?: SerialLike }).serial;
const noSupport = missingSupport({ secure: isSecureContext, serial: serial !== undefined });

let connecting = false;

/** Connects the board that the person chooses. The last recording stays on the screen until the next one starts. */
async function connect(lesson: Lesson | null = null): Promise<void> {
  let allowStopOf: Refusal | undefined;
  try {
    const port = await pickPort(serial!);
    if (port === null) showClosedPromptHelp();
    while (port !== null) {
      connecting = true;
      render();
      const next = new Session(new WebSerialTransport(port), { limitBytes, onChange: () => render() });
      try {
        await next.open({ allowStopOf });
      } catch (error) {
        if (!(error instanceof RefusalError && error.canStop)) throw error;
        connecting = false;
        render();
        // The person has allowed the stop, and the stream still runs. The same question again would not help.
        if (allowStopOf && (error.reason === allowStopOf || error.reason === 'stream in progress')) throw new TransportError('The board did not stop its stream. Unplug it and plug it in again, then connect again.');
        if (!(await ask(refusalText(error)))) return;
        allowStopOf = error.reason;
        continue;
      }
      const chosen = session !== null && next.continue(session) ? session.choice : { analog: next.analogFound };
      session = next;
      if (lesson) return await startLesson(lesson);
      choosing = true;
      return choose(chosen);
    }
  } catch (error) {
    connecting = false;
    if (error instanceof RefusalError) await ask(refusalText(error));
    else report(error);
    const text = error instanceof TransportError && error.release ? releaseText(error.release) : null;
    if (text) await ask(text);
  } finally {
    connecting = false;
  }
}

/** The hint is on the start page. After Connect again, it is there when the person comes back to that page. */
function showClosedPromptHelp(): void {
  const help = closedPromptHelp(navigator.userAgent);
  if (help) $('hint').replaceChildren(`${help.text} `, element('code', '', help.command), ` ${help.after}`);
}

/** Asks before real signals are lost that only this page has. */
async function mayDiscard(action: string): Promise<boolean> {
  return !shown?.irreplaceable || ask(discardQuestion(shown, action));
}

async function start(): Promise<void> {
  if (await mayDiscard('Replace the recording')) await session!.start({ replaceUnsaved: true });
}

async function leave(): Promise<void> {
  if (!(await mayDiscard(session!.phase === 'closed' ? 'Discard the recording' : 'Disconnect and discard'))) return;
  const { simulated, phase } = session!;
  const text = releaseText(await session!.release());
  session = shown = breadboard = null;
  panel.close();
  $('toast').hidden = true; // it was about the recording that is gone
  choosing = false;
  chart.clear();
  render();
  if (text) await ask(text);
  else if (!simulated && phase !== 'closed') toast('The board is disconnected. Other programs can use it now.');
}

/** Shows a question. Resolves to true for the second answer, which is the one that changes something. */
const ask = async (question: Question): Promise<boolean> => (await pick(question)) === 1;

/** Shows a question. Resolves to the number of the answer. Escape means the first one. */
function pick({ title, text, link, answers, usual = 0 }: Question): Promise<number> {
  const dialog = $<HTMLDialogElement>('dialog');
  $('dialog-title').textContent = title;
  $('dialog-text').textContent = text;
  $('dialog-link').hidden = !link;
  $('dialog-link').textContent = link?.text ?? '';
  $<HTMLAnchorElement>('dialog-link').href = link?.href ?? '';
  $('dialog-answers').replaceChildren(...answers.map((answer, i) => {
    const button = element('button', i === usual ? 'primary' : '', answer);
    button.addEventListener('click', () => dialog.close(String(i)));
    button.autofocus = i === usual;
    return button;
  }));
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(Number(dialog.returnValue)), { once: true }));
}

function choose(change: Partial<Choice>): void {
  session!.choose({ ...session!.choice, ...change }).catch((error: unknown) => {
    if (!isLoss(error)) report(error);
  });
}

// --- controls -------------------------------------------------------------------------------------

function radios<T extends string | number>(
  id: string, options: readonly (readonly [T, string])[], current: T, choose: (value: T) => void,
): void {
  $(id).append(...options.map(([value, text]) => {
    const label = element('label');
    const input = element('input');
    input.type = 'radio';
    input.name = id;
    input.value = String(value);
    input.checked = value === current;
    input.addEventListener('change', () => choose(value));
    label.append(input, element('span', '', text));
    return label;
  }));
}

function buildLessons(): void {
  $('lessons').append(...lessons.map((lesson) => {
    const item = element('li');
    const button = element('button', 'quiet', lesson.title);
    button.addEventListener('click', () => void act(() => offerLesson(lesson)));
    item.append(button);
    return item;
  }));
}

function buildControls(): void {
  radios('span', SPANS.map((span) => [span, `${span} s`] as const), time.view.span, (span) => {
    time.span = span;
  });
  radios<Scale>('scale', [['full', '0–5'], ['fit', 'Fit']], 'full', (scale) => {
    chart.scale = scale;
  });
  for (const { id, prefix, title } of BANKS) {
    const all = element('button', 'quiet', 'All');
    const none = element('button', 'quiet', 'None');
    all.addEventListener('click', () => choose({ [id]: EVERY }));
    none.addEventListener('click', () => choose({ [id]: 0 }));
    all.setAttribute('aria-label', `All ${title.toLowerCase()} inputs`);
    none.setAttribute('aria-label', `No ${title.toLowerCase()} inputs`);
    const pins = element('div', 'pins');
    pins.append(...Array.from({ length: 16 }, (_, i) => {
      const label = element('label', 'pin');
      const input = element('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => choose({ [id]: session!.choice[id] ^ (1 << i) }));
      label.append(input, element('i'), element('span', '', `${prefix}${i}`));
      return label;
    }));
    const buttons = element('div', 'bank-all');
    buttons.append(all, none);
    $(id).append(element('h3', '', title), pins, buttons);
  }
  $('rate').addEventListener('change', () => {
    session!.requestedHz = Number($<HTMLSelectElement>('rate').value);
    render();
  });
  $('run').addEventListener('click', (event) => {
    if (event.detail > 1) return; // the second half of a double click would end what the first one began
    void act(() => (session!.phase === 'recording' || session!.phase === 'stopping' ? session!.stop() : start()));
  });
  $('save').addEventListener('click', () => void act(async () => {
    if (await save(shown!)) toast(shown!.saved === 'yes' ? 'The recording is saved.' : 'The download started.');
  }));
  $('leave').addEventListener('click', () => void act(leave));
  $('live').addEventListener('click', () => time.follow());
  $('inputs').addEventListener('click', () => {
    choosing = !choosing;
    render();
  });
  $('demo').addEventListener('click', () => void act(openDemo));
  for (const id of ['connect', 'again']) $(id).addEventListener('click', () => void act(connect));
  $('connect').hidden = noSupport !== null;
  const demoFirst = noSupport !== null || isAndroid(navigator.userAgent);
  $('demo').classList.toggle('primary', demoFirst);
  $('connect').classList.toggle('primary', !demoFirst);
  if (demoFirst) $('connect').before($('demo'));
  if (noSupport) {
    $('hint').textContent = `${noSupport.text} `;
    if (noSupport.link) {
      const link = element('a', '', noSupport.link);
      link.href = noSupport.link;
      $('hint').append(link);
    }
  } else {
    $('hint').textContent = startHint(navigator.userAgent);
  }
  window.addEventListener('beforeunload', (event) => {
    if (shown?.irreplaceable) event.preventDefault();
  });
}

// --- the page around the strips -------------------------------------------------------------------

let stopBackdrop: (() => void) | null = null;

/** What had the keyboard focus last, unless the person left it. */
let focused: Element | null = null;
const usable = (target: Element | null): target is HTMLElement =>
  target !== null && target !== document.body && !target.matches(':disabled') && target.getClientRects().length > 0;
document.addEventListener('focusin', (event) => {
  focused = event.target as Element;
});
document.addEventListener('focusout', (event) => {
  if (usable(event.target as Element)) focused = null;
});

/** A button that is disabled or goes away loses the focus. Without this, the next Tab would start at the top of the page. */
function keepFocus(): void {
  if (busy || focused === null || usable(document.activeElement)) return;
  [focused, ...['run', 'again', 'connect', 'demo', 'leave'].map($)].find(usable)?.focus(); // this also scrolls to it, when the window is small
}

/** Shows the state of the session. It runs after each change, and not for each sample. */
function render(): void {
  renderState();
  keepFocus();
}

function renderState(): void {
  // The start page stays until the board has told what it is.
  const open = session !== null && session.available.digital.length > 0;
  $('welcome').hidden = open;
  $('scope').hidden = $('board').hidden = $('bar-end').hidden = !open;
  if (open) stopBackdrop?.();
  stopBackdrop = open ? null : stopBackdrop ?? runBackdrop($<HTMLCanvasElement>('backdrop'));
  $<HTMLButtonElement>('demo').disabled = $<HTMLButtonElement>('connect').disabled = busy;
  setText($('connect'), connecting ? 'Connecting…' : 'Connect a board');
  setText($('again'), connecting ? 'Connecting…' : 'Connect again');
  if (!open || !session) return;

  if (session.recording !== shown && session.recording) show(session.recording);
  const { phase, choice, available, limits, requestedHz, simulated } = session;
  const { name, detail } = boardText(session);
  $('board-name').textContent = name;
  $('board-detail').textContent = detail;
  $('simulated').hidden = !simulated;
  const gone = phase === 'closed';
  $('board').classList.toggle('gone', gone);
  $('run').hidden = gone;
  $('again').hidden = !gone;
  $<HTMLButtonElement>('again').disabled = busy;
  setText($('leave'), simulated ? 'Leave demo' : gone ? 'Close' : 'Disconnect');

  const running = phase === 'recording' || phase === 'stopping';
  const run = $<HTMLButtonElement>('run');
  run.classList.toggle('running', running);
  setText(run.querySelector('span')!, running ? 'Stop' : 'Start');
  run.disabled = busy || phase === 'closed' || (!running && (choice.analog | choice.digital) === 0);

  const locked = phase !== 'idle';
  $('scope').classList.toggle('choosing', choosing);
  $('inputs').setAttribute('aria-expanded', String(choosing));
  setText($('inputs'), choosing ? 'Show signals' : `Inputs (${countInputs(choice)})`);
  $<HTMLFieldSetElement>('terminals').disabled = locked;
  for (const { id } of BANKS) {
    for (const [i, pin] of [...$(id).querySelectorAll<HTMLLabelElement>('.pin')].entries()) {
      const reason = available[id][i] ?? null;
      const input = pin.querySelector('input')!;
      input.checked = (choice[id] & (1 << i)) !== 0;
      input.disabled = reason !== null;
      pin.title = reason ?? '';
    }
  }
  const reasons = BANKS.flatMap(({ id, prefix }) => unavailableText(prefix, available[id]));
  $('reasons').hidden = reasons.length === 0;
  $('reasons').replaceChildren(...reasons.map((reason) => element('li', '', reason)));

  const rate = $<HTMLSelectElement>('rate');
  rate.disabled = locked || !limits;
  rate.replaceChildren(...rateChoices(limits, requestedHz).map((hz) => {
    const option = element('option', '', `${hertz(hz)}${hz === limits!.paused ? ' (maximum)' : ''}`);
    option.value = String(hz);
    option.selected = hz === requestedHz;
    return option;
  }));

  // The loss report is complete only after the board has stopped.
  $<HTMLButtonElement>('save').disabled = busy || !shown?.ended || phase === 'stopping';
  $<HTMLButtonElement>('leave').disabled = busy;
  $('live').hidden = !running || time.following;
  $('empty').hidden = shown !== null;
  $('chart').classList.toggle('blank', shown === null);
  $('scope').classList.toggle('learning', panel.lesson !== null);
  $('lesson').hidden = panel.lesson === null;
  renderLesson();
  renderFacts();
}

/** Puts a new recording on the strips. */
function show(recording: Recording): void {
  shown = recording;
  choosing = false;
  const lane = (kind: string, name: string, label: string): HTMLElement => {
    const row = element('div', kind);
    const text = element('span', 'label', label);
    text.title = label;
    const value = element('output', '', '–');
    value.setAttribute('aria-live', 'off'); // a screen reader would read every change of every input
    row.append(element('b', '', name), text, ...(kind === 'lane' ? [element('span', 'range')] : []), value);
    return row;
  };
  const { analog, digital } = recording.setup;
  const lines = element('div', 'lines');
  lines.append(...digital.map(({ name, label }) => lane('line', name, label)));
  $('gutter').replaceChildren(...analog.map(({ name, label }) => lane('lane', name, label)), ...(digital.length > 0 ? [lines] : []));
  $('reading').textContent = '';
  chart.show(recording);
  time.reset();
}

function renderLesson(): void {
  const { phase, simulated } = session!;
  panel.render({ recording: shown, running: phase === 'recording', simulated });
}

function renderFacts(): void {
  setText($('note'), notes(session!).join(' '));
  setText($('ended'), shown ? endText(shown) : ''); // never hidden, or a screen reader would miss the first text
  if (!shown) return $('facts').replaceChildren();
  const items = facts(shown);
  const list = $('facts');
  if (list.childElementCount !== items.length) {
    list.replaceChildren(...items.map(() => {
      const item = element('div');
      item.append(element('dt'), element('dd'));
      return item;
    }));
  }
  for (const [i, { name, value, state = '' }] of items.entries()) {
    const item = list.children[i] as HTMLElement;
    item.dataset.state = state;
    setText(item.firstElementChild!, name);
    setText(item.lastElementChild!, value);
  }
}

/**
 * A text that is written again has two effects, also when it is the same: a screen reader repeats it, and Safari loses
 * a click on the button if that happens before the person lets go of it.
 */
function setText(target: Element, text: string): void {
  if (target.textContent !== text) target.textContent = text;
}

/** The value of each input at a time, in the order of the strips. At the reading line, the analog inputs also have a range. */
function valuesAt(recording: Recording, asked: number): { seconds: number; values: string[]; ranges: string[] } {
  const { analog, digital } = recording.setup;
  const { seconds, codes, levels } = recording.at(asked) ?? { seconds: asked, codes: [], levels: null };
  const missing = '–';
  return {
    seconds,
    values: [
      ...analog.map(({ gain, offset }, i) => ((codes[i] ?? null) === null ? missing : (codes[i]! * gain + offset).toFixed(3))),
      ...digital.map(({ channel }) => (levels === null ? missing : levels & (1 << channel) ? 'High' : 'Low')),
    ],
    ranges: analog.map((_, i) => {
      const code = codes[i] ?? null;
      const range = time.reading === null || code === null ? null : chart.rangeAt(i, time.reading, time.view, code);
      return range?.map((volts) => volts.toFixed(3)).join(' to ') ?? '';
    }),
  };
}

function showValues(recording: Recording): void {
  const { values, ranges } = valuesAt(recording, chart.cursor ?? time.view.end);
  // An old value would look like the one of this moment.
  if (recording.silent && time.following && chart.cursor === null) values.fill('–');
  for (const [i, output] of [...$('gutter').querySelectorAll('output')].entries()) setText(output, values[i] ?? '');
  for (const [i, range] of [...$('gutter').querySelectorAll('.range')].entries()) setText(range, ranges[i]);
}

let readTimer = 0;
/** Tells a screen reader the time and the values, once the reading line stays in one place. */
function readAloud(): void {
  clearTimeout(readTimer);
  readTimer = window.setTimeout(() => {
    if (!shown || shown.samples === 0 || time.reading === null) return setText($('reading'), '');
    const { seconds, values, ranges } = valuesAt(shown, chart.timeAt(time.reading, time.view));
    const names = [...shown.setup.analog, ...shown.setup.digital].map(({ name }) => name);
    const units = shown.setup.analog.length;
    $('reading').textContent = `${seconds.toFixed(3)} seconds. ${names.map((name, i) =>
      `${name} ${values[i] === '–' ? 'missing' : `${values[i]}${i < units ? ' volts' : ''}${ranges[i] ? `, from ${ranges[i]}` : ''}`}`).join(', ')}.`;
  }, 400);
}

let toastTimer = 0;
function toast(message: string): void {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    $('toast').hidden = true;
  }, 9000);
}

// --- drawing --------------------------------------------------------------------------------------

let previousFrame = 0;
let previousText = 0;
let previousLesson = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.25, (now - previousFrame) / 1000);
  previousFrame = now;
  if (!shown || shown.samples === 0) return;
  time.advance(elapsed, shown.store.latest, !shown.ended);
  const asked = time.reading === null ? null : chart.timeAt(time.reading, time.view);
  chart.cursor = asked === null ? null : shown.at(asked)?.seconds ?? asked;
  chart.draw(time.view, time.following);
  if (time.reading !== null || now - previousText > 100) showValues(shown);
  if (now - previousText > 100) {
    previousText = now;
    renderFacts();
  }
  if (now - previousLesson > 300) {
    previousLesson = now;
    renderLesson();
  }
}

buildControls();
buildLessons();
render();
requestAnimationFrame(frame);
countVisit($('visits'));
// A teacher can send the address of a lesson to a class.
const asked = lessonInAddress(location.search);
if (asked) void act(() => offerLesson(asked));
