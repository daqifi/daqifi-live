import { type BoardState, SimulatedBoard } from '../src/sim/board.ts';
import type { Transport, TransportEvents } from '../src/transport/transport.ts';

/** The simulated board on a link that a test can slow down, cut and make forgetful. */
export class TestLink implements Transport {
  readonly kind: 'usb' | 'simulated';
  readonly board: SimulatedBoard;
  /** The commands that the page sent, in order. */
  readonly sent: string[] = [];
  /** How long the board takes to answer. */
  latencyMs = 0;
  /** Commands that never reach the board. */
  lose: { test(command: string): boolean } | null = null;
  /** The next bytes from the board that never reach the page. */
  bytesToLose = 0;
  /** The browser loses all but this many bytes of the next chunk, and one more chunk, and says so. */
  cutInside: number | null = null;
  /** Keeps the bytes from the board waiting. */
  hold = false;
  /** The transport takes nothing more, as when the board has stopped reading. */
  stuck: boolean | RegExp = false;
  /** The board gets these commands at once, but the transport reports it this much later. */
  slowReport: { commands: RegExp; ms: number } | null = null;
  /** Whether the page has let go of the link. */
  closed = false;
  /** Changes the reply with the counts of the board on its way to the page. */
  garble: ((text: string) => string) | null = null;
  private events: TransportEvents | null = null;
  private pumpedAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  /** With a board that exists already, this is a second connection to it. */
  constructor(board: BoardState | SimulatedBoard = {}, kind: 'usb' | 'simulated' = 'usb') {
    this.board = board instanceof SimulatedBoard ? board : new SimulatedBoard(board);
    this.kind = kind;
  }

  async open(events: TransportEvents): Promise<void> {
    this.events = events;
    this.pumpedAt = performance.now();
    this.timer = setInterval(() => this.pump(), 2);
  }

  /** Runs `action` once, right before the page sends such a command. */
  before(command: RegExp, action: () => unknown): void {
    this.first = { command, action };
  }
  private first: { command: RegExp; action: () => unknown } | null = null;

  async write(data: Uint8Array): Promise<void> {
    const text = new TextDecoder().decode(data);
    if (this.first?.command.test(text)) {
      const { action } = this.first;
      this.first = null;
      await action();
    }
    if (this.stuck === true || (this.stuck && this.stuck.test(text))) return new Promise(() => {});
    const commands = text.split('\r\n').filter((line) => line !== '');
    this.sent.push(...commands);
    setTimeout(() => {
      this.pump();
      for (const command of commands) if (!this.lose?.test(command)) this.board.receive(new TextEncoder().encode(`${command}\r\n`));
    }, this.latencyMs);
    if (this.slowReport?.commands.test(text)) await new Promise((resolve) => setTimeout(resolve, this.slowReport!.ms));
  }

  async close(): Promise<void> {
    this.cut(null);
  }

  cut(reason: string | null): void {
    clearInterval(this.timer);
    this.closed = true;
    this.events?.onClosed(reason);
    this.events = null;
  }

  /**
   * Moves the board on in short steps and reads after each. Without them, a computer that is busy with
   * something else would fill the buffers of the board, and a test would see a loss that nobody made.
   */
  private pump(): void {
    const now = performance.now();
    for (let at = Math.min(now, this.pumpedAt + 20); ; at = Math.min(now, at + 20)) {
      this.board.run(at);
      this.read();
      if (at === now) break;
    }
    this.pumpedAt = now;
  }

  private read(): void {
    while (this.board.available > 0 && !this.hold) {
      const chunk = this.board.read(4096);
      if (this.cutInside !== null && this.board.streaming) {
        this.events?.onData(chunk.slice(0, this.cutInside));
        this.events?.onCut();
        this.cutInside = null;
        continue;
      }
      const lost = Math.min(this.bytesToLose, chunk.length);
      this.bytesToLose -= lost;
      const text = this.garble && new TextDecoder().decode(chunk);
      // Only the reply with the counts is text for sure. Samples stay as they are.
      const rest = text?.match(/Samples=|current_max_rate_hz/) ? new TextEncoder().encode(this.garble!(text)) : chunk.subarray(lost);
      if (rest.length > 0) this.events?.onData(rest);
    }
  }
}
