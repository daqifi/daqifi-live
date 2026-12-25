import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import { test } from 'node:test';
import { type BoardState, SimulatedBoard } from '../src/sim/board.ts';

/** Runs bench/try-board.ts on a pseudo-terminal with the simulated board behind it. */
async function tryBoard(state: BoardState | SimulatedBoard, args: string[] = [], lose?: RegExp, unplugAfterMs = Infinity): Promise<{ board: SimulatedBoard; code: number; output: string; received: string[] }> {
  const board = state instanceof SimulatedBoard ? state : new SimulatedBoard(state);
  const port = spawn('python3', [new URL('pseudo-port.py', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'pipe'] });
  const received: string[] = [];
  port.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    received.push(text);
    if (!lose?.test(text)) board.receive(chunk);
  });
  let unplugAt = Infinity;
  const pump = setInterval(() => {
    if (board.streaming && unplugAt === Infinity) unplugAt = performance.now() + unplugAfterMs;
    if (performance.now() >= unplugAt) port.kill();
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
  return { board, code, output, received };
}
/** The files that a run has saved. It takes them away again. */
function saved(output: string): Record<string, Buffer> {
  return Object.fromEntries([...output.matchAll(/bench\/results\/(board-[\w-]+)\.(json|bin)/g)].map(([, name, kind]) => {
    const file = new URL(`../bench/results/${name}.${kind}`, import.meta.url);
    const bytes = readFileSync(file);
    rmSync(file);
    return [kind, bytes];
  }));
}

test('the script for a real board passes every check on the simulated one, and leaves it as it was', async () => {
  const { board, code, output } = await tryBoard({ mask: 0x21, digitalPort: true, monitoring: false }, ['--seconds', '1']);
  assert.equal(code, 0, output);
  assert.equal(output.match(/^PASS/gm)?.length, 13, output);
  assert.match(output, /13 of 13 checks passed\.\n$/);
  // The samples file is meant for a pull request, and the reply with the highest rate has the serial number.
  const { json, bin } = saved(output);
  assert.ok(bin.length > 10_000);
  for (const bytes of [json, bin]) assert.equal(/d0d0000000000001/i.test(bytes.toString('latin1')), false);
  assert.deepEqual(
    [board.settings, board.streaming],
    [{ mask: 0x21, digitalPort: true, monitoring: false, format: 0, target: 0, power: 1, echo: 1 }, false],
  );
});

test('INV-054: with permission, the script passes on a board whose stream goes to the SD card', async () => {
  const board = new SimulatedBoard({ sdLogging: true });
  board.target = 2;
  const { code, output } = await tryBoard(board, ['--seconds', '1', '--allow-sd-off']);
  saved(output);
  assert.match(output, /13 of 13 checks passed\.\n$/, output);
  assert.deepEqual([code, board.sdLogging, board.target], [0, false, 0]);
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

test('INV-010, INV-043: without every setting of the board, the script changes none', async () => {
  const { board, code, output, received } = await tryBoard({ mask: 0x21, digitalPort: true }, [], /^ENAble:VOLTage:DC\?/);
  assert.match(output, /FAIL {2}the board gives all its settings: ENAble:VOLTage:DC\?/);
  assert.deepEqual([code, board.mask, received.every((line) => line.includes('?'))], [1, 0x21, true]);
});

test('INV-046: after an unplug in the middle, the script says what to do and keeps what it has', async () => {
  // Halfway through the first recording, the only one that is kept. A busy computer has its first samples by then too.
  const { code, output } = await tryBoard({}, ['--seconds', '3'], undefined, 1500);
  assert.doesNotMatch(output, /4 analog inputs and 1 digital line/); // it did not run to its end
  assert.match(output, /^STOP {2}The board was unplugged or restarted\. Restart the board, .* run the script again\.$/m, output);
  assert.match(output, /The test did not run to its end\.\n$/);
  assert.doesNotMatch(output, /\n\s+at /);
  assert.deepEqual([code, Object.keys(saved(output))], [1, ['json', 'bin']]);
});

/** A board that takes one line and gives nothing from then on. */
function silentAfter(state: BoardState, line: RegExp): SimulatedBoard {
  const board = new SimulatedBoard(state);
  let silent = false;
  const { receive, read } = board;
  board.receive = (chunk) => {
    if (silent) return;
    silent = line.test(chunk.toString()) && (board.streaming || !/Stop/.test(line.source));
    receive.call(board, chunk);
  };
  board.read = (bytes) => (silent ? (read.call(board, bytes), new Uint8Array(0)) : read.call(board, bytes));
  return board;
}

test('INV-044: when the board falls silent, the script says to restart it', async () => {
  const { code, output } = await tryBoard(silentAfter({}, /StopStreamData/), ['--seconds', '1']);
  saved(output);
  assert.match(output, /^STOP {2}The board did not confirm the stop\..* Restart the board, then run the script again\.$/m, output);
  assert.match(output, /^FAIL {2}the board has the settings from before: the board gave no answer for the inputs, .*the command echo\. Restart the board\.$/m);
  assert.equal(code, 1);
});

test('INV-044: when the board falls silent while its settings come back, the script says so', async () => {
  const { code, output } = await tryBoard(silentAfter({ mask: 33 }, /ENAble:VOLTage:DC 33/), ['--seconds', '1']);
  saved(output);
  assert.match(output, /^FAIL {2}the board has the settings from before: the board gave no answer for the inputs, .*the command echo\. Restart the board\.$/m, output);
  assert.doesNotMatch(output, /undefined/);
  assert.equal(code, 1);
});

test('without a port, the script says so', async () => {
  const script = spawn(process.execPath, [new URL('../bench/try-board.ts', import.meta.url).pathname, '/dev/cu.no-such-board']);
  let output = '';
  script.stdout.on('data', (chunk: Buffer) => (output += chunk));
  const [code] = await once(script, 'exit') as [number];
  assert.deepEqual([code, output], [1, 'STOP  There is no port /dev/cu.no-such-board. Check the cable, look for the name again and run the script again.\nThe test did not run to its end.\n']);
});

test('without the name of a port, the script lists the ports and opens none', async () => {
  const script = spawn(process.execPath, [new URL('../bench/try-board.ts', import.meta.url).pathname]);
  let output = '';
  script.stdout.on('data', (chunk: Buffer) => (output += chunk));
  await once(script, 'exit');
  assert.match(output, /^(There is no board\. .*|Run the line of your board:(\nnpm run try-board -- \/dev\/\S+)+)\n$/);
});
