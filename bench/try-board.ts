// Tries the code of this page on a real Nyquist 1, without a browser. See docs/try-a-board.md.
//   npm run try-board -- /dev/cu.usbmodem1101 [--seconds 10] [--allow-sd-off]
// It stops before it changes anything if the board is busy. It never writes to the SD card or deletes from it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { findStreamAnswer, Scpi, STREAM_QUESTION } from '../src/protocol/scpi.ts';
import type { Choice } from '../src/session/inputs.ts';
import type { Recording } from '../src/session/recording.ts';
import { Session } from '../src/session/session.ts';
import { SETTINGS, settingNames } from '../src/session/settings.ts';
import { lossText } from '../src/ui/text.ts';
import { TtyTransport } from './tty.ts';

const { values: options, positionals: [path] } = parseArgs({
  allowPositionals: true,
  options: { seconds: { type: 'string', default: '10' }, 'allow-sd-off': { type: 'boolean', default: false } },
});
if (!path) {
  console.error('Give the serial port of the board. To find it on a Mac: ls /dev/cu.usbmodem*');
  process.exit(2);
}
const seconds = Number(options.seconds);
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const results: { check: string; passed: boolean; detail: string }[] = [];
function check(name: string, passed: boolean, detail = ''): void {
  results.push({ check: name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
}
class StopHere extends Error {}

/** Sends lines to the board and returns what came back, without the page's session. */
async function consoleWith(lines: string[]): Promise<Record<string, string>> {
  const link = new TtyTransport(path);
  let text = '';
  let heard = 0;
  await link.open({ onData: (chunk) => { text += new TextDecoder('latin1').decode(chunk); heard = performance.now(); }, onClosed: () => {} });
  const answers: Record<string, string> = {};
  for (const line of lines) {
    text = '';
    heard = performance.now();
    await link.write(new TextEncoder().encode(`${line}\r\n`));
    const limit = performance.now() + 2000;
    while (performance.now() < limit && (text === '' || performance.now() - heard < 150)) await sleep(20);
    answers[line] = text;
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

async function record(session: Session, choice: Choice, hz: 'highest' | number): Promise<Recording> {
  await session.choose(choice);
  session.requestedHz = hz === 'highest' ? session.limits!.paused : hz;
  await session.start({ replaceUnsaved: true });
  await sleep(seconds * 1000);
  await session.stop();
  return session.recording!;
}
const outcome = (recording: Recording): string =>
  `${recording.samples} samples, ${recording.measuredHz?.toFixed(1) ?? 'not measured'} Hz of ${recording.setup.requestedHz} Hz, lost: ${lossText(recording)}`;
const good = (recording: Recording): boolean => recording.nothingLost && recording.samples > 0.9 * seconds * recording.setup.requestedHz;

let samples: Uint8Array[] = [];
let before: Record<string, string> = {};
try {
  const first = await consoleWith([STREAM_QUESTION]);
  const state = findStreamAnswer(first[STREAM_QUESTION]);
  check('the board answers four questions on one line', state !== null, state?.streaming ? '' : JSON.stringify(answerOnly(STREAM_QUESTION, first[STREAM_QUESTION]).slice(0, 80)));
  if (state === null) throw new StopHere('The page cannot tell if this board is busy, so nothing was changed.');
  if (state.streaming) throw new StopHere('The board is streaming. Stop that in the program that started it, then try again. Nothing was changed.');
  if (state.sdLogging && !options['allow-sd-off']) {
    throw new StopHere('SD logging is on. The page turns it off and leaves it off. Add --allow-sd-off to allow that. Nothing was changed.');
  }
  const found = await readSettings();
  const unknown = Object.keys(found).filter((query) => !/^-?\d+$/.test(found[query]));
  check('the board gives all its settings', unknown.length === 0, unknown.join(', '));
  if (unknown.length > 0) throw new StopHere('Without them they cannot be put back, so nothing was changed.');
  before = { ...found, [SETTINGS.target.query]: '0' }; // the page leaves it on USB

  const { session, link } = await connect();
  const { partNumber, firmware, calM } = session.board;
  check('the page connects', true, `${partNumber}, firmware ${firmware}, ${calM.length} calibrations`);
  const offered = (kind: 'analog' | 'digital'): number => session.available[kind].filter((reason) => reason === null).length;
  check('all inputs are offered', offered('analog') === 16 && offered('digital') === 16, `${offered('analog')} analog, ${offered('digital')} digital`);

  link.onBytes = (chunk) => samples.push(Uint8Array.from(chunk));
  const four = await record(session, { analog: 0xf, digital: 1 }, 1000);
  link.onBytes = null;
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
  if (error instanceof StopHere) console.log(`STOP  ${error.message}`);
  else check('no error', false, String(error));
  process.exitCode = 1;
  await open.session?.release();
}

if (Object.keys(before).length > 0) {
  // The second connection found the settings of the first one, so they are put back here.
  await sleep(300);
  const now = await readSettings();
  await consoleWith(settingNames.filter((name) => now[SETTINGS[name].query] !== before[SETTINGS[name].query])
    .map((name) => SETTINGS[name].set(Number(before[SETTINGS[name].query]))));
  const after = await readSettings();
  const different = settingQueries.filter((query) => after[query] !== before[query]);
  check('the board has the settings from before', different.length === 0, different.map((query) => `${query} ${before[query]} -> ${after[query]}`).join(', '));

  const folder = new URL('results/', import.meta.url);
  const name = `board-${new Date().toLocaleString('sv').replace(/[: ]/g, '-')}`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(new URL(`${name}.json`, folder), `${JSON.stringify({ seconds, results, settings: before }, null, 2)}\n`);
  writeFileSync(new URL(`${name}-samples.bin`, folder), Buffer.concat(samples));
  samples = [];
  console.log(`\nSaved in bench/results/${name}.json and ${name}-samples.bin. They hold no serial number.`);
}
if (results.some(({ passed }) => !passed)) process.exitCode = 1;
console.log(`${results.filter(({ passed }) => passed).length} of ${results.length} checks passed.`);
