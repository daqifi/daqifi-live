import { execFileSync } from 'node:child_process';
import { closeSync, constants, openSync } from 'node:fs';
import { ReadStream, WriteStream } from 'node:tty';
import { RefusalError } from '../src/session/refusal.ts';
import { type Transport, TransportError, type TransportEvents } from '../src/transport/transport.ts';

/** A board on a serial port of macOS or Linux, without a browser. Opening the port raises DTR. */
export class TtyTransport implements Transport {
  readonly kind = 'usb';
  /** Every byte from the board, for a check that wants to keep them. */
  onBytes: ((chunk: Uint8Array) => void) | null = null;
  readonly sent: string[] = [];
  private readonly path: string;
  private input: ReadStream | null = null;
  private output: WriteStream | null = null;
  private events: TransportEvents | null = null;

  constructor(path: string) {
    this.path = path;
  }

  async open(events: TransportEvents): Promise<void> {
    let fd: number;
    try {
      fd = openSync(this.path, constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EBUSY') throw new RefusalError('port in use');
      throw error;
    }
    try {
      execFileSync('stty', ['raw', '-echo'], { stdio: [fd, 'ignore', 'inherit'] }); // else the system changes some bytes
      this.input = new ReadStream(fd);
      this.output = new WriteStream(fd);
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    this.events = events;
    this.input.on('data', (chunk: Buffer) => {
      this.onBytes?.(chunk);
      this.events?.onData(chunk);
    });
    for (const stream of [this.input, this.output]) {
      stream.on('error', () => this.end('The board was unplugged or restarted.'));
      stream.on('close', () => this.end('The board was unplugged or restarted.'));
    }
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.output) throw new TransportError('The board is not connected.');
    this.sent.push(...new TextDecoder().decode(data).split('\r\n').filter((line) => line !== ''));
    await new Promise<void>((resolve, reject) => this.output!.write(data, (error) => (error ? reject(new TransportError(error.message)) : resolve())));
  }

  async close(): Promise<void> {
    this.end(null);
  }

  private end(reason: string | null): void {
    const { input, output, events } = this;
    this.input = this.output = this.events = null;
    input?.destroy();
    output?.destroy();
    events?.onClosed(reason);
  }
}
