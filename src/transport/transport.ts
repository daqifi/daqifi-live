/**
 * A two-way byte link to a board. The page knows only this: whether the bytes come over USB or from
 * the simulated board makes no difference to anything above it.
 */
export interface Transport {
  readonly kind: 'usb' | 'simulated';
  /** Opens the link. `onData` gets every chunk, in order; `onClosed` runs once, when the link is gone. */
  open(events: TransportEvents): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export interface TransportEvents {
  onData(chunk: Uint8Array): void;
  /** `reason` is null after a call to `close()`, or says why the link was lost. */
  onClosed(reason: string | null): void;
}

/** Something the user can act on: show the message as it is. */
export class TransportError extends Error {
  override readonly name = 'TransportError';
}

/**
 * How much the browser may hold for this page while it is busy: about 5 seconds at the board's highest
 * USB rate (205 KB/s). The default is 255 bytes, which is too small for any stream.
 */
export const RECEIVE_BUFFER_BYTES = 1024 * 1024;
