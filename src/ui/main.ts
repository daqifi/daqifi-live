import './style.css';
import { type CsvColumn, csvParts } from '../data/csv.ts';
import { SampleStore } from '../data/store.ts';
import { BoardClient, type LossReport, MISSING, type StreamSession } from '../device/client.ts';
import { voltsPerCode } from '../protocol/status.ts';
import { signals } from '../sim/signals.ts';
import { SimulatedTransport } from '../transport/simulated.ts';
import { type Transport, TransportError } from '../transport/transport.ts';
import { webSerial, WebSerialTransport } from '../transport/web-serial.ts';
import { runBackdrop } from './backdrop.ts';
import { Chart, type Scale, type View } from './chart.ts';

/** The most memory a recording may take. A classroom Chromebook has 4 GB for everything. */
const RECORDING_BYTES = 256 * 1024 * 1024;
const RATES = [1, 10, 50, 100, 250, 500, 1000, 2000, 5000, 10_000];
const SPANS = [1, 2, 5, 10, 30, 60];
const INPUTS = 16;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
};
const whole = new Intl.NumberFormat('en-US');

const chart = new Chart($<HTMLCanvasElement>('plot'));
const view: View = { end: 0, span: 5 };

let client: BoardClient | null = null;
let store: SampleStore | null = null;
/** The recording on screen: the stream that runs, or the last one. */
let recording: { session: StreamSession; names: string[]; startedAt: number; loss: LossReport | null; saved: boolean } | null = null;
let running = false;
/** The strip moves with the newest sample. A drag or a scroll lets go of it. */
let following = true;
let mask = 0b1111;
let hz = 100;
/** The highest rate for the inputs chosen, with and without the board's readings of itself. */
let limits = { normal: 0, fast: 0 };
let limitsPending = false;
/** The inputs changed while the board was asked about the ones before. */
let limitsStale = false;

// --- connection -----------------------------------------------------------------------------------

async function connect(transport: Transport): Promise<void> {
  const next = new BoardClient(transport, {
    onSample: (seconds, values) => store!.append(seconds, values),
    onClosed: (reason) => onClosed(reason),
  });
  document.body.dataset.state = 'busy';
  try {
    const status = await next.connect();
    client = next;
    $('board-name').textContent = next.simulated ? 'Demo board' : status.name || 'Nyquist 1';
    $('board-detail').textContent = next.simulated ? 'Simulated signals' : `Firmware ${status.firmware} · ${status.serial.slice(-6)}`;
    document.body.classList.toggle('simulated', next.simulated);
    showScope();
    await updateLimits();
  } catch (error) {
    document.body.dataset.state = 'welcome';
    throw error;
  }
}

function showScope(): void {
  stopBackdrop();
  document.body.dataset.state = 'connected';
  $('welcome').hidden = true;
  $('scope').hidden = false;
  $('board').hidden = $('disconnect').hidden = false;
  $('empty').textContent = 'Choose the inputs and a rate, then press Start.';
}

function onClosed(reason: string | null): void {
  running = false;
  client = null;
  if (reason !== null && document.body.dataset.state === 'connected') {
    toast(`${reason} ${store && store.length > 0 ? 'The recording is still here: you can save it.' : ''}`);
    document.body.dataset.state = 'lost';
  }
  refresh();
}

/** A recording of real signals that only this page has. */
const unsaved = (): boolean =>
  store !== null && store.length > 0 && !recording?.saved && !document.body.classList.contains('simulated');

async function leave(): Promise<void> {
  if (unsaved() && !confirm('Disconnect and lose this recording? It is not saved.')) return;
  await client?.disconnect();
  recording = store = null;
  $('gutter').replaceChildren();
  $('welcome').hidden = false;
  $('scope').hidden = $('board').hidden = $('disconnect').hidden = true;
  document.body.classList.remove('simulated');
  document.body.dataset.state = 'welcome';
  stopBackdrop = runBackdrop($<HTMLCanvasElement>('backdrop'));
  refresh();
}

// --- recording ------------------------------------------------------------------------------------

async function updateLimits(): Promise<void> {
  if (!client || mask === 0) {
    limits = { normal: 0, fast: 0 };
  } else {
    limits = { fast: await client.configure(mask, true), normal: await client.configure(mask, false) };
    if (hz > limits.fast) hz = limits.fast;
  }
  refresh();
}

async function start(): Promise<void> {
  const board = client!;
  const channels = Array.from({ length: INPUTS }, (_, i) => i).filter((i) => mask & (1 << i));
  await board.configure(mask, hz > limits.normal);
  store = null; // give the memory of the last recording back before the next one asks for it
  store = new SampleStore(channels.length, RECORDING_BYTES);
  view.end = 0;
  following = true;
  chart.setLanes(channels.map((channel) => voltsPerCode(board.status!, channel)));
  const names = channels.map((channel) => (board.simulated ? signals[channel].name : ''));
  buildGutter(channels, names);
  $('empty').textContent = '';
  const session = await board.start(mask, hz);
  recording = { session, names, startedAt: performance.now(), loss: null, saved: false };
  running = true;
}

async function stop(): Promise<void> {
  running = false;
  recording!.loss = await client!.stop();
}

function buildGutter(channels: number[], names: string[]): void {
  $('gutter').replaceChildren(...channels.map((channel, i) => {
    const row = element('div', 'lane');
    const label = element('span', 'lane-name', names[i]);
    label.title = names[i];
    row.append(element('b', '', `AI${channel}`), label, element('output', '', '–'));
    return row;
  }));
}

function columns(): CsvColumn[] {
  return recording!.session.channels.map((channel, i) => ({
    heading: recording!.names[i] ? `AI${channel} ${recording!.names[i]}, simulated (V)` : `AI${channel} (V)`,
    ...chart.lanes[i],
  }));
}

async function save(): Promise<void> {
  const stamp = new Date().toLocaleString('sv').replace(/[: ]/g, '-');
  const suggestedName = `daqifi-${document.body.classList.contains('simulated') ? 'demo-' : ''}${stamp}.csv`;
  const parts = csvParts(store!, columns());
  if (window.showSaveFilePicker) {
    // Written straight to the file, so that a long recording is never in memory twice.
    const handle = await window.showSaveFilePicker({ suggestedName, types: [{ description: 'CSV table', accept: { 'text/csv': ['.csv'] } }] });
    const file = await handle.createWritable();
    for (const part of parts) await file.write(part);
    await file.close();
  } else {
    const encoder = new TextEncoder();
    const link = element('a');
    link.href = URL.createObjectURL(new Blob([...parts].map((part) => encoder.encode(part)), { type: 'text/csv' }));
    link.download = suggestedName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
  recording!.saved = true;
}

// --- controls -------------------------------------------------------------------------------------

/** Runs one action at a time. A click while the board is still busy with the last one does nothing. */
let busy = false;
async function act(action: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  refresh();
  try {
    await action();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return; // the save dialog was closed
    if (!(error instanceof TransportError)) console.error(error);
    toast(error instanceof TransportError ? error.message : 'Something went wrong. Disconnect the board, then connect it again.');
  } finally {
    busy = false;
    refresh();
  }
}

/** The board needs a moment to say what it allows. Clicks that come in that time count too. */
function chooseInputs(next: number): void {
  mask = next;
  if (limitsPending) {
    limitsStale = true;
    refresh();
    return;
  }
  void act(async () => {
    limitsPending = true;
    try {
      do {
        limitsStale = false;
        await updateLimits();
      } while (limitsStale);
    } finally {
      limitsPending = false;
    }
  });
}

function choices<T extends string | number>(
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

function buildControls(): void {
  choices('span', SPANS.map((span) => [span, `${span} s`] as const), view.span, (span) => {
    view.span = span;
  });
  choices<Scale>('scale', [['full', '0–5 V'], ['fit', 'Fit']], 'full', (scale) => {
    chart.scale = scale;
  });
  $('pins').append(...Array.from({ length: INPUTS }, (_, i) => {
    const label = element('label', 'pin');
    const input = element('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => chooseInputs(mask ^ (1 << i)));
    label.append(input, element('i'), element('span', '', `AI${i}`));
    return label;
  }));
  $('all').addEventListener('click', () => chooseInputs(2 ** INPUTS - 1));
  $('none').addEventListener('click', () => chooseInputs(0));
  $('rate').addEventListener('change', () => {
    hz = Number($<HTMLSelectElement>('rate').value);
    refresh();
  });
  $('run').addEventListener('click', () => void act(running ? stop : start));
  $('save').addEventListener('click', () => void act(save));
  $('disconnect').addEventListener('click', () => void act(leave));
  $('live').addEventListener('click', () => {
    following = true;
    refresh();
  });
  $('demo').addEventListener('click', () => void act(startDemo));

  const serial = webSerial();
  const connectButton = $<HTMLButtonElement>('connect');
  if (serial) {
    $('support').textContent = 'The browser asks which device this page may use.';
    connectButton.addEventListener('click', () => void act(async () => {
      const transport = await WebSerialTransport.pick(serial);
      if (transport) await connect(transport);
    }));
  } else {
    connectButton.disabled = true;
    $('support').textContent = 'This browser cannot open USB serial devices. Chrome, Edge and Firefox on a computer can. The demo works here.';
  }
}

async function startDemo(): Promise<void> {
  const source = URL.createObjectURL(new Blob([BOARD_WORKER_SOURCE], { type: 'text/javascript' }));
  hz = 1000;
  await connect(new SimulatedTransport(new Worker(source)));
  URL.revokeObjectURL(source);
  await start();
}

function refresh(): void {
  const connected = client !== null;
  const run = $<HTMLButtonElement>('run');
  run.classList.toggle('running', running);
  run.querySelector('span')!.textContent = running ? 'Stop' : 'Start';
  run.disabled = busy || !connected || mask === 0;
  for (const [i, input] of [...$('pins').querySelectorAll('input')].entries()) input.checked = (mask & (1 << i)) !== 0;
  const locked = running || busy || !connected;
  $<HTMLFieldSetElement>('terminals').disabled = locked && !limitsPending;

  const rate = $<HTMLSelectElement>('rate');
  rate.disabled = locked || limits.fast === 0;
  const rates = [...RATES.filter((value) => value < limits.fast), limits.fast].filter((value) => value > 0);
  if (!rates.includes(hz) && hz < limits.fast) rates.push(hz);
  rate.replaceChildren(...rates.sort((a, b) => a - b).map((value) => {
    const option = element('option', '', value === limits.fast ? `${whole.format(value)} Hz (maximum)` : `${whole.format(value)} Hz`);
    option.value = String(value);
    option.selected = value === hz;
    return option;
  }));

  $<HTMLButtonElement>('save').disabled = busy || running || !store || store.length === 0;
  $<HTMLButtonElement>('disconnect').disabled = busy;
  $<HTMLButtonElement>('connect').disabled = busy || !webSerial();
  $<HTMLButtonElement>('demo').disabled = busy;
  for (const input of $('span').querySelectorAll('input')) input.checked = input.value === String(view.span);
  $('live').hidden = !running || following;
  $('note').textContent = noteText(connected);
}

function noteText(connected: boolean): string {
  if (!connected) return '';
  if (running) return 'Stop to change the inputs or the rate.';
  if (mask === 0) return 'Choose at least one input.';
  if (hz > limits.normal && limits.normal > 0) return `Above ${whole.format(limits.normal)} Hz the board pauses its own voltage and temperature checks.`;
  if (store && store.length > 0 && !recording?.saved) return 'Start replaces this recording. Save it first to keep it.';
  return '';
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

// --- moving through the recording -----------------------------------------------------------------

function letGo(): void {
  if (!following) return;
  following = false;
  refresh();
}

function moveTo(end: number): void {
  const first = store!.earliest + Math.min(view.span, store!.latest - store!.earliest);
  view.end = Math.min(store!.latest, Math.max(first, end));
  if (running && view.end >= store!.latest) following = true;
  else letGo();
  refresh();
}

function buildGestures(): void {
  const plot = $<HTMLCanvasElement>('plot');
  let drag: { x: number; end: number } | null = null;
  plot.addEventListener('pointerdown', (event) => {
    if (!store) return;
    drag = { x: event.offsetX, end: view.end };
    plot.setPointerCapture(event.pointerId);
  });
  plot.addEventListener('pointermove', (event) => {
    if (!store) return;
    if (drag && Math.abs(event.offsetX - drag.x) > 2) {
      chart.cursor = null;
      moveTo(drag.end - ((event.offsetX - drag.x) / chart.plotWidth) * view.span);
    } else if (!drag) {
      pointer = event.offsetX;
    }
  });
  for (const end of ['pointerup', 'pointercancel'] as const) {
    plot.addEventListener(end, () => {
      drag = null;
    });
  }
  plot.addEventListener('pointerleave', () => {
    pointer = null;
  });
  plot.addEventListener('wheel', (event) => {
    if (!store) return;
    event.preventDefault();
    moveTo(view.end + ((event.deltaX || event.deltaY) / chart.plotWidth) * view.span);
  }, { passive: false });
  plot.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined || !store) return;
    event.preventDefault();
    if (event.shiftKey) moveTo(view.end + step * view.span * 0.25);
    else pointer = Math.min(chart.plotWidth, Math.max(0, (pointer ?? chart.plotWidth) + step * 8));
  });
  plot.addEventListener('blur', () => {
    pointer = null;
  });
}

// --- drawing --------------------------------------------------------------------------------------

/** Where the pointer or the keyboard put the reading line, in pixels. */
let pointer: number | null = null;
let previousFrame = 0;
let previousReadout = 0;
/** For measurements: how long the script part of each frame took. */
const frameCosts = new Float32Array(600);
let frames = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.25, (now - previousFrame) / 1000);
  previousFrame = now;
  if (!store || store.length === 0) return;
  const began = performance.now();
  if (following) {
    // Bytes arrive in lumps. The strip moves with the clock and is pulled gently to the newest sample.
    const target = store.latest;
    view.end = !running || Math.abs(target - view.end) > 0.5 ? target : view.end + elapsed + (target - view.end - elapsed) * 0.08;
  }
  const rate = recording?.session.clock.rate || hz;
  chart.cursor = pointer === null ? null : store.at(chart.timeAt(pointer, view))?.seconds ?? null;
  chart.draw(store, view, rate, following);
  if (now - previousReadout > 100 || pointer !== null) {
    previousReadout = now;
    showValues();
    showStatus();
  }
  frameCosts[frames++ % frameCosts.length] = performance.now() - began;
}

function showValues(): void {
  const { codes } = store!.at(chart.cursor ?? Math.min(view.end, store!.latest))!;
  for (const [i, output] of [...$('gutter').querySelectorAll('output')].entries()) {
    const { gain, offset } = chart.lanes[i];
    const code = codes[i];
    output.textContent = code === null || code === undefined ? '–' : (code * gain + offset).toFixed(3);
  }
}

function showStatus(): void {
  const { session, loss } = recording ?? {};
  if (!session || !store) return;
  const missing = loss ? Math.max(loss.missing, loss.boardDropped) : session.clock.missed;
  const problems = missing + session.rejected;
  const capacity = SampleStore.capacitySeconds(store.channels, RECORDING_BYTES, session.clock.rate || hz);
  const items: [string, string, string?][] = [
    ['Time', duration(store.latest)],
    ['Samples', whole.format(session.samples)],
    problems === 0 ? ['Lost', 'None', 'good'] : ['Lost', whole.format(problems), 'bad'],
    ['Rate', `${whole.format(Math.round(session.clock.rate * 10) / 10)} Hz`],
    store.evicted > 0
      ? ['Kept', `last ${duration(store.latest - store.earliest)}`, 'warn']
      : ['Room left', duration(Math.max(0, capacity - store.latest))],
  ];
  const footer = $('status');
  if (footer.childElementCount !== items.length) {
    footer.replaceChildren(...items.map(() => {
      const item = element('span', 'stat');
      item.append(element('span'), element('b'));
      return item;
    }));
  }
  for (const [i, [name, value, state = '']] of items.entries()) {
    const item = footer.children[i] as HTMLElement;
    item.dataset.state = state;
    item.firstElementChild!.textContent = name;
    item.lastElementChild!.textContent = value;
  }
}

function duration(seconds: number): string {
  const total = Math.floor(seconds);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  return `${hours > 0 ? `${hours}:` : ''}${hours > 0 ? pad(Math.floor(total / 60) % 60) : Math.floor(total / 60)}:${pad(total % 60)}`;
}

// The browser asks before it closes a page that holds a recording of real signals.
addEventListener('beforeunload', (event) => {
  if (unsaved()) event.preventDefault();
});

/** What the measurements read. Nothing on the page uses it. */
Object.assign(window, {
  daqifiPoc: {
    read: () => ({
      running, samples: recording?.session.samples ?? 0, bytes: recording?.session.bytes ?? 0,
      missed: recording?.session.clock.missed ?? 0, rejected: recording?.session.rejected ?? 0, loss: recording?.loss ?? null,
      stored: store?.length ?? 0, evicted: store?.evicted ?? 0, storeBytes: store?.bytes ?? 0,
      behind: store && recording ? performance.now() - recording.startedAt - store.latest * 1000 : 0,
      frames, frameCosts: [...frameCosts.subarray(0, Math.min(frames, frameCosts.length))],
    }),
    runs: () => store!.runs(),
    rate: () => recording!.session.clock.rate,
    last: () => store?.at(store.latest)?.codes.map((code) => code ?? MISSING),
    demo: (inputs: number, rate: number, span: number) => act(async () => {
      mask = 2 ** inputs - 1;
      await startDemo();
      await stop();
      await updateLimits();
      hz = Math.min(rate, limits.fast);
      view.span = span;
      await start();
    }),
  },
});

let stopBackdrop = runBackdrop($<HTMLCanvasElement>('backdrop'));
buildControls();
buildGestures();
refresh();
requestAnimationFrame(frame);
