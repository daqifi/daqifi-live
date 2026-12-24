import { TransportError } from '../transport/transport.ts';

/** Why the page did not connect. Each has its own text and next step on the page. */
export type Refusal =
  | 'recording to SD card' | 'streaming over WiFi' | 'stream in progress'
  | 'another model' | 'firmware too old' | 'SD logging still on'
  | 'port in use' | 'no answer' | 'blocked by a setting';

export class RefusalError extends TransportError {
  readonly reason: Refusal;
  /** The model or the firmware version that was found, if the reason is about one. */
  readonly found: string;

  constructor(reason: Refusal, found = '') {
    super(`The page did not connect: ${reason}.`);
    this.reason = reason;
    this.found = found;
  }

  /** The person can allow the page to end what the board does now. */
  get canStop(): boolean {
    return this.reason === 'recording to SD card' || this.reason === 'streaming over WiFi' || this.reason === 'stream in progress';
  }
}
