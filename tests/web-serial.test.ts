import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { RefusalError } from '../src/session/refusal.ts';
import { pickPort, type SerialPortLike, UNPLUGGED, WebSerialTransport } from '../src/transport/web-serial.ts';

const fault = (name: string): DOMException => new DOMException('', name);

/** A port as the browser gives it: it closes only when nobody holds its streams. */
class Port extends EventTarget implements SerialPortLike {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  readonly calls: string[] = [];
  readonly written: number[] = [];
  openFault: DOMException | null = null;
  signalFault: DOMException | null = null;
  /** The board takes nothing. */
  stuck = false;
  source!: ReadableStreamDefaultController<Uint8Array>;

  async open(options: object): Promise<void> {
    if (this.openFault) throw this.openFault;
    this.calls.push(`open ${JSON.stringify(options)}`);
    this.refill();
    this.writable = new WritableStream({
      write: (chunk) => (this.stuck ? new Promise(() => {}) : void this.written.push(...chunk)),
    });
  }
  refill(): void {
    this.readable = new ReadableStream({ start: (source) => void (this.source = source) });
  }
  async setSignals(signals: object): Promise<void> {
    if (this.signalFault) throw this.signalFault;
    this.calls.push(`signals ${JSON.stringify(signals)}`);
  }
  async close(): Promise<void> {
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('locked');
    this.calls.push('close');
  }
}
async function opened(port = new Port()) {
  const data: number[] = [];
  const closed: (string | null)[] = [];
  const cuts: number[] = [];
  const transport = new WebSerialTransport(port);
  await transport.open({ onData: (chunk) => data.push(...chunk), onCut: () => cuts.push(data.length), onClosed: (reason) => closed.push(reason) });
  return { port, transport, data, cuts, closed };
}
const reason = (wanted: string) => (error: unknown): boolean => error instanceof RefusalError && error.reason === wanted;

test('INV-006: the prompt shows DAQiFi boards only, and the page gets the one that the person chose', async () => {
  const port = new Port();
  const asked: unknown[] = [];
  // It has nothing but the prompt, so a page that looks for other ports fails here.
  const picked = await pickPort({ requestPort: async (options) => (asked.push(options), port) });
  assert.equal(picked, port);
  assert.deepEqual(asked, [{ filters: [{ usbVendorId: 0x04d8, usbProductId: 0xf794 }] }]);
  assert.deepEqual(port.calls, []);
});

test('INV-013: a closed prompt is no error, and a prompt that never opened is a blocked setting', async () => {
  assert.equal(await pickPort({ requestPort: () => sleep(300).then(() => Promise.reject(fault('NotFoundError'))) }), null);
  await assert.rejects(pickPort({ requestPort: () => Promise.reject(fault('NotFoundError')) }), reason('blocked by a setting'));
  await assert.rejects(pickPort({ requestPort: () => Promise.reject(fault('SecurityError')) }), reason('blocked by a setting'));
});

test('the port opens with a buffer of 1 MiB and with DTR, and carries bytes both ways', async () => {
  const { port, transport, data, closed } = await opened();
  assert.deepEqual(port.calls, ['open {"baudRate":115200,"bufferSize":1048576}', 'signals {"dataTerminalReady":true}']);
  await transport.write(Uint8Array.of(1, 2));
  port.source.enqueue(Uint8Array.of(3, 4));
  await sleep(5);
  assert.deepEqual([port.written, data], [[1, 2], [3, 4]]);
  await transport.close();
  await transport.close();
  assert.deepEqual([port.calls.at(-1), closed], ['close', [null]]);
  await assert.rejects(transport.write(Uint8Array.of(5)), /not connected/);
});

test('a port that another program holds is refused with that reason', async () => {
  for (const name of ['NetworkError', 'InvalidStateError']) {
    const port = new Port();
    port.openFault = fault(name);
    await assert.rejects(opened(port), reason('port in use'));
  }
});

test('INV-011: a port that opens and then fails is released', async () => {
  const port = new Port();
  port.signalFault = fault('NetworkError');
  await assert.rejects(opened(port), reason('no answer'));
  assert.equal(port.calls.at(-1), 'close');
});

test('INV-025: an overrun of the buffer does not end the connection, and its place is known', async () => {
  const { port, transport, data, cuts, closed } = await opened();
  const { source } = port;
  source.enqueue(Uint8Array.of(5));
  await sleep(5);
  port.refill();
  source.error(fault('BufferOverrunError'));
  await sleep(5);
  port.source.enqueue(Uint8Array.of(7));
  await sleep(5);
  assert.deepEqual([data, cuts, closed], [[5, 7], [1], []]);
  await transport.close();
});

test('INV-046: a board that is unplugged while the port opens is reported as unplugged', async () => {
  const port = new Port();
  port.setSignals = async () => {
    port.readable = port.writable = null;
  };
  await assert.rejects(opened(port), { message: UNPLUGGED });
  assert.equal(port.calls.at(-1), 'close');
});

test('INV-046: an unplugged board is reported once, whichever sign of it comes first', async () => {
  for (const order of ['event', 'read']) {
    const { port, closed } = await opened();
    const signs = [() => port.dispatchEvent(new Event('disconnect')), () => port.source.error(fault('NetworkError'))];
    for (const sign of order === 'event' ? signs : signs.reverse()) {
      sign();
      await sleep(5);
    }
    assert.deepEqual([closed, port.calls.at(-1)], [[UNPLUGGED], 'close']);
  }
});

test('INV-044: a board that takes nothing more does not keep the port', async () => {
  const { port, transport, closed } = await opened();
  port.stuck = true;
  void transport.write(Uint8Array.of(1)).catch(() => {});
  const from = performance.now();
  await transport.close();
  assert.ok(performance.now() - from < 3500);
  assert.deepEqual([port.calls.at(-1), closed], ['close', [null]]);
});
