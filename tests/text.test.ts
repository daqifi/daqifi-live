import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BoardStatus } from '../src/protocol/status.ts';
import { MEMORY_FULL, Recording } from '../src/session/recording.ts';
import { type Refusal, RefusalError } from '../src/session/refusal.ts';
import type { Session } from '../src/session/session.ts';
import { boardText, duration, endText, facts, lossText, notes, period, rateChoices, refusalText, unavailableText } from '../src/ui/text.ts';

const recording = (change: Partial<Record<'damaged' | 'incomplete' | 'boardDropped' | 'discardedAtStop' | 'lostAtEnds' | 'late', number>> & { missing?: number } = {}): Recording => {
  const made = new Recording({
    analog: [], digital: [{ name: 'DIO0', channel: 0, label: '' }], requestedHz: 1000, timestampHz: 42_000_000, adcCodes: 4096,
    monitoringPaused: false, firmware: '3.10.0', simulated: false, limitBytes: 1e6,
  });
  const { missing = 0, ...rest } = change;
  Object.defineProperty(made, 'missing', { value: missing });
  return Object.assign(made, rest);
};
const session = (change: Partial<Session>): Session => ({
  phase: 'idle', recording: null, limits: { monitored: 5713, paused: 8979 }, requestedHz: 1000, choice: { analog: 0b1111, digital: 0 },
  pausesMonitoring: (hz: number) => hz > 5713, ...change,
}) as unknown as Session;
const fact = (made: Recording, name: string): string | undefined => facts(made).find((item) => item.name === name)?.value;

test('INV-017: no rate above the limit of the board is offered', () => {
  assert.deepEqual(rateChoices({ monitored: 3518, paused: 4921 }, 1000), [1, 10, 50, 100, 250, 500, 1000, 2000, 4921]);
  assert.deepEqual(rateChoices({ monitored: 3518, paused: 4921 }, 9000).at(-1), 4921);
  assert.ok(rateChoices({ monitored: 3518, paused: 4921 }, 300).includes(300));
  assert.deepEqual(rateChoices(null, 100), []);
});

test('the page says that the board gave no limit', () => {
  assert.match(notes(session({ limits: null, limitUnknown: true })).join(), /did not say how fast/);
});

test('INV-018: a rate that pauses monitoring says so before the start', () => {
  assert.match(notes(session({ requestedHz: 6000 })).join(), /Above 5,713 Hz the board pauses its own voltage and temperature checks/);
  assert.deepEqual(notes(session({ requestedHz: 5713 })), []);
});

test('INV-063: with a digital line, the page says which pulses are too short', () => {
  assert.match(notes(session({ choice: { analog: 1, digital: 1 } })).join(), /missed if it is shorter than 1 ms/);
  assert.equal(notes(session({ choice: { analog: 1, digital: 0 } })).join(), '');
  assert.deepEqual([0.5, 1, 250, 4921, 16_000].map(period), ['2 s', '1 s', '4 ms', '203 µs', '62.5 µs']);
});

test('INV-004, INV-005: the header names the source, the firmware and the end of the serial number', () => {
  const board = { partNumber: 'Nq1', firmware: '3.10.0', serial: '7E28000000ABC123' } as BoardStatus;
  assert.deepEqual(boardText(session({ simulated: true, board })), { name: 'Demo board', detail: 'Firmware 3.10.0' });
  assert.deepEqual(boardText(session({ simulated: false, board })), { name: 'Nyquist 1', detail: 'On USB · Firmware 3.10.0 · ABC123' });
});

test('INV-032, INV-035, INV-037: the counts of the loss stand apart, also after saving', () => {
  assert.equal(lossText(recording({ boardDropped: 0 })), 'None');
  assert.equal(lossText(recording({ missing: 919, boardDropped: 919 })), '919 missing (0.9 s)');
  assert.equal(lossText(recording({ damaged: 1 })), '0 missing · 1 damaged');
  assert.equal(lossText(recording({ incomplete: 2 })), '0 missing · 2 incomplete');
  assert.equal(lossText(recording({ missing: 3, damaged: 1, incomplete: 2, boardDropped: 0 })), '3 missing · 1 damaged · 2 incomplete · the board says that it dropped none');
  assert.equal(lossText(recording({ boardDropped: 12 })), '0 missing · the board says that it dropped 12');
  const saved = recording({ missing: 919 });
  saved.end('stopped');
  saved.saved = 'yes';
  assert.equal(fact(saved, 'Lost'), '919 missing (0.9 s)');
});

test('INV-032: samples that the board discarded at the stop are named, and the page does not say that nothing was lost', () => {
  const made = recording({ boardDropped: 0, discardedAtStop: 176 });
  assert.equal(lossText(made), '0 missing · 176 discarded at the stop');
  assert.equal(facts(made).find(({ name }) => name === 'Lost')!.state, 'warn');
});

test('INV-032: samples that never arrived, at the start or at the end, are named', () => {
  assert.equal(lossText(recording({ boardDropped: 0, lostAtEnds: 14 })), '0 missing · 14 lost at the start or the end');
});

test('INV-032: the count of the board can be unknown, beside the counts of the page', () => {
  assert.equal(lossText(Object.assign(recording({ missing: 3 }), { boardDropped: null, discardedAtStop: null })), '3 missing · no count from the board');
  const quiet = Object.assign(recording(), { boardDropped: null, discardedAtStop: null });
  assert.equal(facts(quiet).find(({ name }) => name === 'Lost')!.state, 'warn');
  assert.equal(lossText(recording()), 'None', 'while the recording runs, nobody has asked the board yet');
});

test('INV-038, INV-041: a download that started is not shown as saved', () => {
  const made = recording();
  made.end('stopped');
  assert.equal(fact(made, 'Saved'), 'No');
  made.saved = 'download started';
  assert.equal(fact(made, 'Saved'), 'Download started');
  made.saved = 'yes';
  assert.equal(fact(made, 'Saved'), 'Yes');
});

test('INV-020, INV-056: the rate of the board is not measured until it is known', () => {
  assert.equal(fact(recording(), 'Requested'), '1,000 Hz');
  assert.equal(fact(recording(), 'Measured'), 'not measured');
});

test('INV-033: the time that is left is shown, with a warning in the last minute', () => {
  const made = recording();
  assert.match(fact(made, 'Time left')!, /^\d+:\d\d$/);
  const running = session({ phase: 'recording', recording: made });
  assert.doesNotMatch(notes(running).join(), /memory/);
  Object.defineProperty(made, 'secondsLeft', { value: 59 });
  assert.match(notes(running).join(), /Less than one minute of memory is left/);
  assert.equal(facts(made).find(({ name }) => name === 'Time left')!.state, 'warn');
});

test('INV-049, INV-051: the reason for the end is shown, unless the person stopped it', () => {
  const stopped = recording();
  stopped.end('stopped');
  assert.equal(endText(stopped), '');
  const full = recording();
  full.end(MEMORY_FULL);
  assert.equal(endText(full), 'The recording stopped because memory was full. It is complete up to that moment.');
  const lossy = recording({ missing: 2 });
  lossy.end(MEMORY_FULL);
  assert.doesNotMatch(endText(lossy), /complete/);
});

test('INV-058: samples that arrived too late are named, and are no loss', () => {
  const full = recording({ late: 40 });
  full.end(MEMORY_FULL);
  assert.match(endText(full), /40 samples arrived too late and are not in the recording/);
  assert.equal(fact(full, 'Lost'), 'None');
});

test('INV-022: a recording with paused monitoring says so while it runs', () => {
  const made = recording();
  Object.assign(made.setup, { monitoringPaused: true });
  assert.match(notes(session({ phase: 'recording', recording: made })).join(), /paused its voltage and temperature checks/);
});

test('INV-059: the reasons are grouped', () => {
  assert.deepEqual(unavailableText('DIO', [null, 'set as an output', null, 'set as an output', 'in use on the board']),
    ['DIO1, DIO3: set as an output', 'DIO4: in use on the board']);
  assert.deepEqual(unavailableText('DIO', ['x', 'x']), ['All DIO: x']);
});

test('INV-012: each refusal has one question or one step, and only a running stream can be stopped', () => {
  const reasons: Refusal[] = [
    'recording to SD card', 'streaming over WiFi', 'stream in progress', 'another model', 'firmware too old', 'SD logging still on',
    'port in use', 'no answer', 'blocked by a setting',
  ];
  const texts = reasons.map((reason) => refusalText(new RefusalError(reason, 'Nyquist 3')));
  assert.equal(new Set(texts.map(({ title }) => title)).size, reasons.length);
  for (const [i, { answers }] of texts.entries()) {
    const { canStop } = new RefusalError(reasons[i]);
    assert.deepEqual([canStop, answers.length, answers[0]], [i < 3, i < 3 ? 2 : 1, i < 3 ? 'Leave it alone' : 'Close'], reasons[i]);
  }
  // Another setting, SerialAllowUsbDevicesForUrls, sounds right too. But the prompt of the browser stays blocked with it.
  assert.match(texts[8].text, /add https:\/\/live\.daqifi\.com to the setting SerialAskForUrls/);
  assert.match(texts[8].link!.href, /\/serial-ask-for-urls\/$/);
});

test('durations', () => {
  assert.deepEqual([0, 59.9, 60, 3599, 3600, 36_061].map(duration), ['0:00', '0:59', '1:00', '59:59', '1:00:00', '10:01:01']);
});
