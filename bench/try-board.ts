// Tries the code of this page on a real Nyquist 1, without a browser. See docs/try-a-board.md.
//   npm run try-board                        lists the ports and opens none
//   npm run try-board -- /dev/cu.usbmodem1101 [--seconds 10] [--allow-sd-off]
// It stops before it changes anything if the board is busy. It never writes to the SD card or deletes from it.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { findStreamAnswer, Scpi, STREAM_QUESTION } from '../src/protocol/scpi.ts';
import type { Choice } from '../src/session/inputs.ts';
import type { Recording } from '../src/session/recording.ts';
import { Session } from '../src/session/session.ts';
import { RefusalError } from '../src/session/refusal.ts';
import { SETTINGS, settingNames } from '../src/session/settings.ts';
import { lossText } from '../src/ui/text.ts';
import { TransportError } from '../src/transport/transport.ts';
import { TtyTransport } from './tty.ts';

const { values: options, positionals: [path] } = parseArgs({
  allowPositionals: true,
  options: { seconds: { type: 'string', default: '10' }, 'allow-sd-off': { type: 'boolean', default: false } },
});
if (!path) {
  // It opens none by itself: another device can have such a name too.
  const ports = readdirSync('/dev').filter((name) => /^(cu\.usbmodem|ttyACM)/.test(name));
  console.log(ports.length === 0 ? 'There is no board. Check the cable, wait ten seconds and run this again.'
    : `Run the line of your board:\n${ports.map((name) => `npm run try-board -- /dev/${name}`).join('\n')}`);
  process.exit(ports.length === 0 ? 1 : 0);
}
const seconds = Number(options.seconds);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const results: { check: string; passed: boolean; detail: string }[] = [];
function check(name: string, passed: boolean, detail = ''): void {
  results.push({ check: name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
}
class StopHere extends Error {}

/** What the person can do about an error that is no fault of the page. */
function advice(error: unknown): string | null {
  const text = String(error);
  if (open.session?.lostReason) return `${open.session.lostReason} Restart the board, because its settings can be different. Then run the script again.`;
  if (error instanceof RefusalError && error.reason === 'port in use') return 'Another program has the port. Close the DAQiFi app and each browser tab with the page, then run the script again.';
  if (error instanceof TransportError) return `${error.message} Restart the board, then run the script again.`;
  if (/ENOENT|ENXIO|ENODEV/.test(text)) return `There is no port ${path}. Check the cable, look for the name again and run the script again.`;
  return null;
}

/** Sends lines to the board and returns what came back, without the page's session. It ends at a question without an answer. */
async function consoleWith(lines: string[]): Promise<Record<string, string>> {
  const link = new TtyTransport(path);
  let text = '';
  let heard = 0;
  await link.open({ onData: (chunk) => { text += new TextDecoder('latin1').decode(chunk); heard = performance.now(); }, onCut: () => {}, onClosed: () => {} });
  const answers: Record<string, string> = {};
  for (const line of lines) {
    text = '';
    heard = performance.now();
    await link.write(new TextEncoder().encode(`${line}\r\n`));
    const limit = performance.now() + 2000;
    while (performance.now() < limit && (text === '' || performance.now() - heard < 150)) await sleep(20);
    answers[line] = text;
    if (text === '' && line.endsWith('?')) break;
  }
  await link.close();
  await sleep(200);
  return answers;
}

/** Without the prompt and the echo of the line. */
const answerOnly = (line: string, text: string): string =>
  text.replaceAll('DAQIFI> ', '').split('\r\n').filter((part) => part !== '' && part !== line).join(' | ');
async function readSettings(): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await consoleWith(settingQueries)).map(([line, text]) => [line, answerOnly(line, text)]));
}

const settingQueries = settingNames.map((name) => SETTINGS[name].query);

/** The one that has the port now. */
const open: { session?: Session } = {};
async function connect(): Promise<{ session: Session; link: TtyTransport }> {
  const link = new TtyTransport(path);
  const session = new Session(link, { limitBytes: 256 * 1024 * 1024 });
  await session.open();
  open.session = session;
  return { session, link };
}

/** `keep` gets the bytes from the start to the stop, and none from before: a reply there has the serial number of the board. */
async function record(session: Session, choice: Choice, hz: 'highest' | number, link?: TtyTransport, keep?: (chunk: Uint8Array) => void): Promise<Recording> {
  await session.choose(choice);
  session.requestedHz = hz === 'highest' ? session.limits!.paused : hz;
  if (link && keep) link.onBytes = keep;
  await session.start({ replaceUnsaved: true });
  await sleep(seconds * 1000);
  await session.stop();
  if (link) link.onBytes = null;
  if (session.lostReason) throw new StopHere(advice(null)!);
  return session.recording!;
}
const outcome = (recording: Recording): string =>
  `${recording.samples} samples, ${recording.measuredHz?.toFixed(1) ?? 'not measured'} Hz of ${recording.setup.requestedHz} Hz, lost: ${lossText(recording)}`;
/** At a stop, the board throws away the few samples that still wait in its queue. That is the end of the recording and not a loss in it. */
const STOP_QUEUE_S = 0.02;
const good = ({ unbroken, boardDropped, lostAtEnds, discardedAtStop, silent, samples: count, setup }: Recording): boolean =>
  unbroken && boardDropped === 0 && lostAtEnds === 0 && !silent && count > 0.9 * seconds * setup.requestedHz
  && discardedAtStop !== null && discardedAtStop <= Math.max(1, STOP_QUEUE_S * setup.requestedHz);

const samples: Uint8Array[] = [];
let serial = '';
let stopped = false;
let before: Record<string, string> = {};
try {
  const first = await consoleWith([STREAM_QUESTION]);
  const state = findStreamAnswer(first[STREAM_QUESTION]);
  check('the board answers four questions on one line', state !== null, state?.streaming ? '' : JSON.stringify(answerOnly(STREAM_QUESTION, first[STREAM_QUESTION]).slice(0, 80)));
  if (state === null) throw new StopHere('The page cannot tell if this board is busy, so nothing was changed. Is it the right port? Unplug the board and see which name goes away.');
  if (state.streaming) throw new StopHere('The board is streaming. Stop that in the program that started it. If you ended this script early, restart the board. Then try again. Nothing was changed.');
  if (state.sdLogging && !options['allow-sd-off']) {
    throw new StopHere('SD logging is on. The page turns it off and leaves it off. Add --allow-sd-off to allow that. Nothing was changed.');
  }
  const found = await readSettings();
  const unknown = Object.keys(found).filter((query) => !/^-?\d+$/.test(found[query]));
  check('the board gives all its settings', unknown.length === 0, unknown.join(', '));
  if (unknown.length > 0) throw new StopHere('Without them they cannot be put back, so nothing was changed.');
  // The page leaves a target on the SD card, 2 or 3, on USB: SD logging stays off, and the board refuses it then.
  before = { ...found, ...(Number(found[SETTINGS.target.query]) >= 2 && { [SETTINGS.target.query]: '0' }) };

  const { session, link } = await connect();
  const { partNumber, firmware, calM } = session.board;
  check('the page connects', true, `${partNumber}, firmware ${firmware}, ${calM.length} calibrations`);
  const offered = (kind: 'analog' | 'digital'): number => session.available[kind].filter((reason) => reason === null).length;
  check('all inputs are offered', offered('analog') === 16 && offered('digital') === 16, `${offered('analog')} analog, ${offered('digital')} digital`);

  serial = session.board.serial;
  const four = await record(session, { analog: 0xf, digital: 1 }, 1000, link, (chunk) => samples.push(Uint8Array.from(chunk)));
  check('4 analog inputs and 1 digital line at 1,000 Hz', good(four), outcome(four));
  const readings = [...four.store.runs()].flatMap((run) => Array.from({ length: run.length }, (_, i) => four.setup.analog.map((_, c) => run.code(c, i))));
  for (const [c, { name, gain, offset }] of four.setup.analog.entries()) {
    const volts = readings.map((codes) => codes[c]).filter((code) => code !== null).map((code) => code * gain + offset);
    console.log(`      ${name}: ${(volts.reduce((sum, value) => sum + value, 0) / volts.length).toFixed(4)} V on average, `
      + `${volts.reduce((a, b) => Math.min(a, b)).toFixed(4)} to ${volts.reduce((a, b) => Math.max(a, b)).toFixed(4)} V`);
  }
  for (const [name, choice] of [
    ['16 analog inputs at the highest rate', { analog: 0xffff, digital: 0 }],
    ['16 analog inputs and 16 digital lines at the highest rate', { analog: 0xffff, digital: 0xffff }],
    ['16 digital lines alone at the highest rate', { analog: 0, digital: 0xffff }],
  ] as const) {
    const recording = await record(session, choice, 'highest');
    check(name, good(recording), outcome(recording));
  }
  check('the monitoring of the board is on again', !session.monitoringUnconfirmed);

  // A page that is closed leaves its stream running. The next page has to find the answer between the samples.
  await session.choose({ analog: 0xffff, digital: 0xffff });
  session.requestedHz = 1000;
  await session.start({ replaceUnsaved: true });
  await link.close();
  await sleep(500);
  const second = await connect();
  check('the page finds its old stream, stops it and connects', second.link.sent.includes(Scpi.stop));
  const { notRestored } = await second.session.release();
  check('the page releases the board', notRestored.length === 0, notRestored.join(', '));
  check('no SD card command but "off" was sent', [...link.sent, ...second.link.sent]
    .every((line) => line.split(';').every((unit) => !/STOR/i.test(unit) || /SD:ENAble( 0|\?)$/.test(unit))));
} catch (error) {
  const help = error instanceof StopHere ? error.message : advice(error);
  if (help) console.log(`STOP  ${help}`);
  else check('no error', false, String(error));
  stopped = true;
  await open.session?.release();
}

const lost = open.session?.lostReason != null;
if (Object.keys(before).length > 0 && !lost) {
  // The second connection found the settings of the first one, so they are put back here.
  try {
    await sleep(300);
    const now = await readSettings();
    const answers = !Object.values(now).includes('');
    if (answers) {
      await consoleWith(settingNames.filter((name) => now[SETTINGS[name].query] !== before[SETTINGS[name].query])
        .map((name) => SETTINGS[name].set(Number(before[SETTINGS[name].query]))));
    }
    const after = answers ? await readSettings() : now;
    const unknown = settingNames.filter((name) => !after[SETTINGS[name].query]).map((name) => SETTINGS[name].name);
    const different = settingQueries.filter((query) => after[query] !== before[query]);
    check('the board has the settings from before', different.length === 0, unknown.length > 0
      ? `the board gave no answer for ${unknown.join(', ')}. Restart the board.`
      : different.map((query) => `${query} ${before[query]} -> ${after[query]}`).join(', '));
  } catch (error) {
    check('the board has the settings from before', false, `${advice(error) ?? error} Restart the board.`);
  }
}

if (Object.keys(before).length > 0) {
  const folder = new URL('results/', import.meta.url);
  const name = `board-${new Date().toLocaleString('sv').replace(/[: ]/g, '-')}`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(new URL(`${name}.json`, folder), `${JSON.stringify({ seconds, stopped, results, settings: before }, null, 2)}\n`);
  console.log(`\nSaved in bench/results/${name}.json`);
  const bytes = Buffer.concat(samples);
  if (serial !== '' && bytes.includes(serial)) check('the samples hold no serial number', false, 'they were not saved');
  else if (bytes.length > 0) {
    writeFileSync(new URL(`${name}-samples.bin`, folder), bytes);
    console.log(`Saved in bench/results/${name}-samples.bin. Neither file holds the serial number.`);
  }
}
const passed = results.filter((one) => one.passed).length;
if (stopped || passed < results.length) process.exitCode = 1;
console.log(stopped ? 'The test did not run to its end.' : `${passed} of ${results.length} checks passed.`);
