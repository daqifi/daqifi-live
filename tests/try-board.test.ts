import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { type BoardState, SimulatedBoard } from '../src/sim/board.ts';

/** Runs bench/try-board.ts on a pseudo-terminal with the simulated board behind it. */
async function tryBoard(state: BoardState, ...args: string[]): Promise<{ board: SimulatedBoard; code: number; output: string }> {
  const board = new SimulatedBoard(state);
  const port = spawn('python3', [new URL('pseudo-port.py', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'pipe'] });
  port.stdout.on('data', (chunk: Buffer) => board.receive(chunk));
  const pump = setInterval(() => {
    board.run(performance.now());
    while (board.available > 0 && port.stdin.writableLength < 65_536) port.stdin.write(board.read(4096));
  }, 5);
  const [name] = await once(port.stderr, 'data') as [Buffer];
  const script: ChildProcess = spawn(process.execPath, [new URL('../bench/try-board.ts', import.meta.url).pathname, name.toString().trim(), ...args]);
  let output = '';
  for (const stream of [script.stdout!, script.stderr!]) stream.on('data', (chunk: Buffer) => (output += chunk));
  const [code] = await once(script, 'exit') as [number];
  clearInterval(pump);
  port.kill();
  return { board, code, output };
}

test('the script for a real board passes every check on the simulated one, and leaves it as it was', async () => {
  const { board, code, output } = await tryBoard({ mask: 0x21, digitalPort: true, monitoring: false }, '--seconds', '1');
  assert.equal(code, 0, output);
  assert.equal(output.match(/^PASS/gm)?.length, 12, output);
  assert.deepEqual(
    [board.settings, board.streaming],
    [{ mask: 0x21, digitalPort: true, monitoring: false, format: 0, target: 0, power: 1, echo: 1 }, false],
  );
});

test('INV-009: the script changes nothing on a board that is at work', async () => {
  for (const [state, wanted] of [
    [{ stream: 'usb', mask: 0xffff }, /streaming/], [{ stream: 'sd', sdLogging: true }, /streaming/], [{ sdLogging: true }, /SD logging is on/],
  ] as const) {
    const { board, code, output } = await tryBoard(state);
    assert.match(output, wanted);
    assert.deepEqual([code, board.streaming, board.sdLogging, board.settings.echo], [1, 'stream' in state, 'sdLogging' in state, 1], output);
  }
});
