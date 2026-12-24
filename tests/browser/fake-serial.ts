import { type BoardState, SimulatedBoard } from '../../src/sim/board.ts';
import type { SerialLike, SerialPortLike } from '../../src/transport/web-serial.ts';

/** Web Serial with a simulated board behind it, for a page in a test. `window.serialSetup` says what it is like. */
interface Setup extends BoardState {
  /** What happens at the prompt of the browser. */
  prompt?: 'choose' | 'cancel' | 'blocked';
  heldByAnotherProgram?: boolean;
}

class FakePort extends EventTarget implements SerialPortLike {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  isOpen = false;
  /** Set to take nothing more from the page. */
  stuck = false;
  board: SimulatedBoard;
  readonly setup: Setup;
  private source!: ReadableStreamDefaultController<Uint8Array>;
  private timer = 0;

  constructor(setup: Setup) {
    super();
    this.setup = setup;
    this.board = new SimulatedBoard(setup);
    setInterval(() => this.board.run(performance.now()), 5);
  }

  async open(): Promise<void> {
    if (this.setup.heldByAnotherProgram) throw new DOMException('Failed to open serial port.', 'NetworkError');
    this.isOpen = true;
    this.readable = new ReadableStream({ start: (source) => void (this.source = source), cancel: () => clearInterval(this.timer) });
    this.writable = new WritableStream({ write: (chunk) => (this.stuck ? new Promise(() => {}) : this.board.receive(chunk)) });
    this.timer = window.setInterval(() => {
      while (this.board.available > 0) this.source.enqueue(this.board.read(4096));
    }, 5);
  }
  async setSignals(): Promise<void> {}
  async close(): Promise<void> {
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('The port has a stream that is locked.');
    clearInterval(this.timer);
    this.readable = this.writable = null;
    this.isOpen = false;
  }

  /** The board loses its power. What is plugged in again is a board that has just started. */
  unplug(): void {
    clearInterval(this.timer);
    const { source } = this;
    this.readable = null;
    source.error(new DOMException('The device has been lost.', 'NetworkError'));
    this.dispatchEvent(new Event('disconnect'));
    this.board = new SimulatedBoard();
  }
}

const setup: Setup = (window as unknown as { serialSetup?: Setup }).serialSetup ?? {};
const port = new FakePort(setup);
const serial: SerialLike = {
  async requestPort() {
    if (setup.prompt === 'choose' || setup.prompt === undefined) return port;
    if (setup.prompt === 'cancel') await new Promise((resolve) => setTimeout(resolve, 300));
    throw new DOMException('No port selected by the user.', 'NotFoundError');
  },
};
Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
Object.assign(window, { port });
