import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { RefusalError } from '../src/session/refusal.ts';
import { Session } from '../src/session/session.ts';
import { encodeSample, SimulatedBoard } from '../src/sim/board.ts';
import { UNPLUGGED, WebSerialTransport } from '../src/transport/web-serial.ts';
import { Writer } from '../src/protocol/wire.ts';
import { ScriptedPort, type Step } from './scripted-port.ts';

/**
 * These tests play the board's side of the conversation from a script. The lines in `recorded` came from a real
 * board. The others follow the source of firmware 3.10.0, because no board has been asked them yet.
 */
const read = (name: string): Buffer => readFileSync(new URL(`fixtures/${name}`, import.meta.url));
const recorded: Step[] = JSON.parse(read('replies-3.10.0.json').toString()).replies
  .map(({ send, reply }: { send: string; reply: string }) => ({ page: send, board: reply }));
const capabilities372 = read('capabilities-3.7.2.json').toString().trim();

const asRecorded = (page: string): Step => recorded.find((step) => step.page === page)!;
const echoed = (page: string, reply: string): Step => ({ page, board: `${page}\r\n${reply}\r\nDAQIFI> ` });
const plain = (page: string, reply: string): Step => ({ page, board: `${reply}\r\n` });
const taken = (page: string): Step[] => [{ page, board: '' }, plain('SYSTem:ERRor?', '0,"No error"')];
const change = (setting: string, value: number): Step[] => [...taken(`${setting} ${value}`), plain(`${setting}?`, `${value}`)];
const withRate = (hz: number): string => capabilities372.replace('"current_max_rate_hz":0', `"current_max_rate_hz":${hz}`);

const STATUS: Step = { page: 'SYSTem:SYSInfoPB?', board: read('status.bin') };
const QUESTION = 'SYSTem:StreamData?;:SYSTem:STReam:INTerface?;:SYSTem:STORage:SD:ENAble?;:SYSTem:ECHO?';
const LOOK: Step[] = [
  echoed(QUESTION, '0;0;0;1'), STATUS, echoed('CONFigure:CAPabilities:JSON?', capabilities372), asRecorded('ENAble:VOLTage:DC?'),
  echoed('DIO:PORt:ENAble?', '0'),
  ...['CONFigure:ADC:OBDiag?', 'SYSTem:STReam:FORmat?', 'SYSTem:STReam:INTerface?', 'SYSTem:POWer:STATe?', 'SYSTem:ECHO?',
    'SYSTem:STORage:SD:ENAble?', 'SYSTem:ERRor?'].map(asRecorded),
];
const CONNECT: Step[] = [
  ...LOOK,
  { page: 'SYSTem:ECHO -1', board: 'SYSTem:ECHO -1\r\n' }, plain('SYSTem:ERRor?', '0,"No error"'),
  ...change('SYSTem:STORage:SD:ENAble', 0), ...change('SYSTem:STReam:FORmat', 0), ...change('SYSTem:STReam:INTerface', 0),
  ...Array.from({ length: 16 }, (_, line) => [plain(`DIO:PORt:DIRection? ${line}`, '0'), plain('SYSTem:ERRor?', '0,"No error"')]).flat(),
];
const CHOOSE: Step[] = [
  ...change('ENAble:VOLTage:DC', 1), ...change('DIO:PORt:ENAble', 0),
  ...change('CONFigure:ADC:OBDiag', 0), plain('CONFigure:CAPabilities:JSON?', withRate(12_941)),
  ...change('CONFigure:ADC:OBDiag', 1), plain('CONFigure:CAPabilities:JSON?', withRate(8_000)),
];
const BEGIN: Step[] = [
  plain(QUESTION, '0;0;0;-1'), plain('SYSTem:ECHO?', '-1'), plain('SYSTem:STReam:INTerface?', '0'), plain('SYSTem:STReam:FORmat?', '0'),
  plain('CONFigure:ADC:OBDiag?', '1'), plain('ENAble:VOLTage:DC?', '1'), plain('DIO:PORt:ENAble?', '0'),
  plain(`${QUESTION};:SYSTem:STReam:FORmat?;:CONFigure:ADC:OBDiag?;:ENAble:VOLTage:DC?;:DIO:PORt:ENAble?`, '0;0;0;-1;0;1;1;0'),
];
const RELEASE: Step[] = [
  plain('ENAble:VOLTage:DC?', '1'), ...change('ENAble:VOLTage:DC', 0), plain('DIO:PORt:ENAble?', '0'), plain('CONFigure:ADC:OBDiag?', '1'),
  plain('SYSTem:STReam:FORmat?', '0'), plain('SYSTem:STReam:INTerface?', '0'), plain('SYSTem:ECHO?', '-1'),
  { page: 'SYSTem:ECHO 1', board: 'DAQIFI> ' }, asRecorded('SYSTem:ERRor?'), asRecorded('SYSTem:ECHO?'),
];

/** Samples of one input, 1,000 a second. The counter of the board wraps after the first ten. */
const PERIOD = 42_000;
const FROM = 2 ** 32 - 10 * PERIOD + 7;
const code = (n: number): number => (n * 37) % 4096;
function samples(from: number, count: number): Uint8Array {
  const frames = Array.from({ length: count }, (_, i) =>
    encodeSample(new Writer().reset(), (FROM + (from + i) * PERIOD) % 2 ** 32, [code(from + i)], 0, 1, 1));
  return Uint8Array.from(frames.flatMap((frame) => [...frame]));
}
const START = 'SYSTem:StartStreamData 1000';
const STATS = 'TotalSamplesStreamed=100\r\nStopDiscardedSamples=0\r\nStopDiscardedDioSamples=0\r\nQueueDroppedSamples=0\r\nDioDroppedSamples=0';
const stop = (stats: string): Step[] =>
  [plain(QUESTION, '1;0;0;-1'), { page: 'SYSTem:StopStreamData', board: '' }, plain('SYSTem:StreamData?', '0'), plain('SYSTem:STReam:STATS?', stats)];

const sessionOn = (port: ScriptedPort): Session => new Session(new WebSerialTransport(port), { limitBytes: 2 ** 20 });
async function chosen(port: ScriptedPort): Promise<Session> {
  const session = sessionOn(port);
  await session.open();
  await session.choose({ analog: 1, digital: 0 });
  session.requestedHz = 1000;
  return session;
}

test('the simulated board answers with the bytes that a real board sent', () => {
  const board = new SimulatedBoard({ mask: 0 });
  for (const { page, board: reply } of recorded) {
    board.receive(new TextEncoder().encode(`${page}\r\n`));
    const answer = new TextDecoder().decode(board.read(4096));
    assert.equal(answer.replace('Nq1,0,', `Nq1,${'0'.repeat(16)},`), reply);
  }
});

test('the highest rate is found in the capability report of a real board', () => {
  assert.equal(JSON.parse(capabilities372).streaming.current_max_rate_hz, 0);
  assert.equal(JSON.parse(withRate(4921)).streaming.current_max_rate_hz, 4921);
});

test('INV-008, INV-009, INV-010, INV-024, INV-043: a whole visit is these lines and no others', async () => {
  for (const pieceBytes of [1, 64, 65_536]) {
    const port = new ScriptedPort([
      ...CONNECT, ...CHOOSE, ...BEGIN, { page: START, board: samples(0, 100) }, ...stop(STATS), ...RELEASE,
    ], pieceBytes);
    const session = await chosen(port);
    await session.start();
    await session.stop();
    const { store, samples: count, nothingLost, measuredHz } = session.recording!;
    assert.deepEqual([count, nothingLost, measuredHz], [100, true, 1000]);
    const [run] = store.runs();
    for (let n = 0; n < 100; n++) assert.deepEqual([run.code(0, n), Math.round(run.time(n) * 1e6)], [code(n), n * 1000]);
    assert.deepEqual(await session.release(), { notRestored: [], sdLoggingTurnedOff: false });
    assert.deepEqual([port.unexpected, port.left, port.readable], [null, 0, null]);
  }
});

test('INV-023, INV-025, INV-035: damaged and missing messages are counted, and the rest is right', async () => {
  const damaged = samples(20, 1).slice(0, 4);
  const stream = Uint8Array.from([...samples(0, 20), ...damaged, ...samples(21, 29), ...samples(60, 40)]);
  const port = new ScriptedPort([
    ...CONNECT, ...CHOOSE, ...BEGIN, { page: START, board: stream }, ...stop(STATS.replace('QueueDroppedSamples=0', 'QueueDroppedSamples=10')),
  ]);
  const session = await chosen(port);
  await session.start();
  await session.stop();
  const { store, samples: count, missing, damaged: parts, boardDropped, boardAgrees, nothingLost } = session.recording!;
  assert.deepEqual([count, missing, parts, boardDropped, boardAgrees, nothingLost], [89, 11, 1, 10, false, false]);
  const [run] = store.runs();
  for (let i = 0; i < count; i++) assert.equal(run.code(0, i), code(Math.round(run.time(i) * 1000)));
});

test('INV-045, INV-046, INV-047: a cable that comes loose at any step ends the visit once, and the page sends nothing more', async () => {
  const visit = [...CONNECT, ...CHOOSE];
  for (const at of [0, 1, 2, 3, 12, 14, 17, 25, visit.length - 4]) {
    const port = new ScriptedPort(visit);
    port.afterStep = () => {
      if (port.left === visit.length - at - 1) port.unplug();
    };
    await assert.rejects(chosen(port), /unplugged or restarted|connection to the board was lost/, `step ${at}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual([port.unexpected, port.left], [null, visit.length - at - 1], `step ${at}`);
  }
});

test('INV-045: a cable that comes loose during a recording leaves every whole sample', async () => {
  const port = new ScriptedPort([...CONNECT, ...CHOOSE, ...BEGIN, { page: START, board: Uint8Array.from([...samples(0, 50), 9, 8]) }]);
  const session = await chosen(port);
  port.afterStep = () => { if (port.left === 0) port.unplug(); }; // the bytes are in the browser, and not in the page
  await session.start().catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { samples: count, damaged, endReason, boardDropped } = session.recording!;
  assert.deepEqual([count, damaged, endReason, boardDropped, session.phase], [50, 1, UNPLUGGED, null, 'closed']);
});

test('INV-007, INV-009, INV-011: a board that is not ours to use gets only questions', async () => {
  const other = Buffer.from(read('status.bin'));
  other.write('Nq3', other.indexOf('Nq1'));
  for (const [reason, steps] of [
    ['recording to SD card', [echoed(QUESTION, '1;2;1;1')]],
    ['recording to SD card', [echoed(QUESTION, '1;3;1;1')]],
    ['streaming over WiFi', [echoed(QUESTION, '1;1;0;1')]],
    ['another model', [LOOK[0], { ...STATUS, board: other }]],
  ] as const) {
    const port = new ScriptedPort([...steps]);
    await assert.rejects(sessionOn(port).open(), (error) => error instanceof RefusalError && error.reason === reason);
    assert.deepEqual([port.unexpected, port.left, port.readable], [null, 0, null], reason);
  }
});
