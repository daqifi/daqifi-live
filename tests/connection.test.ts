import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Refusal, RefusalError } from '../src/session/refusal.ts';
import { Session, type SessionOptions } from '../src/session/session.ts';
import { type BoardState, SimulatedBoard } from '../src/sim/board.ts';
import { TransportError } from '../src/transport/transport.ts';
import { endText, lossText, notes } from '../src/ui/text.ts';
import { TestLink } from './link.ts';

function prepare(state: BoardState = {}, options: Partial<SessionOptions> = {}) {
  const link = new TestLink(state);
  const session = new Session(link, { limitBytes: 64 * 1024 * 1024, ...options });
  return { link, session, board: link.board };
}
async function connect(state: BoardState = {}, options: Partial<SessionOptions> = {}) {
  const prepared = prepare(state, options);
  await prepared.session.open();
  return prepared;
}
async function refused(session: Session, reason: Refusal, allow?: Refusal): Promise<RefusalError> {
  let refusal: unknown;
  await session.open({ allowStopOf: allow }).catch((error: unknown) => (refusal = error));
  assert.ok(refusal instanceof RefusalError, String(refusal));
  assert.equal(refusal.reason, reason);
  return refusal;
}
const onlyQueries = (link: TestLink): boolean => link.sent.every((line) => line.split(';').every((unit) => unit.split(' ')[0].endsWith('?')));
const stops = (link: TestLink): number => link.sent.filter((command) => command === 'SYSTem:StopStreamData').length;

test('connecting, releasing and losing a board', { concurrency: true }, async (t) => {
  const it = (name: string, run: () => Promise<void>): void => void t.test(name, run);

  // --- connect ---
  it('an idle Nyquist 1 connects, and reports its model, firmware and calibration', async () => {
    const { session } = await connect();
    const { partNumber, firmware, calM, calB } = session.board;
    assert.deepEqual([partNumber, firmware, calM.length, calB.length], ['Nq1', '3.10.0', 16, 16]);
    assert.equal(session.phase, 'idle');
    await session.release();
  });

  it('INV-009: a recording to the SD card and a stream over WiFi are left alone, INV-011: and the port is released', async () => {
    for (const [stream, sdLogging, reason] of [
      ['sd', true, 'recording to SD card'], ['usb and sd', true, 'recording to SD card'], ['usb', true, 'recording to SD card'],
      ['wifi', false, 'streaming over WiFi'], ['wifi', true, 'streaming over WiFi'],
    ] as const) {
      const { session, link, board } = prepare({ stream, sdLogging, mask: 0xffff });
      const refusal = await refused(session, reason);
      assert.deepEqual([refusal.canStop, board.streaming, board.sdLogging, onlyQueries(link), link.closed], [true, true, sdLogging, true, true], stream);
    }
  });

  it('INV-009: with permission the page stops that stream and connects', async () => {
    for (const [stream, sdLogging, reason] of [
      ['sd', true, 'recording to SD card'], ['usb', true, 'recording to SD card'], ['wifi', false, 'streaming over WiFi'],
    ] as const) {
      const { session, link, board } = prepare({ stream, sdLogging });
      await session.open({ allowStopOf: reason });
      assert.deepEqual([board.streaming, board.sdLogging, stops(link), session.phase], [false, false, 1, 'idle'], stream);
      await session.release();
    }
  });

  it('INV-009: a permission is for the stream that the person was told about', async () => {
    const { session, board, link } = prepare({ stream: 'sd', sdLogging: true });
    await refused(session, 'recording to SD card', 'streaming over WiFi');
    assert.deepEqual([board.streaming, stops(link)], [true, 0]);
  });

  it('a stream to USB only, from an earlier page, is stopped without a question', async () => {
    for (const echo of [-1, 1]) {
      const { session, board } = await connect({ stream: 'usb', mask: 0xffff, digitalPort: true, echo });
      assert.deepEqual([board.streaming, session.phase], [false, 'idle']);
      await session.choose({ analog: 1, digital: 0 });
      await session.start();
      await sleep(100);
      await session.release();
      assert.equal(session.recording!.nothingLost, true);
    }
  });

  it('INV-009: samples from a stream with an unknown target are no reason to stop it', async () => {
    const { session, link, board } = prepare({ stream: 'usb' });
    link.lose = /INTerface\?/;
    const from = performance.now();
    const refusal = await refused(session, 'stream in progress');
    assert.ok(performance.now() - from >= 2900);
    assert.deepEqual([refusal.canStop, board.streaming, stops(link), link.closed], [true, true, 0, true]);
  });

  it('INV-009: with permission a stream with an unknown target is stopped too', async () => {
    const { session, link, board } = prepare({ stream: 'usb' });
    link.lose = { test: (command) => command.includes('INTerface?') && stops(link) === 0 };
    await session.open({ allowStopOf: 'stream in progress' });
    assert.deepEqual([board.streaming, session.phase], [false, 'idle']);
    await session.release();
  });

  it('a board that stays silent for three seconds gives no answer', async () => {
    const { session, link } = prepare();
    link.lose = /./;
    const refusal = await refused(session, 'no answer');
    assert.deepEqual([refusal.canStop, link.closed], [false, true]);
  });

  it('a board that takes no command gives no answer', async () => {
    const { session, link } = prepare();
    link.stuck = true;
    await refused(session, 'no answer');
    assert.equal(link.closed, true);
  });

  it('INV-052: the reply decides, and not the version number', async () => {
    const { session } = await connect({ firmware: '3.4.4' });
    assert.equal(session.phase, 'idle');
    await session.release();
    await refused(prepare({ reportsRates: false }).session, 'firmware too old');
  });

  it('INV-052: one lost reply does not make the firmware too old', async () => {
    const { session, link } = prepare();
    let lost = 0;
    link.lose = { test: (command) => command.includes('CAPabilities') && lost++ === 0 };
    await session.open();
    assert.deepEqual([session.phase, lost], ['idle', 2]);
    await session.release();
  });

  it('half a command from another program neither runs nor spoils the first question', async () => {
    const { session, board } = prepare({ monitoring: true });
    board.receive(new TextEncoder().encode('CONFigure:ADC:OBDiag 0'));
    await session.open();
    assert.deepEqual([session.phase, board.monitoring], ['idle', true]);
    await session.release();
  });

  it('INV-007: another model is refused by name, and nothing on it changes', async () => {
    const { session, link, board } = prepare({ model: 'Nq3', echo: 1, power: 0 });
    const before = board.settings;
    const refusal = await refused(session, 'another model');
    assert.equal(refusal.found, 'Nyquist 3');
    assert.deepEqual([board.settings, onlyQueries(link), link.closed], [before, true, true]);
  });

  it('INV-052: firmware that reports no highest rate is refused with its version, and nothing on it changes', async () => {
    const { session, link, board } = prepare({ firmware: '3.4.4', reportsRates: false });
    const before = board.settings;
    const refusal = await refused(session, 'firmware too old');
    assert.equal(refusal.found, '3.4.4');
    assert.deepEqual([board.settings, onlyQueries(link), link.closed], [before, true, true]);
  });

  it('INV-008: without a confirmation that SD logging is off there is no connection and no stream', async () => {
    const { session, link, board } = prepare({ sdLogging: true, format: 1, echo: 1 });
    board.cardBusy = true;
    const before = board.settings;
    await refused(session, 'SD logging still on');
    assert.deepEqual([board.settings, link.closed], [before, true]);
    assert.equal(link.sent.some((command) => command.includes('StartStreamData')), false);
    const card = new Set(link.sent.flatMap((line) => line.split(/;:?/)).filter((command) => command.includes('STORage')));
    assert.deepEqual([...card].sort(), ['SYSTem:STORage:SD:ENAble 0', 'SYSTem:STORage:SD:ENAble?']);
  });

  it('INV-044, INV-054: a connection that fails half way tells what is different on the board', async () => {
    const { session, link, board } = prepare({ sdLogging: true, echo: 1, format: 1 });
    link.lose = { test: (command) => command === 'SYSTem:ECHO 1' || command === 'SYSTem:STReam:FORmat 0' };
    const error: unknown = await session.open().catch((reason: unknown) => reason);
    assert.ok(error instanceof TransportError);
    assert.deepEqual(error.release, { notRestored: ['the command echo'], sdLoggingTurnedOff: true });
    assert.deepEqual([board.sdLogging, board.echo, board.format, link.closed], [false, -1, 1, true]);
  });

  it('INV-008: a card that is still closing its file gets time for that', async () => {
    const { session, board } = prepare({ stream: 'sd', sdLogging: true });
    board.cardBusy = true;
    setTimeout(() => (board.cardBusy = false), 3000);
    await session.open({ allowStopOf: 'recording to SD card' });
    assert.deepEqual([board.sdLogging, session.phase], [false, 'idle']);
    await session.release();
  });

  it('a stop that keeps the board busy for some seconds does not end the connection', async () => {
    const { session, link } = prepare({ stream: 'sd', sdLogging: true });
    link.slowReport = { commands: /StopStreamData/, ms: 4000 };
    await session.open({ allowStopOf: 'recording to SD card' });
    assert.equal(session.phase, 'idle');
    await session.release();
  });

  it('a board in standby is switched on first, and one that stays off is no connected board', async () => {
    const slow = prepare({ power: 0, powerUpMs: 4000 });
    await slow.session.open();
    assert.equal(slow.board.power, 1);
    await slow.session.release();
    assert.equal(slow.board.power, 0);
    const off = prepare({ power: 0, powerUpMs: Infinity });
    await assert.rejects(off.session.open(), /did not switch on/);
    assert.equal(off.link.closed, true);
  });

  it('INV-054: a card that stays busy was not turned off, and a card that gives no answer can be', async () => {
    const busy = prepare({ sdLogging: true });
    busy.board.cardBusy = true;
    assert.deepEqual((await refused(busy.session, 'SD logging still on')).release, { notRestored: [], sdLoggingTurnedOff: false });
    const silent = prepare({ sdLogging: true });
    silent.link.lose = { test: (command) => command.endsWith('SD:ENAble?') && silent.link.sent.includes('SYSTem:STORage:SD:ENAble 0') };
    const error = (await silent.session.open().catch((reason: unknown) => reason)) as TransportError;
    assert.deepEqual(error.release, { notRestored: ['SD card recording'], sdLoggingTurnedOff: false });
  });

  it('a board that goes away while the page connects is a lost connection', async () => {
    const { session, link } = prepare();
    link.latencyMs = 20;
    setTimeout(() => link.cut('The board was unplugged or restarted.'), 100);
    await assert.rejects(session.open(), /^TransportError: The board was unplugged or restarted\.$/);
  });

  // --- release ---
  it('INV-010, INV-043: the board has all its earlier settings after the release', async () => {
    for (const state of [
      {}, { echo: 0, format: 2, mask: 0b1010, digitalPort: true, monitoring: false }, { power: 0, mask: 0 }, { stream: 'wifi', echo: -1 },
    ] satisfies BoardState[]) {
      const { session, board } = prepare(state);
      const before = { ...board.settings, target: 0 }; // INV-067
      await session.open({ allowStopOf: 'streaming over WiFi' });
      await session.choose({ analog: 0xffff, digital: 0 });
      session.requestedHz = 4921;
      await session.start();
      await sleep(50);
      const { notRestored, sdLoggingTurnedOff } = await session.release();
      assert.deepEqual([board.settings, board.streaming, notRestored, sdLoggingTurnedOff], [before, false, [], false]);
      assert.equal(session.recording!.nothingLost, true);
    }
  });

  it('INV-067: the stream target stays on USB, also if it was WiFi', async () => {
    const { session, board } = prepare({ stream: 'wifi' });
    await session.open({ allowStopOf: 'streaming over WiFi' });
    const { notRestored } = await session.release();
    assert.deepEqual([board.settings.target, notRestored], [0, []]);
  });

  it('INV-054: SD logging stays off, and the page says that it was on', async () => {
    const { session, board } = await connect({ sdLogging: true });
    assert.deepEqual([await session.release(), board.sdLogging], [{ notRestored: [], sdLoggingTurnedOff: true }, false]);
  });

  it('INV-054: the page still says it after a lost connection, and after a new one to the same board', async () => {
    const { session, link, board } = await connect({ sdLogging: true });
    link.cut('The board was unplugged or restarted.');
    assert.deepEqual(await session.release(), { notRestored: [], sdLoggingTurnedOff: true });
    const again = new Session(new TestLink(board), { limitBytes: 1e6 });
    await again.open();
    again.continue(session);
    assert.deepEqual(await again.release(), { notRestored: [], sdLoggingTurnedOff: true });
  });

  it('INV-043: a choice that comes during the release changes nothing', async () => {
    const { session, link, board } = await connect({ mask: 0b1 });
    link.latencyMs = 5;
    await session.choose({ analog: 0b11, digital: 1 });
    const released = session.release();
    await sleep(20);
    assert.equal(session.phase, 'releasing');
    await assert.rejects(session.choose({ analog: 0xffff, digital: 1 }), /change the inputs/);
    assert.deepEqual([(await released).notRestored, board.mask, board.digitalPort, board.echo], [[], 0b1, false, 1]);
  });

  it('INV-044: a setting that does not come back is named, and the port is released', async () => {
    const { session, link, board } = await connect({ mask: 0b11 });
    await session.choose({ analog: 1, digital: 1 });
    link.lose = /^ENAble:VOLTage:DC \d/;
    assert.deepEqual((await session.release()).notRestored, ['the inputs']);
    assert.deepEqual([link.closed, board.digitalPort, board.echo], [true, false, 1]);
  });

  it('INV-044: a board that does not answer, or takes nothing more, does not keep the port', async () => {
    for (const fault of ['silent', 'stuck'] as const) {
      const { session, link } = await connect();
      await session.choose({ analog: 1, digital: 1 });
      if (fault === 'silent') link.lose = /./;
      else link.stuck = true;
      const from = performance.now();
      const { notRestored } = await session.release();
      for (const name of ['the inputs', 'the digital port', 'the command echo']) assert.ok(notRestored.includes(name), name);
      assert.ok(link.closed);
      assert.ok(performance.now() - from < 8000);
    }
  });

  it('INV-044: a stream that does not stop is named too', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    link.lose = /StopStreamData/;
    assert.ok((await session.release()).notRestored.includes('the stream, which can still run'));
    assert.ok(link.closed);
  });

  // --- lost connection ---
  it('INV-045, INV-046, INV-057: a cable that comes loose in the middle of a sample costs only that sample', async () => {
    const closed: (string | null)[] = [];
    const { session, link, board } = await connect({}, { onClosed: (reason) => closed.push(reason) });
    await session.choose({ analog: 0xffff, digital: 0 });
    session.requestedHz = 1000;
    await session.start();
    while (session.recording!.samples < 100) await sleep(10);
    const read = board.read.bind(board);
    let whole = 0;
    board.read = (max) => {
      board.read = read;
      link.hold = true;
      whole = session.recording!.samples;
      return read(max).subarray(0, 10);
    };
    while (whole === 0) await sleep(5);
    link.cut('The board was unplugged or restarted.');
    const recording = session.recording!;
    assert.deepEqual([recording.samples, recording.damaged, recording.endReason], [whole, 1, 'The board was unplugged or restarted.']);
    assert.deepEqual(closed, ['The board was unplugged or restarted.']);
    assert.equal(lossText(recording), '0 missing · 1 damaged · no count from the board');
    assert.equal(recording.irreplaceable, true);
  });

  it('INV-047: after a lost connection the page sends nothing, and a release changes nothing', async () => {
    const { session, link } = await connect();
    link.cut('The board was unplugged or restarted.');
    const sent = link.sent.length;
    await sleep(300);
    assert.deepEqual(await session.release(), { notRestored: [], sdLoggingTurnedOff: false });
    assert.deepEqual([link.sent.length, session.phase, session.lostReason], [sent, 'closed', 'The board was unplugged or restarted.']);
  });

  // --- a board that falls silent, or keeps its settings ---
  it('INV-032, INV-037: when the samples stop, the page says so and does not say that nothing was lost', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(300);
    link.hold = true;
    link.lose = /./;
    await sleep(3200);
    assert.equal(session.phase, 'recording'); // the board can come back
    assert.match(notes(session)[0], /^No samples since 0:0\d\. Check the board and its cable\.$/);
    assert.match(lossText(session.recording!), /no samples arrive now/);
    link.hold = false;
    link.lose = null;
    await sleep(700);
    assert.doesNotMatch(notes(session).join(), /No samples/);
    await session.stop();
    await session.release();
  });

  it('INV-051: a stream that something else has stopped ends the recording, with the reason', async () => {
    const { session, board } = await connect();
    await session.choose({ analog: 1, digital: 1 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(300);
    board.receive(new TextEncoder().encode('SYSTem:StopStreamData\r\n'));
    await sleep(4000);
    assert.equal(session.phase, 'idle');
    assert.match(endText(session.recording!), /^The board stopped sending samples\. Another program can have stopped it\. The recording ended/);
    assert.equal(lossText(session.recording!), 'None');
    await session.start({ replaceUnsaved: true });
    await session.release();
  });

  it('a board that sends one sample per second is not silent', async () => {
    const { session } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 1;
    await session.start();
    await sleep(4000);
    assert.deepEqual([session.recording!.silent, session.phase], [false, 'recording']);
    await session.release();
  });

  it('INV-043: a board that kept the changes of the page gets its settings back at the second visit', async () => {
    const { session, link, board } = await connect({ mask: 0b11, monitoring: true });
    const before = { ...board.settings, echo: 1 };
    await session.choose({ analog: 0xffff, digital: 0 });
    session.requestedHz = session.limits!.paused;
    await session.start();
    link.cut('The board was unplugged or restarted.');
    assert.equal(board.monitoring, false);
    board.receive(new TextEncoder().encode('SYSTem:StopStreamData\r\n'));
    const again = new Session(new TestLink(board), { limitBytes: 1e6 });
    await again.open();
    again.continue(session);
    assert.equal(again.analogFound, 0b11);
    assert.deepEqual(await again.release(), { notRestored: [], sdLoggingTurnedOff: false });
    assert.deepEqual(board.settings, before);
  });

  it('INV-043: a board that started again keeps its new settings at the second visit', async () => {
    const { session, link } = await connect({ mask: 0b11 });
    await session.choose({ analog: 0xffff, digital: 0 });
    link.cut('The board was unplugged or restarted.');
    const restarted = new SimulatedBoard({ mask: 0b100 });
    const again = new Session(new TestLink(restarted), { limitBytes: 1e6 });
    await again.open();
    again.continue(session);
    assert.equal(again.analogFound, 0b100);
    await again.release();
    assert.equal(restarted.mask, 0b100);
  });

  it('INV-043: a board without a serial number is not taken for the one before', async () => {
    const first = await connect({ mask: 0b1 });
    first.session.board.serial = '';
    await first.session.choose({ analog: 0b1000, digital: 0 });
    first.link.cut('The board was unplugged or restarted.');
    const second = await connect({ mask: 0b100001 });
    second.session.board.serial = '';
    assert.equal(second.session.continue(first.session), false);
    await second.session.choose({ analog: 0b1000, digital: 0 });
    await second.session.release();
    assert.equal(second.board.mask, 0b100001);
  });

  it('INV-012: a board that falls silent while it connects did not answer, and is not too old', async () => {
    const { session, link } = prepare();
    link.lose = { test: (command) => link.sent.some((one) => one.includes('SYSInfoPB')) && !command.includes('SYSInfoPB') };
    await refused(session, 'no answer');
  });

  /** What another program sends to the board, over WiFi for example. The page sees nothing of it. */
  const another = (board: SimulatedBoard, ...lines: string[]): void => {
    for (const line of lines) board.receive(new TextEncoder().encode(`${line}\r\n`));
    board.read(4096);
  };
  const TO_CARD = ['SYSTem:STORage:SD:ENAble 1', 'SYSTem:STReam:INTerface 2', 'SYSTem:StartStreamData 100'];
  const TO_WIFI = ['SYSTem:STReam:INTerface 1', 'SYSTem:StartStreamData 100'];

  it('INV-009: a stream that another program started after the page connected goes on', async () => {
    for (const lines of [TO_CARD, TO_WIFI]) {
      const { session, board, link } = await connect({ mask: 1 });
      await session.choose({ analog: 1, digital: 0 });
      another(board, ...lines);
      const settings = structuredClone(board.settings);
      await assert.rejects(session.start(), /Another program started a stream/);
      assert.deepEqual([board.streaming, stops(link), session.phase, session.recording], [true, 0, 'idle', null], lines[0]);
      assert.deepEqual(board.settings, settings);
      await session.release();
      assert.deepEqual([board.streaming, stops(link)], [true, 0]);
    }
  });

  it('INV-009: the same if that stream starts right before the one of the page, also without an answer', async () => {
    for (const lines of [TO_CARD, TO_WIFI]) {
      for (const lose of [null, /StreamData\?/]) {
        const { session, board, link } = await connect({ mask: 1 });
        await session.choose({ analog: 1, digital: 0 });
        link.before(/StartStreamData/, () => {
          another(board, ...lines);
          link.lose = lose;
        });
        await assert.rejects(session.start(), lose ? /did not confirm the stop.*Look if another program/ : /Another program started a stream/);
        assert.deepEqual([board.streaming, stops(link), session.recording], [true, 0, null], lines[0]);
        await session.release();
        assert.deepEqual([board.streaming, stops(link)], [true, 0], lines[0]);
      }
    }
  });

  it('INV-008, INV-009, INV-014: a change by another program right before the start stops it', async () => {
    const changes: [string, (board: SimulatedBoard) => unknown][] = [
      ['SD logging', (board) => another(board, TO_CARD[0])],
      ['the inputs', (board) => another(board, 'ENAble:VOLTage:DC 2')],
      ['the target', (board) => another(board, TO_WIFI[0])],
      ['the format', (board) => another(board, 'SYSTem:STReam:FORmat 2')],
      ['the monitoring', (board) => another(board, 'CONFigure:ADC:OBDiag 0')],
      ['a stream', (board) => another(board, ...TO_WIFI)],
      ['the digital port', (board) => another(board, 'DIO:PORt:ENAble 1')],
    ];
    // After the page looked at most of the settings, and before its last question.
    for (const moment of [/^DIO:PORt:ENAble\?/, /StreamData\?.*DC\?/]) {
      for (const [name, change] of changes) {
        const { session, board, link } = await connect({ mask: 1 });
        await session.choose({ analog: 1, digital: 0 });
        session.requestedHz = 100;
        await session.start();
        await session.stop();
        const { recording } = session;
        const starts = (): number => link.sent.filter((command) => command.includes('StartStreamData')).length;
        link.before(moment, () => change(board));
        if (name === 'the digital port' && moment.source.startsWith('^')) {
          await session.start({ replaceUnsaved: true }); // the page saw it, and put it right
          await session.stop();
          assert.deepEqual([board.digitalPort, session.recording!.setup.digital.length], [false, 0]);
        } else {
          await assert.rejects(session.start({ replaceUnsaved: true }), /Another program (changed the settings of|started a stream on) this board/, name);
          assert.deepEqual([starts(), session.recording === recording, session.phase], [1, true, 'idle'], name);
          if (name === 'a stream') another(board, 'SYSTem:StopStreamData');
          await session.start({ replaceUnsaved: true });
        }
        assert.deepEqual([board.sdLogging, board.mask, board.target, session.recording!.setup.analog[0].name], [false, 1, 0, 'AI0'], name);
        await session.release();
      }
    }
  });

  it('INV-046, INV-047: a board that is unplugged at any command of a refused start stays unplugged', async () => {
    const visit = async (why: 'line' | 'answer', cutAt: number): Promise<boolean> => {
      const state: BoardState = { mask: 1 };
      const { session, link } = await connect(state);
      await session.choose({ analog: 1, digital: 1 << 14 });
      session.requestedHz = 100;
      await session.start();
      await session.stop();
      const { recording } = session;
      const from = link.sent.length;
      if (why === 'line') state.owned = 1 << 14; // the line then also leaves the choice
      else link.lose = /StreamData\?.*DC\?/;
      const write = link.write.bind(link);
      link.write = async (data) => {
        if (link.sent.length - from >= cutAt) link.cut('The board was unplugged or restarted.');
        return write(data);
      };
      const error = await session.start({ replaceUnsaved: true }).then(() => 'started', String);
      assert.match(error, link.closed ? /unplugged or restarted/ : /DIO14|did not confirm/, `${why}, command ${cutAt}`);
      if (link.closed) assert.deepEqual([session.phase, session.lostReason, session.recording === recording], ['closed', 'The board was unplugged or restarted.', true], `${why}, command ${cutAt}`);
      return link.closed;
    };
    for (const why of ['line', 'answer'] as const) {
      const cuts = await Promise.all(Array.from({ length: 40 }, (_, i) => visit(why, i)));
      const commands = cuts.indexOf(false);
      assert.ok(commands > 8 && !cuts.includes(true, commands), `${why}: from the first command past the last one, ${commands}`);
    }
  });

  it('INV-008: without a whole answer to the last question, there is no start', async () => {
    const { session, board, link } = await connect({ mask: 1 });
    await session.choose({ analog: 1, digital: 0 });
    link.lose = /StreamData\?.*DC\?/;
    await assert.rejects(session.start(), /did not confirm its settings/);
    assert.deepEqual([board.streaming, session.recording, link.sent.some((command) => command.includes('StartStreamData'))], [false, null, false]);
    link.lose = null;
    await session.start();
    await session.release();
  });

  it('INV-009: a stop that was not confirmed is tried again only for the stream of the page', async () => {
    for (const lines of [null, TO_CARD, TO_WIFI, [TO_CARD[0], 'SYSTem:STReam:INTerface 3', TO_CARD[2]]]) {
      for (const next of ['start', 'choose', 'release'] as const) {
        const { session, board, link } = await connect({ mask: 1 });
        await session.choose({ analog: 1, digital: 0 });
        session.requestedHz = 100;
        await session.start();
        link.lose = /StopStreamData/;
        await session.stop();
        link.lose = null;
        const { samples } = session.recording!;
        assert.deepEqual([session.mayStillStream, samples > 0], [true, true]);
        session.recording!.saved = 'yes';
        if (lines) another(board, 'SYSTem:StopStreamData', ...lines);
        const sent = stops(link);
        const done = next === 'choose' ? session.choose({ analog: 2, digital: 0 }) : session[next]();
        if (lines && next !== 'release') await assert.rejects(done, /Another program started a stream/);
        else await done;
        assert.deepEqual([stops(link) - sent, board.streaming], [lines ? 0 : 1, lines !== null || next === 'start'], `${lines} ${next}`);
        if (lines) assert.equal(session.recording!.samples, samples, 'the earlier recording stays');
        await session.release();
        assert.equal(board.streaming, lines !== null);
      }
    }
  });

  it('INV-009, INV-034: a recording that another program took over ends with its samples, and the other one goes on', async () => {
    for (const lines of [TO_CARD, TO_WIFI, [TO_CARD[0], 'SYSTem:STReam:INTerface 3', TO_CARD[2]]]) {
      for (const how of ['the person stops', 'the page notices'] as const) {
        const both = lines[1].endsWith('3'); // its samples come to the page too, so there is nothing to notice
        if (both && how === 'the page notices') continue;
        const { session, board, link } = await connect({ mask: 1 });
        await session.choose({ analog: 1, digital: 0 });
        session.requestedHz = 100;
        await session.start();
        await sleep(200);
        another(board, 'SYSTem:StopStreamData', ...lines);
        if (how === 'the person stops') await session.stop();
        else for (let i = 0; i < 50 && !session.recording!.ended; i++) await sleep(100);
        const { samples, ended, endReason, nothingLost } = session.recording!;
        assert.deepEqual([samples > 10, ended, endReason, nothingLost],
          [true, true, 'Another program started its own stream on this board.', false], `${lines} ${how}`);
        await session.release();
        assert.deepEqual([board.streaming, stops(link)], [true, 0], `${lines} ${how}`);
      }
    }
  });

  it('INV-008: SD logging that another program turned on is off again before the start, and the page says so', async () => {
    const { session, board } = await connect({ mask: 1 });
    await session.choose({ analog: 1, digital: 0 });
    another(board, TO_CARD[0], TO_CARD[1]);
    await session.start();
    assert.deepEqual([board.streaming, board.sdLogging, board.target], [true, false, 0]);
    await session.stop();
    assert.equal((await session.release()).sdLoggingTurnedOff, true);
  });

  it('INV-014: a start records the inputs that the page names, also if another program changed them', async () => {
    const { session, board } = await connect({ mask: 1 });
    await session.choose({ analog: 1, digital: 0 });
    another(board, 'ENAble:VOLTage:DC 2', 'DIO:PORt:ENAble 1');
    await session.start();
    assert.deepEqual([board.mask, board.digitalPort], [1, false]);
    await session.stop();
    await session.release();
  });

  it('INV-054: a cable that comes loose while the page connects does not hide that SD logging is off', async () => {
    const { session, link, board } = prepare({ sdLogging: true });
    link.latencyMs = 20;
    const timer = setInterval(() => {
      if (board.sdLogging) return;
      clearInterval(timer);
      setTimeout(() => link.cut('The board was unplugged or restarted.'), 60);
    }, 1);
    const error = await session.open().catch((reason: unknown) => reason);
    assert.ok(error instanceof TransportError);
    assert.equal(error.release?.sdLoggingTurnedOff || error.release?.notRestored.includes('SD card recording'), true);
  });

  it('INV-043: a late reply is not the answer to the next question of the release', async () => {
    const { session, link, board } = await connect({ mask: 1, digitalPort: true });
    await session.choose({ analog: 1, digital: 0 });
    assert.equal(board.digitalPort, false);
    link.hold = true;
    setTimeout(() => (link.hold = false), 2300);
    const { notRestored } = await session.release();
    assert.ok(board.digitalPort || notRestored.includes('the digital port'), String(notRestored));
  });

  it('INV-025: a message that lost its end in an overrun does not take values from a later one', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 0xffff, digital: 0 });
    session.requestedHz = 1000;
    await session.start();
    link.cutInside = 20; // bytes of one message that still arrive
    await sleep(300);
    await session.stop();
    const { damaged, missing } = session.recording!;
    assert.deepEqual([damaged, missing > 0], [1, true]);
    await session.release();
  });
});
