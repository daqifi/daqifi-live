// Runs many visits to a simulated board with random faults, and checks what must hold in each of them.
//   npm run faults              200 visits, about 2 minutes
//   npm run faults -- 1000 7    1,000 visits from seed 7
import { STOPPED } from '../src/session/recording.ts';
import { Session, UnsavedRecordingError } from '../src/session/session.ts';
import { type Refusal, RefusalError } from '../src/session/refusal.ts';
import type { BoardState } from '../src/sim/board.ts';
import { TransportError } from '../src/transport/transport.ts';
import { TestLink } from '../tests/link.ts';

const [visits = 200, firstSeed = 1] = process.argv.slice(2).map(Number);
const AT_ONCE = 40;
/** The longest that one step may take, with every reply lost. */
const LIMIT_MS = 90_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Mulberry32: the same seed gives the same visit, except for the timing. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** One visit. Returns what went wrong, and how it ended. */
async function visit(seed: number): Promise<{ faults: string[]; end: string; log: string[] }> {
  const roll = dice(seed);
  const pick = <T>(...options: T[]): T => options[Math.floor(roll() * options.length)];
  const state: BoardState = {
    echo: pick(-1, 0, 1), mask: pick(0, 1, 0xffff, 0b1010), digitalPort: roll() < 0.3, monitoring: roll() < 0.8, power: roll() < 0.1 ? 0 : 1,
    format: pick(0, 0, 2), stream: pick('usb', 'usb', 'wifi'), sdLogging: roll() < 0.1, firmware: pick('3.10.0', '3.10.0', '3.9.1', '3.7.3'),
  };
  state.countsDiscarded = state.firmware === '3.10.0';
  if (roll() < 0.6) delete state.stream;
  else Object.assign(state, { mask: state.mask || 1, power: 1, sdLogging: false }); // a board cannot stream without these
  let link = new TestLink(state);
  const { board } = link;
  const before = { ...board.settings, target: 0 };
  const faults: string[] = [];
  const log: string[] = [`seed ${seed} ${JSON.stringify(state)}`];
  const latencyMs = pick(0, 0, 1, 5, 30);
  const loss = pick(0, 0, 0.02, 0.1, 0.3);
  let quiet = false; // no more faults
  const spoil = (one: TestLink): TestLink => Object.assign(one, { latencyMs, lose: { test: () => !quiet && roll() < loss } });
  spoil(link);
  let cut = false;
  /** Runs one step, and checks that it ends in time and only with an error that the page can show. */
  const step = async (name: string, run: () => Promise<unknown>): Promise<boolean> => {
    let failure = '';
    const from = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('it did not end')), LIMIT_MS)));
    try {
      await Promise.race([run(), late]);
    } catch (error) {
      failure = String(error);
      if (!(error instanceof TransportError || error instanceof UnsavedRecordingError)) faults.push(`${name}: ${error instanceof Error ? error.stack : failure}`);
    } finally {
      clearTimeout(timer);
    }
    log.push(`${name} ${Math.round(performance.now() - from)} ms ${failure}`);
    return failure === '';
  };

  const limitBytes = pick(1, 64 * 2 ** 20);
  let session = new Session(link, { limitBytes });
  let refused: Refusal | undefined;
  const open = (): Promise<boolean> => step('open', () => session.open({ allowStopOf: refused }).catch((error: unknown) => {
    refused = error instanceof RefusalError && error.canStop ? error.reason : undefined;
    throw error;
  }));
  let connected = await open();
  if (!connected && refused) {
    // The person allows the stop. The page then connects again.
    if (!link.closed) faults.push('the port is still open after a refusal');
    link = spoil(new TestLink(board));
    session = new Session(link, { limitBytes });
    connected = await open();
  }
  if (!connected) {
    if (!link.closed) faults.push('the port is still open after a connection that failed');
    return { faults, end: 'no connection', log };
  }

  for (let i = 0; i < 4 && session.phase !== 'closed'; i++) {
    const analog = pick(1, 0b11, 0xf0f0, 0xffff, 0);
    await step(`choose ${analog}`, () => session.choose({ analog, digital: pick(0, 1, 0xffff) }));
    if (session.limits && roll() < 0.5) session.requestedHz = pick(1000, session.limits.paused, session.limits.monitored);
    const earlier = session.recording;
    const started = await step('start', () => session.start({ replaceUnsaved: true }));
    const { recording } = session;
    if (started && recording && recording !== earlier) {
      const names = recording.setup.analog.reduce((mask, { channel }) => mask | (1 << channel), 0);
      if (session.phase === 'recording' && names !== board.mask) faults.push(`the recording has the inputs ${names}, and the board sends ${board.mask}`);
      await sleep(roll() * 400);
      const clean = roll() < 0.4;
      if (!clean && roll() < 0.4) link.bytesToLose = Math.floor(roll() * 500);
      if (!clean && roll() < 0.2) link.stuck = true;
      if (roll() < 0.1) {
        cut = true;
        link.cut('The board was unplugged or restarted.');
      }
      await sleep(roll() * 200);
      await step('stop', () => session.stop());
      if (!['closed', 'idle'].includes(session.phase)) faults.push(`after the stop the phase is ${session.phase}`);
      if (!recording.ended) faults.push('the recording did not end');
      const { samples, missing, damaged, lostAtEnds, discardedAtStop, boardDropped } = recording;
      const counts = JSON.stringify({ samples, missing, damaged, lostAtEnds, discardedAtStop, boardDropped, taken: board.takenSamples });
      if (recording.nothingLost && !cut && recording.endReason === STOPPED && samples !== board.takenSamples) faults.push(`"nothing lost" is wrong: ${counts}`);
      if (clean && loss === 0 && !cut && !recording.nothingLost && state.countsDiscarded) faults.push(`nothing was lost, and the page does not say so: ${counts}`);
    }
    if (session.recording && session.recording === earlier && started) faults.push('a start without a new recording');
  }

  link.stuck = false;
  link.bytesToLose = 0;
  quiet = roll() < 0.7;
  const streams = board.streaming;
  let release: Awaited<ReturnType<Session['release']>> | undefined;
  await step('release', async () => (release = await session.release()));
  if (!link.closed) faults.push('the port is still open after the release');
  if (!cut && release && release.notRestored.length === 0) {
    const after = board.settings;
    for (const [name, value] of Object.entries(before)) if (after[name] !== value) faults.push(`${name} is ${after[name]} and was ${value}, and the page did not say so`);
    if (board.streaming) faults.push(`the board still streams, and the page did not say so (${streams})`);
  }
  if (!cut && release && quiet && release.notRestored.length > 0) faults.push(`not restored although nothing was lost any more: ${release.notRestored.join()}`);
  return { faults, end: cut ? 'unplugged' : 'released', log };
}

const ends = new Map<string, number>();
let bad = 0;
let next = firstSeed;
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (next < firstSeed + visits) {
    const { faults, end, log } = await visit(next++);
    ends.set(end, (ends.get(end) ?? 0) + 1);
    if (faults.length === 0) continue;
    bad++;
    console.log(`FAIL  ${faults.join('\n      ')}\n      ${log.join('\n      ')}`);
  }
}));
console.log(`${visits - bad} of ${visits} visits were right. ${[...ends].map(([end, count]) => `${end}: ${count}`).join(', ')}`);
process.exit(bad === 0 ? 0 : 1);
