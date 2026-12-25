import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { csvParts, suggestedName } from '../src/data/csv.ts';
import { startDemo } from '../src/session/demo.ts';
import { MEMORY_FULL, type Recording, STOPPED } from '../src/session/recording.ts';
import { Session, type SessionOptions, UnsavedRecordingError } from '../src/session/session.ts';
import { type BoardState, maxRateHz } from '../src/sim/board.ts';
import { lossText } from '../src/ui/text.ts';
import { TestLink } from './link.ts';

async function connect(state: BoardState = {}, options: Partial<SessionOptions> = {}, kind: 'usb' | 'simulated' = 'usb') {
  const link = new TestLink(state, kind);
  const session = new Session(link, { limitBytes: 64 * 1024 * 1024, ...options });
  await session.open();
  return { link, session, board: link.board };
}
const all = 0xffff;
const rows = (recording: Recording): string[] => [...csvParts(recording)].join('').trimEnd().split('\r\n');

// The tests wait on a real clock, so they run side by side.
test('session with a simulated board', { concurrency: true }, async (t) => {
  const it = (name: string, run: () => Promise<void>): void => void t.test(name, run);

  // --- start the demo ---
  it('INV-002: the demo uses the decoder, the session and the recording of a real board', async () => {
    const link = new TestLink({}, 'simulated');
    const session = new Session(link, { limitBytes: 1024 * 1024 });
    await startDemo(session);
    assert.equal(session.phase, 'recording');
    await sleep(300);
    await session.release();
    const { setup, samples, nothingLost } = session.recording!;
    assert.deepEqual([...setup.analog, ...setup.digital].map(({ name }) => name), ['AI0', 'AI1', 'AI2', 'AI3', 'DIO0']);
    assert.equal(setup.requestedHz, 1000);
    assert.ok(samples > 200 && nothingLost);
    assert.ok(link.sent.includes('SYSTem:StartStreamData 1000'));
  });

  it('INV-003: simulated signals are marked in the file name and in every heading', async () => {
    const { session } = await connect({}, { labels: { analog: ['Heartbeat'], digital: ['Light gate'] } }, 'simulated');
    await session.choose({ analog: 1, digital: 1 });
    await session.start();
    await session.stop();
    const headings = rows(session.recording!)[0].split(',');
    assert.deepEqual(headings, ['time_s simulated', 'AI0 Heartbeat simulated (V)', 'DIO0 Light gate simulated']);
    assert.match(suggestedName(session.recording!), /^daqifi-simulated-/);
  });

  it('the light gate gives a pulse when the pendulum passes the middle', async () => {
    const { session } = await connect({}, {}, 'simulated');
    await session.choose({ analog: 0b10, digital: 1 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(2200);
    await session.stop();
    const samples = rows(session.recording!).slice(1).map((row) => row.split(',').map(Number));
    const pulses = samples.filter(([, , gate], i) => gate === 1 && samples[i - 1]?.[2] === 0);
    assert.ok(pulses.length >= 2);
    for (const [, volts] of pulses) assert.ok(Math.abs(volts - 2.5) < 0.12, `${volts}`);
    for (const [, volts, gate] of samples) if (Math.abs(volts - 2.5) > 0.12) assert.equal(gate, 0);
  });

  // --- available inputs ---
  it('INV-059: only inputs that can be recorded are offered, and the others say why not', async () => {
    const { session } = await connect({ outputs: 1 << 3, owned: 1 << 5, silent: 1 << 7 });
    assert.deepEqual(session.available.analog, Array(16).fill(null));
    const reasons = Array(16).fill(null);
    reasons[3] = 'set as an output';
    reasons[5] = 'in use on the board';
    reasons[7] = 'no answer from the board';
    assert.deepEqual(session.available.digital, reasons);
    await session.choose({ analog: 0, digital: all });
    assert.equal(session.choice.digital, all & ~(1 << 3 | 1 << 5 | 1 << 7));
  });

  it('INV-061: digital lines need firmware 3.10.0', async () => {
    const { session, link } = await connect({ firmware: '3.9.1' });
    assert.deepEqual(session.available.digital, Array(16).fill('needs firmware 3.10.0'));
    await session.choose({ analog: 1, digital: 1 });
    assert.deepEqual(session.choice, { analog: 1, digital: 0 });
    assert.ok(!link.sent.some((command) => /^DIO:PORt:(ENAble \d|DIRection)/.test(command)));
  });

  // --- choose inputs ---
  it('INV-014: 32 quick clicks on a slow board choose 32 inputs', async () => {
    const { session, link, board } = await connect();
    link.latencyMs = 100;
    let choice = { analog: 0, digital: 0 };
    const pending: Promise<void>[] = [];
    for (let i = 0; i < 32; i++) {
      choice = i < 16 ? { ...choice, analog: choice.analog | (1 << i) } : { ...choice, digital: choice.digital | (1 << (i - 16)) };
      pending.push(session.choose(choice));
      await sleep(20);
    }
    await Promise.all(pending);
    assert.deepEqual(session.choice, { analog: all, digital: all });
    assert.deepEqual([board.mask, board.digitalPort], [all, true]);
    assert.deepEqual(session.limits, { monitored: 3518, paused: 4921 });
  });

  it('INV-015: 5,860 Hz is never offered, because the time stamps fit two gaps there', async () => {
    const { session } = await connect();
    assert.equal(maxRateHz(0x0aff, false), 5860);
    await session.choose({ analog: 0x0aff, digital: 0 });
    assert.equal(session.limits!.paused, 5859);
    session.requestedHz = 5859;
    await session.start();
    await session.stop();
    assert.equal(session.recording!.missing, 0);
    await session.release();
  });

  it('INV-015, INV-017: a highest rate below zero is no rate, and the chosen one stays for the next inputs', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 100;
    link.garble = (reply) => reply.replace(/"current_max_rate_hz":\d+/, '"current_max_rate_hz":-1');
    await session.choose({ analog: 2, digital: 0 });
    assert.deepEqual([session.limits, session.limitUnknown, session.requestedHz], [null, true, 100]);
    link.garble = null;
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    assert.equal(session.recording!.setup.requestedHz, 100);
    await session.stop();
    await session.release();
  });

  it('INV-015: the highest rate is the one that the board gives for exactly these inputs', async () => {
    const { session } = await connect();
    for (const [analog, digital, monitored, paused] of [[0b1111, 0, 5713, 8979], [0b1111, 1, 5713, 8979], [0, 1, 8788, 16000]]) {
      session.requestedHz = 100_000;
      await session.choose({ analog, digital });
      assert.deepEqual(session.limits, { monitored, paused });
      assert.equal(session.requestedHz, paused, 'a rate above the new limit comes down to it');
    }
  });

  it('without an input there is no rate and no start', async () => {
    const { session } = await connect();
    await session.choose({ analog: 0, digital: 0 });
    assert.equal(session.limits, null);
    await assert.rejects(session.start(), /Choose at least one input/);
    assert.equal(session.phase, 'idle');
  });

  it('INV-060: the page turns the digital port on and off, and never sets a direction or a level', async () => {
    const { session, link, board } = await connect();
    await session.choose({ analog: 1, digital: 1 });
    assert.equal(board.digitalPort, true);
    await session.start();
    await session.stop();
    await session.choose({ analog: 1, digital: 0 });
    assert.equal(board.digitalPort, false);
    await session.release();
    const digital = new Set(link.sent.filter((command) => command.startsWith('DIO')).map((command) => command.replace(/ \d+$/, '')));
    assert.deepEqual([...digital].sort(), ['DIO:PORt:DIRection?', 'DIO:PORt:ENAble', 'DIO:PORt:ENAble?']);
  });

  it('INV-016: the inputs do not change while a recording runs', async () => {
    const { session, board } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    await assert.rejects(session.choose({ analog: 3, digital: 0 }), /Stop the recording/);
    assert.deepEqual([session.choice.analog, board.mask], [1, 1]);
    await session.release();
  });

  it('INV-014: after a change that the board refused or never got, no sample can have the name of another input', async () => {
    for (const fault of ['refused', 'lost', 'port lost'] as const) {
      const { session, link, board } = await connect();
      await session.choose({ analog: 0b1, digital: 0 });
      const receive = board.receive.bind(board);
      link.lose = fault === 'lost' ? /DC \d/ : fault === 'port lost' ? /ENAble 1/ : null;
      if (fault === 'refused') {
        board.receive = (data) => receive(new TextEncoder().encode(new TextDecoder().decode(data).replace(/DC \d+/, 'DC -1')));
      }
      await assert.rejects(session.choose({ analog: 0b10, digital: fault === 'port lost' ? 1 : 0 }), /board/);
      assert.equal(session.limits, null);
      await assert.rejects(session.start(), /did not confirm the inputs/);
      assert.deepEqual([session.recording, board.streaming], [null, false], fault);
      link.lose = null;
      board.receive = receive;
      await session.choose({ analog: 0b10, digital: 0 });
      await session.start();
      assert.deepEqual([board.mask, session.recording!.setup.analog[0].name], [0b10, 'AI1']);
      await session.release();
    }
  });

  it('after a stop that the board did not confirm, the person can choose inputs and record again', async () => {
    const { session, link, board } = await connect();
    await session.choose({ analog: 0b1, digital: 0 });
    await session.start();
    link.lose = /StopStreamData/;
    await session.stop();
    assert.deepEqual([session.mayStillStream, board.streaming], [true, true]);
    await assert.rejects(session.choose({ analog: 0b10, digital: 0 }), /can still be streaming/);
    link.lose = null;
    await session.choose({ analog: 0b10, digital: 0 });
    assert.deepEqual([session.mayStillStream, board.streaming, board.mask], [false, false, 0b10]);
    await session.start({ replaceUnsaved: true });
    assert.equal(session.recording!.setup.analog[0].name, 'AI1');
    await session.release();
  });

  it('INV-017: without a limit from the board there is no start, and the next choice asks again', async () => {
    const { session, link } = await connect();
    link.lose = /CAPabilities/;
    await session.choose({ analog: 0b1, digital: 0 });
    assert.deepEqual([session.limits, session.limitUnknown], [null, true]);
    await assert.rejects(session.start(), /did not confirm/);
    link.lose = null;
    await session.choose({ analog: 0b1, digital: 0 });
    assert.deepEqual([session.limits!.paused > 0, session.limitUnknown], [true, false]);
    await session.release();
  });

  it('INV-036: monitoring that the board did not confirm after the stop is reported', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 0xffff, digital: 0 });
    session.requestedHz = session.limits!.paused;
    await session.start();
    link.lose = /OBDiag 1/;
    await session.stop();
    assert.equal(session.monitoringUnconfirmed, true);
    link.lose = null;
    await session.release();
  });

  it('INV-048, INV-050: a full memory keeps its samples when the stop is lost', async () => {
    const { session, link, board } = await connect({}, { limitBytes: 1 });
    await session.choose({ analog: 0b1, digital: 0 });
    session.requestedHz = session.limits!.paused;
    link.lose = /StopStreamData/;
    await session.start();
    for (const limit = performance.now() + 9000; session.phase !== 'idle' && performance.now() < limit;) await sleep(50);
    assert.deepEqual([session.phase, session.recording!.samples, session.recording!.memoryFull], ['idle', 4096, true]);
    assert.deepEqual([session.mayStillStream, board.streaming], [true, true]);
    link.lose = null;
    await session.release();
    assert.equal(board.streaming, false);
  });

  it('INV-014: a choice made while the board refuses the one before still counts', async () => {
    const { session, link, board } = await connect();
    link.latencyMs = 50;
    link.lose = { test: (command) => command === 'ENAble:VOLTage:DC 2' };
    const first = session.choose({ analog: 0b10, digital: 0 });
    await sleep(20);
    await Promise.all([first, session.choose({ analog: 0b100, digital: 0 })]);
    assert.deepEqual([board.mask, session.limits !== null], [0b100, true]);
    await session.release();
  });

  it('INV-059, INV-064: a digital line that the board lost after the connection is not recorded as low', async () => {
    for (const [field, reason] of [['owned', 'in use on the board'], ['outputs', 'set as an output'], ['silent', 'no answer from the board']] as const) {
      for (const analog of [1, 0]) {
        const state: BoardState = {};
        const { session, link, board } = await connect(state);
        await session.choose({ analog, digital: 1 << 14 });
        await session.start();
        await session.stop();
        const { recording } = session;
        state[field] = 1 << 14;
        await assert.rejects(session.start({ replaceUnsaved: true }), new RegExp(`DIO14 cannot be recorded now \\(${reason}\\)`));
        assert.equal(session.recording, recording, 'the recording from before stays');
        assert.equal(link.sent.filter((command) => command.includes('StartStreamData')).length, 1);
        assert.deepEqual([session.available.digital[14], session.available.digital[13]], [reason, null]);
        assert.deepEqual([session.choice, session.phase, board.streaming], [{ analog, digital: 0 }, 'idle', false]);
        if (analog === 0) assert.equal(session.limits, null);
        else {
          await session.start({ replaceUnsaved: true });
          assert.equal(session.recording!.setup.digital.length, 0);
        }
        await session.release();
      }
    }
  });

  it('INV-059: one lost answer does not take a digital line away', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 1 << 14 });
    let lost = 0;
    link.lose = { test: (command) => command.includes('DIRection? 14') && lost++ === 0 };
    await session.start();
    assert.deepEqual([lost, session.recording!.setup.digital.length], [2, 1]);
    await session.release();
  });

  // --- rate and start ---
  it('INV-018, INV-053: a rate limit counts only after the board confirmed each change of its monitoring', async () => {
    for (const lost of [/OBDiag 1$/, /OBDiag 0$/]) {
      const { session, link, board } = await connect();
      link.lose = lost;
      await assert.rejects(session.choose({ analog: 0b1111, digital: 0 }), /voltage and temperature checks/);
      assert.deepEqual([session.limits, session.limitUnknown, session.monitoringUnconfirmed], [null, true, lost.source.includes('1')]);
      await assert.rejects(session.start(), /did not confirm the inputs/);
      link.lose = null;
      await session.choose({ analog: 0b1111, digital: 0 });
      assert.deepEqual([session.limits, session.monitoringUnconfirmed, board.monitoring], [{ monitored: 5713, paused: 8979 }, false, true]);
      await session.release();
      assert.equal(board.monitoring, true);
    }
  });

  it('INV-018, INV-053: the same if one command is lost and the next ones arrive', async () => {
    const { session, link, board } = await connect();
    let lost = 0;
    link.lose = { test: (command) => command === 'CONFigure:ADC:OBDiag 1' && lost++ === 0 };
    await assert.rejects(session.choose({ analog: 0b1111, digital: 0 }), /voltage and temperature checks/);
    await session.choose({ analog: 0b1111, digital: 0 });
    session.requestedHz = 100;
    await session.start();
    await session.stop();
    assert.deepEqual([session.limits, board.monitoring], [{ monitored: 5713, paused: 8979 }, true]);
    await session.release();
  });

  it('INV-053: monitoring pauses only for a rate that needs it, INV-036: and is on again after the stop', async () => {
    const { session, board } = await connect();
    await session.choose({ analog: 0b1111, digital: 0 });
    for (const [hz, paused] of [[5713, false], [5714, true]] as const) {
      session.requestedHz = hz;
      assert.equal(session.pausesMonitoring(hz), paused);
      await session.start({ replaceUnsaved: true });
      assert.equal(board.monitoring, !paused);
      assert.equal(session.recording!.setup.monitoringPaused, paused);
      await session.stop();
      assert.equal(board.monitoring, true);
      assert.equal(session.monitoringUnconfirmed, false);
    }
  });

  it('INV-036: monitoring that was off before stays off', async () => {
    const { session, board } = await connect({ monitoring: false });
    await session.choose({ analog: 0b1111, digital: 0 });
    assert.deepEqual(session.limits, { monitored: 8979, paused: 8979 });
    await session.start();
    await session.release();
    assert.equal(board.monitoring, false);
  });

  it('INV-019: a refused start gives the error of the board, keeps the inputs and the old recording', async () => {
    const { session } = await connect();
    await session.choose({ analog: 0b11, digital: 1 });
    await session.start();
    await session.stop();
    const before = session.recording;
    before!.saved = 'yes';
    session.requestedHz = session.limits!.paused + 1;
    await assert.rejects(session.start(), /refused to start: Data out of range \(-222\)/);
    assert.equal(session.recording, before);
    assert.deepEqual(session.choice, { analog: 0b11, digital: 1 });
    session.requestedHz = 1000;
    await session.start();
    assert.equal(session.phase, 'recording');
    assert.notEqual(session.recording, before);
    await session.release();
  });

  it('INV-019: no sample within two seconds means that it did not start', async () => {
    const { session, board, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    board.mute = true;
    const from = performance.now();
    await assert.rejects(session.start(), /accepted the start but sent no samples/);
    assert.ok(performance.now() - from < 3900);
    assert.equal(link.sent.filter((command) => command === 'SYSTem:StopStreamData').length, 1);
    assert.deepEqual([board.streaming, session.recording, session.phase], [false, null, 'idle']);
  });

  it('INV-020: the requested and the measured rate are two numbers', async () => {
    const { session } = await connect();
    await session.choose({ analog: all, digital: 0 });
    session.requestedHz = 4921;
    await session.start();
    await sleep(100);
    await session.stop();
    assert.equal(session.recording!.setup.requestedHz, 4921);
    assert.equal(session.recording!.measuredHz!.toFixed(1), '4920.3');
  });

  it('INV-021: an unsaved recording of a real board is replaced only with permission', async () => {
    const { session } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    await session.stop();
    const first = session.recording;
    await assert.rejects(session.start(), UnsavedRecordingError);
    assert.equal(session.recording, first);
    await session.start({ replaceUnsaved: true });
    assert.notEqual(session.recording, first);
    await session.stop();
    session.recording!.saved = 'yes';
    await session.start();
    await session.release();
  });

  it('INV-021: simulated signals are replaced without a question', async () => {
    const { session } = await connect({}, {}, 'simulated');
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    await session.stop();
    await session.start();
    await session.release();
  });

  it('INV-022: a recording keeps its own settings when the next one is prepared', async () => {
    const { session } = await connect();
    await session.choose({ analog: 0b11, digital: 0 });
    session.requestedHz = 500;
    await session.start();
    await session.stop();
    await session.choose({ analog: all, digital: all });
    session.requestedHz = 50;
    const { analog, digital, requestedHz } = session.recording!.setup;
    assert.deepEqual([analog.length, digital.length, requestedHz], [2, 0, 500]);
  });

  // --- samples ---
  it('INV-023: 16 inputs and 16 lines at the highest rate arrive whole and in order', async () => {
    const { session } = await connect();
    await session.choose({ analog: all, digital: all });
    session.requestedHz = session.limits!.paused;
    await session.start();
    await sleep(1500);
    await session.stop();
    const recording = session.recording!;
    assert.ok(recording.samples > 6500, `${recording.samples}`);
    assert.equal(recording.nothingLost, true);
    const period = 1 / recording.measuredHz!;
    let n = 0;
    for (const run of recording.store.runs()) {
      for (let i = 0; i < run.length; i++, n++) {
        assert.ok(Math.abs(run.time(i) - n * period) < 1e-9);
        assert.equal(run.levels(i)! & (1 << 14), 1 << 14, 'the line that is always high');
      }
    }
  });

  it('digital lines can be recorded alone', async () => {
    const { session } = await connect();
    await session.choose({ analog: 0, digital: 0b11 });
    session.requestedHz = 10_000;
    await session.start();
    await sleep(300);
    await session.stop();
    assert.ok(session.recording!.samples > 2500 && session.recording!.nothingLost);
    assert.match(rows(session.recording!)[2], /^0\.000100,[01],[01]$/);
  });

  it('INV-064: dropped digital readings are counted, and not stored as low', async () => {
    const { session, board } = await connect();
    board.missDigitalOneIn = 50;
    await session.choose({ analog: 1, digital: 1 << 14 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(400);
    await session.stop();
    const recording = session.recording!;
    assert.ok(recording.incomplete >= 6, `${recording.incomplete}`);
    assert.equal(recording.boardDropped, recording.incomplete);
    assert.deepEqual([recording.nothingLost, recording.boardAgrees, recording.missing], [false, true, 0]);
    assert.equal(rows(recording).filter((row) => row.endsWith(',')).length, recording.incomplete);
    assert.equal(rows(recording).filter((row) => row.endsWith(',0')).length, 0);
  });

  it('INV-023: bytes that are lost on the way cost the samples in them, and no others', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 0xff, digital: 1 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(100);
    link.bytesToLose = 2000;
    await sleep(300);
    await session.stop();
    const { missing, samples, store, measuredHz, boardDropped, boardAgrees, nothingLost } = session.recording!;
    assert.ok(missing > 40 && missing < 100, `${missing}`);
    assert.equal(samples + missing, Math.round(store.latest * measuredHz!) + 1);
    // INV-035: the board dropped none of them, and the page says both.
    assert.deepEqual([boardDropped, boardAgrees, nothingLost], [0, false, false]);
  });

  // --- stop ---
  it('INV-034: every sample from before the stop is kept', async () => {
    const { session, board } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 5000;
    await session.start();
    await sleep(200);
    await session.stop();
    const sent = Number(/TotalSamplesStreamed=(\d+)/.exec(await reply(board, 'SYSTem:STReam:STATS?'))![1]);
    assert.equal(session.recording!.samples, sent);
    assert.equal(session.recording!.endReason, STOPPED);
  });

  it('INV-032, INV-035: samples that are lost at the start or at the end leave no gap, and the page still finds them', async () => {
    for (const where of ['start', 'end', 'start, and no total', 'start, and a wrong total'] as const) {
      const { session, board, link } = await connect();
      if (where.includes('total')) link.garble = (reply) => reply.replace(/(TotalSamplesStreamed=)\d+/, where.includes('no') ? '$1' : '$11');
      await session.choose(where !== 'end' ? { analog: 0b1, digital: 0 } : { analog: 0, digital: 0b1 });
      session.requestedHz = 100; // each read then has whole samples, and the loss leaves no part of one
      const read = board.read.bind(board);
      let away = false;
      board.read = (max) => {
        const bytes = read(max);
        return away || (where !== 'end' && board.streaming && board.takenSamples <= 5) ? new Uint8Array(0) : bytes;
      };
      await session.start();
      await sleep(100);
      if (where === 'end') {
        away = true;
        await sleep(100);
        board.receive(new TextEncoder().encode('SYSTem:StopStreamData\r\n'));
        await sleep(20);
        away = false;
      }
      await session.stop();
      const { missing, damaged, boardDropped, discardedAtStop, samples, lostAtEnds, nothingLost } = session.recording!;
      assert.deepEqual([missing, damaged, boardDropped, discardedAtStop], [0, 0, 0, 0], where);
      assert.ok(board.takenSamples - samples >= 3, where);
      assert.deepEqual([lostAtEnds, nothingLost], [where.includes('total') ? null : board.takenSamples - samples, false], where);
      if (where.includes('total')) assert.equal(lossText(session.recording!), '0 missing · the end is not checked');
    }
  });

  it('INV-035: the count of the board is kept beside the count of the page', async () => {
    const { session, board } = await connect();
    await session.choose({ analog: all, digital: 0 });
    session.requestedHz = 4921;
    await session.start();
    const read = board.read.bind(board);
    board.read = () => new Uint8Array(0); // nobody reads: the board fills its buffers and drops the rest
    Object.defineProperty(board, 'available', { configurable: true, value: 0 });
    await sleep(900);
    Reflect.deleteProperty(board, 'available');
    board.read = read;
    await sleep(200);
    await session.stop();
    const { missing, boardDropped, boardAgrees } = session.recording!;
    assert.ok(missing > 500, `${missing}`);
    assert.deepEqual([boardDropped, boardAgrees], [missing, true]);
  });

  it('INV-032, INV-035: samples that the board had taken and discarded at the stop are reported', async () => {
    for (const digital of [0, 0b1]) {
      const { session, link, board } = await connect();
      await session.choose({ analog: all, digital });
      session.requestedHz = 4921;
      await session.start();
      await sleep(100);
      link.before(/StopStreamData/, async () => {
        Object.defineProperty(board, 'available', { configurable: true, value: 0 }); // nobody reads, up to the stop
        await sleep(365);
        setTimeout(() => Reflect.deleteProperty(board, 'available'), 20);
      });
      await session.stop();
      const { samples, missing, nothingLost } = session.recording!;
      const discardedAtStop = session.recording!.discardedAtStop!;
      assert.ok(discardedAtStop > 50, `${discardedAtStop}`);
      assert.deepEqual([missing, nothingLost], [0, false]);
      assert.equal(samples + discardedAtStop, board.takenSamples, 'each sample counts once, also with digital lines');
      await session.release();
    }
  });

  it('INV-032, INV-037: a board that gives no count is not a board that lost nothing', async () => {
    for (const [state, lose, text] of [
      [{}, /STATS/, '0 missing · no count from the board'], [{ countsDiscarded: false }, null, '0 missing · the end is not checked'],
    ] as const) {
      const { session, link } = await connect(state);
      await session.choose({ analog: 1, digital: 0 });
      await session.start();
      link.lose = lose;
      await session.stop();
      const recording = session.recording!;
      recording.saved = 'yes';
      assert.deepEqual([session.mayStillStream, recording.nothingLost, lossText(recording)], [false, false, text]);
      await session.release();
    }
  });

  it('INV-034: a board that takes nothing more at the stop does not lock the recording', async () => {
    for (const [stuck, mayStillStream] of [[/STATS/, false], [/StopStreamData/, true], [true, true]] as const) {
      const { session, link, board } = await connect();
      await session.choose({ analog: 1, digital: 0 });
      await session.start();
      while (session.recording!.samples < 5) await sleep(10);
      link.stuck = stuck;
      await session.stop();
      const { samples, ended, boardDropped, nothingLost } = session.recording!;
      assert.ok(samples >= 5);
      assert.deepEqual([ended, boardDropped, nothingLost, session.phase, session.mayStillStream], [true, null, false, 'idle', mayStillStream]);
      assert.equal(board.streaming, mayStillStream);
      const { notRestored } = await session.release();
      assert.equal(notRestored.includes('the stream, which can still run'), mayStillStream);
    }
  });

  it('INV-019, INV-034: samples count, whatever the transport says about the start and the stop', async () => {
    const { session, link, board } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    link.slowReport = { commands: /StartStreamData|StopStreamData/, ms: 2100 };
    const from = performance.now();
    await session.start();
    assert.ok(performance.now() - from < 1000);
    assert.equal(session.phase, 'recording');
    await sleep(300);
    await session.stop();
    const { samples, ended, nothingLost } = session.recording!;
    assert.deepEqual([samples, ended, nothingLost, session.mayStillStream], [board.takenSamples, true, true, false]);
    await session.release();
  });

  it('INV-019: at 1 Hz the first sample can take more than two seconds, and the start waits for it', async () => {
    for (const analog of [0b1, 0b10000]) { // AI0 shares an ADC, and AI4 has its own
      const { session } = await connect();
      await session.choose({ analog, digital: 0 });
      session.requestedHz = 1;
      await session.start();
      assert.equal(session.phase, 'recording');
      await session.release();
    }
  });

  it('INV-062: a digital port that another program left on is turned off for a recording without lines', async () => {
    const { session, board } = await connect({ firmware: '3.9.1', digitalPort: true });
    await session.choose({ analog: 1, digital: 0 });
    assert.equal(board.digitalPort, false);
    await session.release();
    assert.equal(board.digitalPort, true);
  });

  it('INV-023: firmware 3.7, whose time stamps are not exact, loses no samples to that', async () => {
    for (const [analog, hz] of [[0xf, 1000], [0b10000, 15_000]]) { // AI4 alone is the fastest input
      const { session, board } = await connect({ firmware: '3.7.3', stampJitterTicks: 420 });
      await session.choose({ analog, digital: 0 });
      session.requestedHz = hz;
      await session.start();
      await sleep(1000);
      await session.stop();
      const { samples, missing, damaged, measuredHz } = session.recording!;
      assert.deepEqual([samples, missing, damaged], [board.takenSamples, 0, 0], `${hz} Hz`);
      assert.ok(Math.abs(measuredHz! / hz - 1) < 0.001, String(measuredHz));
      await session.release();
    }
  });

  it('INV-019: a start that the board does not take leaves no recording, and says that a stream can run', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    link.before(/StartStreamData/, () => { link.stuck = true; });
    await assert.rejects(session.start(), /did not confirm the stop/);
    assert.deepEqual([session.recording, session.phase, session.mayStillStream], [null, 'idle', true]);
    await session.stop();
    await session.release();
  });

  it('INV-032: a count that arrives damaged, or not at all, is unknown and not zero', async () => {
    for (const [find, put, text] of [
      ['QueueDroppedSamples=0', 'QueueDroppedSamples=', '0 missing · no count from the board'],
      ['QueueDroppedSamples=0', 'QueueDroppedSamplesSteady=0', '0 missing · no count from the board'],
      ['DioDroppedSamples=0', 'DioDroppedSamples=x', '0 missing · no count from the board'],
      ['StopDiscardedSamples=0', 'StopDiscardedSamples=', '0 missing · the end is not checked'],
      ['StopDiscardedDioSamples=0', '', '0 missing · the end is not checked'],
    ]) {
      const { session, link } = await connect();
      await session.choose({ analog: 1, digital: 1 });
      await session.start();
      const stopped = session.stop();
      link.garble = (reply) => reply.replace(find, put);
      await stopped;
      assert.deepEqual([session.mayStillStream, lossText(session.recording!)], [false, text], put);
      await session.release();
    }
  });

  it('a lost stop at one sample per second is noticed, although the board is quiet between samples', async () => {
    const { session, link, board } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 1;
    await session.start();
    link.lose = /StopStreamData/;
    await session.stop();
    assert.deepEqual([board.streaming, session.mayStillStream], [true, true]);
    session.recording!.saved = 'yes';
    await assert.rejects(session.start(), /can still be streaming/);
    link.lose = null;
    await session.start();
    await session.stop();
    assert.deepEqual([board.streaming, session.mayStillStream], [false, false]);
    await session.release();
  });

  it('INV-019: a start without samples whose stop is lost gives that reason, also when monitoring was paused', async () => {
    const { session, link, board } = await connect();
    await session.choose({ analog: all, digital: 0 });
    session.requestedHz = 4921;
    board.mute = true;
    link.lose = /StopStreamData/;
    await assert.rejects(session.start(), /sent no samples and did not confirm the stop/);
    assert.deepEqual([session.phase, session.mayStillStream], ['idle', true]);
    board.mute = false;
    link.lose = null;
    await session.start();
    await session.stop();
    assert.deepEqual([session.mayStillStream, board.monitoring], [false, true]);
    await session.release();
  });

  it('a board that does not answer the stop: the recording is kept, and the page says so', async () => {
    const { session, link } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 1000;
    await session.start();
    link.lose = /StopStreamData|StreamData\?/;
    const from = performance.now();
    await session.stop();
    assert.ok(performance.now() - from < 6000); // three seconds on a computer that is not busy
    assert.ok(session.recording!.samples > 2000);
    assert.deepEqual([session.mayStillStream, session.recording!.boardDropped], [true, null]);
    session.recording!.saved = 'yes';
    await assert.rejects(session.start(), /can still be streaming/);
    link.lose = null;
    await session.start();
    assert.equal(session.mayStillStream, false);
    await session.release();
  });

  // --- memory limit ---
  it('INV-048, INV-049, INV-050: a full memory stops the board once and gives the reason', async () => {
    let changes = 0;
    const { session, link, board } = await connect({}, { limitBytes: 1, onChange: () => changes++ });
    await session.choose({ analog: 0b1111, digital: 1 });
    session.requestedHz = session.limits!.paused; // 4,096 samples fit: less than half a second
    await session.start();
    while (session.phase !== 'idle') await sleep(20);
    const recording = session.recording!;
    assert.deepEqual([recording.samples, recording.endReason, recording.missing], [4096, MEMORY_FULL, 0]);
    assert.ok(recording.late > 0 && recording.nothingLost);
    assert.equal(link.sent.filter((command) => command === 'SYSTem:StopStreamData').length, 1);
    assert.deepEqual([board.streaming, board.monitoring, recording.boardDropped], [false, true, 0]);
    assert.ok(changes > 0);
    // INV-021 holds here too.
    await assert.rejects(session.start(), UnsavedRecordingError);
  });

  it('INV-050: a stop by the person and a full memory at the same moment are one stop', async () => {
    const { session, link } = await connect({}, { limitBytes: 1 });
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 10_000;
    await session.start();
    while (session.recording!.samples < 3900) await sleep(1);
    link.latencyMs = 60; // the memory fills before the board gets the stop
    await Promise.all([session.stop(), session.stop()]);
    assert.equal(session.recording!.endReason, MEMORY_FULL);
    assert.equal(session.recording!.samples, 4096);
    assert.ok(session.recording!.late > 0);
    assert.equal(link.sent.filter((command) => command === 'SYSTem:StopStreamData').length, 1);
  });

  it('a link that ends takes nothing from the recording', async () => {
    const closed: (string | null)[] = [];
    const { session, link } = await connect({}, { onClosed: (reason) => closed.push(reason) });
    await session.choose({ analog: 1, digital: 0 });
    session.requestedHz = 1000;
    await session.start();
    while (session.recording!.samples <= 50) await sleep(20);
    link.cut('The board was unplugged.');
    assert.deepEqual(closed, ['The board was unplugged.']);
    assert.equal(session.recording!.endReason, 'The board was unplugged.');
    assert.ok(session.recording!.samples > 50);
    assert.equal(session.recording!.boardDropped, null);
    await session.stop();
  });

  // --- save ---
  it('INV-039, INV-066, INV-055: the file has the names first, then volts and levels in one row', async () => {
    const { session } = await connect();
    await session.choose({ analog: 0b1001, digital: 1 << 14 | 1 << 15 });
    session.requestedHz = 1000;
    await session.start();
    await sleep(100);
    await session.stop();
    const recording = session.recording!;
    const file = rows(recording);
    assert.equal(file[0], 'time_s,AI0 (V),AI3 (V),DIO14,DIO15');
    assert.equal(file.length, recording.samples + 1);
    for (const row of file.slice(1)) assert.match(row, /^\d+\.\d{6},[0-4]\.\d{4},[0-4]\.\d{4},1,0$/);
    assert.match(suggestedName(recording), /^daqifi-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d[+-]\d{4}-1000Hz-fw3\.10\.0-missing0\.csv$/);
    recording.damaged = 1;
    assert.match(suggestedName(recording), /-missing0-damaged1\.csv$/);
    recording.incomplete = 4;
    assert.match(suggestedName(recording), /-missing0-damaged1-incomplete4\.csv$/);
  });

  it('INV-055: the time in the file name has its difference from UTC', async () => {
    const { session } = await connect();
    await session.choose({ analog: 1, digital: 0 });
    await session.start();
    await session.stop();
    const zone = process.env.TZ;
    for (const [place, utc, name] of [
      ['America/Denver', '2026-12-24T23:21:34Z', '2026-12-24-16-21-34-0700'],
      // The clocks go back at 2:00, so the hour from 1:00 comes two times in this night.
      ['America/Denver', '2026-11-01T07:30:00Z', '2026-11-01-01-30-00-0600'],
      ['America/Denver', '2026-11-01T08:30:00Z', '2026-11-01-01-30-00-0700'],
      ['Asia/Kolkata', '2026-12-24T23:21:34Z', '2026-12-25-04-51-34+0530'],
      ['America/St_Johns', '2026-12-24T23:21:34Z', '2026-12-24-19-51-34-0330'],
      ['UTC', '2026-12-24T23:21:34Z', '2026-12-24-23-21-34+0000'],
    ]) {
      process.env.TZ = place;
      const recording = Object.assign(Object.create(session.recording!), { startedAt: new Date(utc) });
      const suggested = suggestedName(recording);
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
      assert.ok(suggested.startsWith(`daqifi-${name}-`), `${place}, ${utc}: ${suggested}`);
    }
  });
});

/** Asks the board itself, not through the session. */
async function reply(board: TestLink['board'], query: string): Promise<string> {
  board.receive(new TextEncoder().encode(`${query}\r\n`));
  return new TextDecoder().decode(board.read(65536));
}

// Not among the tests above: it stops the clock for all of them.
test('INV-034: a page that hangs for a moment at the stop still takes the last samples', async () => {
  for (const hz of [10, 1000]) {
    for (const [wait, hang] of [[5, 140], [30, 140], [60, 140], [85, 140], [95, 700], [160, 400]]) {
      const { session, link, board } = await connect();
      await session.choose({ analog: 1, digital: 0 });
      session.requestedHz = hz;
      await session.start();
      link.latencyMs = 150;
      const stopped = session.stop();
      await sleep(wait);
      // The page hangs, and its timers run before the data that waited meanwhile.
      link.hold = true;
      const until = performance.now() + hang;
      while (performance.now() < until);
      setTimeout(() => (link.hold = false), 15);
      await stopped;
      const { samples, nothingLost } = session.recording!;
      assert.deepEqual([samples, nothingLost, session.mayStillStream], [board.takenSamples, true, false], `${hz} Hz, ${wait} ms, ${hang} ms`);
      await session.release();
    }
  }
});
