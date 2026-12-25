import { USB_PRODUCT_ID, USB_VENDOR_ID } from '../protocol/scpi.ts';
import { RefusalError } from '../session/refusal.ts';
import { RECEIVE_BUFFER_BYTES, type Transport, TransportError, type TransportEvents } from './transport.ts';

/** The part of the Web Serial API that this page uses. The DOM library of TypeScript has no types for it. */
export interface SerialPortLike extends EventTarget {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean }): Promise<void>;
  close(): Promise<void>;
}
export interface SerialLike {
  requestPort(options: { filters: { usbVendorId: number; usbProductId?: number }[] }): Promise<SerialPortLike>;
}

export const UNPLUGGED = 'The board was unplugged or restarted.';
const LOST = 'The connection to the board was lost.';

/**
 * A browser whose setting blocks serial devices opens no prompt, and gives the same error as a prompt that
 * the person closed. Only the time tells the two apart. In a test, Chrome took 8 ms. No person is that fast.
 */
const NO_PROMPT_MS = 200;
const CLOSE_MS = 1000;
/** Reading what a board sent before it was unplugged. The browser holds 5 seconds of samples at most. */
const DRAIN_MS = 3000;

const isError = (error: unknown, name: string): boolean => error instanceof DOMException && error.name === name;

/** Opens the prompt of the browser with only DAQiFi boards in it. It needs a click. Null = the person closed it. */
export async function pickPort(serial: SerialLike): Promise<SerialPortLike | null> {
  const from = performance.now();
  try {
    return await serial.requestPort({ filters: [{ usbVendorId: USB_VENDOR_ID, usbProductId: USB_PRODUCT_ID }] });
  } catch (error) {
    if (isError(error, 'SecurityError')) throw new RefusalError('blocked by a setting');
    if (!isError(error, 'NotFoundError')) throw error;
    if (performance.now() - from < NO_PROMPT_MS) throw new RefusalError('blocked by a setting');
    return null;
  }
}

/** A board on USB, which the browser sees as a serial port. */
export class WebSerialTransport implements Transport {
  readonly kind = 'usb';
  private readonly port: SerialPortLike;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  /** Runs until the browser has no more data for this page. */
  private reading: Promise<void> | null = null;
  private closing: Promise<void> | null = null;
  private lost = false;
  private events: TransportEvents | null = null;

  constructor(port: SerialPortLike) {
    this.port = port;
  }

  async open(events: TransportEvents): Promise<void> {
    try {
      // USB has no baud rate, but the browser asks for one.
      await this.port.open({ baudRate: 115_200, bufferSize: RECEIVE_BUFFER_BYTES });
    } catch (error) {
      if (isError(error, 'NetworkError') || isError(error, 'InvalidStateError')) throw new RefusalError('port in use');
      throw error;
    }
    this.port.addEventListener('disconnect', this.onDisconnect);
    try {
      await this.port.setSignals({ dataTerminalReady: true }); // the board sends nothing without it
    } catch {
      await this.end(null);
      throw new RefusalError('no answer');
    }
    if (!this.port.writable) { // unplugged in this moment
      await this.end(null);
      throw new TransportError(UNPLUGGED);
    }
    this.events = events;
    this.writer = this.port.writable.getWriter();
    this.reading = this.read(events);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new TransportError(this.lost ? LOST : 'The board is not connected.');
    try {
      await this.writer.write(data);
    } catch (error) {
      if (this.closing || error instanceof DOMException) throw new TransportError(LOST);
      throw error;
    }
  }

  close(): Promise<void> {
    return this.end(null);
  }

  /** The browser can still hold samples from before. It gives them to the reader, and then the error. */
  private readonly onDisconnect = (): void => {
    void within(DRAIN_MS, this.reading ?? undefined).then(() => this.end(UNPLUGGED));
  };

  private async read(events: TransportEvents): Promise<void> {
    let reason = LOST;
    // After an error that is not fatal, such as an overrun, `readable` is a new stream.
    while (this.port.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          events.onData(value);
        }
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        if (error.name === 'NetworkError') {
          reason = UNPLUGGED;
          break;
        }
        events.onCut();
      } finally {
        this.reader.releaseLock();
        this.reader = null;
      }
    }
    void this.end(reason);
  }

  /** The first caller gives the reason. */
  private end(reason: string | null): Promise<void> {
    this.lost ||= this.closing === null && reason !== null;
    this.closing ??= this.letGo().then(() => this.events?.onClosed(reason));
    return this.closing;
  }

  private async letGo(): Promise<void> {
    this.port.removeEventListener('disconnect', this.onDisconnect);
    const { reader, writer } = this;
    this.writer = null;
    // The browser closes a port only when both of its streams are free. A write can still wait for the board.
    await within(CLOSE_MS, reader?.cancel());
    await within(CLOSE_MS, writer?.abort());
    writer?.releaseLock();
    await within(CLOSE_MS, this.port.close());
  }
}

/** Waits for a step of the end, but not for ever. What it fails with does not matter then. */
function within(ms: number, step: Promise<unknown> | undefined): Promise<unknown> {
  return Promise.race([step?.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
}
