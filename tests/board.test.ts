import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameDecoder } from '../src/protocol/frames.ts';
import { headerMatches, maxRateHz, SimulatedBoard } from '../src/sim/board.ts';
import { analogSignals, digitalSignals } from '../src/sim/signals.ts';

const send = (board: SimulatedBoard, ...commands: string[]): void => {
  for (const command of commands) board.receive(new TextEncoder().encode(`${command}\r\n`));
};
const readText = (board: SimulatedBoard): string => new TextDecoder().decode(board.read(65536));

test('the simulated rate limit gives the figures that a real board reported', () => {
  // Daqifi.Core's capture of a Nyquist 1 with one dedicated and two shared inputs, and the bench test.
  assert.equal(maxRateHz(0b1_0011, true), 6924);
  assert.equal(maxRateHz(0xffff, false), 4921);
  assert.equal(maxRateHz(0, true), 0);
});

test('digital lines change the limit only when they are alone, as in the firmware source', () => {
  assert.equal(maxRateHz(0xffff, false, true), 4921);
  assert.equal(maxRateHz(0, false, true), 16_000);
  assert.equal(maxRateHz(0, true, true), 8788);
});

test('a board that nobody reads fills its buffers, then drops and counts', () => {
  const board = new SimulatedBoard();
  board.run(0);
  send(board, 'SYST:ECHO -1', 'CONF:ADC:OBD 0', 'ENA:VOLT:DC 65535', 'SYST:StartStreamData 4921');
  board.run(300);
  assert.equal(board.droppedSamples, 0);
  board.run(2000);
  assert.ok(board.droppedSamples > 5000);
});

test('the digital port streams all lines or none, with the inputs marked as 1', () => {
  const seen: { count: number; digital: number | null }[] = [];
  const decoder = new FrameDecoder({
    sample: (s) => seen.push({ count: s.count, digital: s.hasDigital ? s.digital : null }) > 0,
    damaged: () => assert.fail(), status: () => assert.fail(),
  });
  decoder.reset('samples');
  const board = new SimulatedBoard({ outputs: 1 << 14 });
  board.run(0);
  send(board, 'SYST:ECHO -1', 'ENA:VOLT:DC 1');
  readText(board); // the echo of the first command
  for (const port of [0, 1]) {
    send(board, `DIO:PORt:ENAble ${port}`, 'SYST:StartStreamData 100');
    board.run(100 + port * 1000);
    send(board, 'SYST:StopStreamData');
    decoder.push(board.read(65536));
    board.run(1000);
  }
  assert.ok(seen.length > 10);
  const [without, withPort] = [seen.filter((s) => s.digital === null), seen.filter((s) => s.digital !== null)];
  assert.ok(without.length > 5 && withPort.length > 5);
  assert.ok(withPort.every((s) => s.count === 1 && (s.digital! & 0xc000) === 0), 'an output reads as low');
});

test('the direction of a line, and the error for a line that is in use', () => {
  const board = new SimulatedBoard({ outputs: 0b10, owned: 0b100 });
  send(board, 'SYST:ECHO -1');
  readText(board);
  send(board, 'DIO:PORt:DIRection? 0', 'DIO:PORt:DIRection? 1', 'DIO:PORt:DIRection? 2', 'SYST:ERR?');
  assert.equal(readText(board), '0\r\n1\r\n**ERROR: -200, "Execution error"\r\n-200,"Execution error"\r\n');
});

test('settings are refused during a stream', () => {
  const board = new SimulatedBoard();
  board.run(0);
  send(board, 'SYST:ECHO -1', 'SYST:StartStreamData 1', 'DIO:PORt:ENAble 1', 'SYST:StopStreamData');
  readText(board);
  send(board, 'SYST:ERR?');
  assert.equal(readText(board), '-221,"Settings conflict"\r\n');
  assert.equal(board.digitalPort, false);
});

test('SCPI headers match in the long and the short form only', () => {
  assert.ok(headerMatches('SYSTem:STReam:FORmat', 'syst:str:for'));
  assert.ok(headerMatches('SYSTem:STReam:FORmat', 'SYSTEM:STREAM:FORMAT'));
  assert.ok(!headerMatches('SYSTem:STReam:FORmat', 'SYSTE:STR:FOR'));
  assert.ok(!headerMatches('SYSTem:STReam:FORmat?', 'SYST:STR:FOR'));
});

test('every input of the demo has a signal', () => {
  assert.deepEqual([analogSignals.length, digitalSignals.length], [16, 16]);
});
