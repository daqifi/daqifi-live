import type { ToBoard, FromBoard, Wiring } from './board-worker.ts';
import type { Transport, TransportEvents } from './transport.ts';

/**
 * The simulated board behind the same interface. It runs in a worker with its own clock, so a busy page
 * makes it fall behind and drop samples exactly as it would make a real board do.
 */
export class SimulatedTransport implements Transport {
  readonly kind = 'simulated';
  private readonly worker: Worker;
  private events: TransportEvents | null = null;

  constructor(worker: Worker) {
    this.worker = worker;
  }

  async open(events: TransportEvents): Promise<void> {
    this.events = events;
    this.worker.onmessage = ({ data }: MessageEvent<FromBoard>) => {
      this.post({ type: 'read', bytes: data.byteLength });
      events.onData(new Uint8Array(data));
    };
    this.post({ type: 'open' });
  }

  /** Puts the circuit of a lesson on the inputs. It works during a recording too, as on a breadboard. */
  wire(wiring: Wiring): void {
    this.post({ type: 'wire', wiring });
  }

  async write(data: Uint8Array): Promise<void> {
    this.post({ type: 'write', data });
  }

  async close(): Promise<void> {
    this.worker.terminate();
    this.events?.onClosed(null);
    this.events = null;
  }

  private post(message: ToBoard): void {
    this.worker.postMessage(message);
  }
}
