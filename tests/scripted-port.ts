import type { SerialPortLike } from '../src/transport/web-serial.ts';

/** One line that the page must send, and the bytes that the board then sends. */
export interface Step {
  page: string;
  board: string | Uint8Array;
}

/**
 * A port that follows a script. The page has to send exactly the lines of the script, in that order. The first
 * line that is different gets no answer and is kept in `unexpected`.
 */
export class ScriptedPort extends EventTarget implements SerialPortLike {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  unexpected: string | null = null;
  /** Runs after each step, for a cable that comes loose there. */
  afterStep: ((done: Step) => void) | null = null;
  private readonly steps: Step[];
  /** The board's bytes arrive in pieces of this size. */
  private readonly pieceBytes: number;
  /** What the browser has received and the page has not read. */
  private readonly waiting: Uint8Array[] = [];
  private lost = false;
  private wake: (() => void) | null = null;
  private line = '';

  constructor(steps: Step[], pieceBytes = 64) {
    super();
    this.steps = [...steps];
    this.pieceBytes = pieceBytes;
  }

  get left(): number {
    return this.steps.length;
  }

  async open(): Promise<void> {
    // The browser hands over all that it has received before it reports the loss.
    this.readable = new ReadableStream({
      pull: async (source) => {
        while (this.waiting.length === 0 && !this.lost) await new Promise<void>((resolve) => (this.wake = resolve));
        const piece = this.waiting.shift();
        if (piece) return source.enqueue(piece);
        this.readable = null;
        source.error(new DOMException('The device has been lost.', 'NetworkError'));
      },
    }, { highWaterMark: 0 });
    this.writable = new WritableStream({ write: (chunk) => this.receive(new TextDecoder().decode(chunk)) });
  }
  async setSignals(): Promise<void> {}
  async close(): Promise<void> {
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('locked');
    this.readable = this.writable = null;
  }

  unplug(): void {
    this.lost = true;
    this.wake?.();
    this.dispatchEvent(new Event('disconnect'));
  }

  private receive(text: string): void {
    this.line += text;
    for (let end = this.line.indexOf('\r\n'); end >= 0; end = this.line.indexOf('\r\n')) {
      const line = this.line.slice(0, end);
      this.line = this.line.slice(end + 2);
      if (this.unexpected !== null || this.lost) return;
      if (this.steps[0]?.page !== line) {
        this.unexpected = line;
        return;
      }
      const step = this.steps.shift()!;
      const bytes = typeof step.board === 'string' ? new TextEncoder().encode(step.board) : step.board;
      for (let at = 0; at < bytes.length; at += this.pieceBytes) this.waiting.push(bytes.slice(at, at + this.pieceBytes));
      this.wake?.();
      this.afterStep?.(step);
    }
  }
}
