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
  /** Bytes were lost here: what comes next does not belong to what came before. */
  onCut(): void;
  /** `reason` is null after a call to `close()`, or says why the link was lost. */
  onClosed(reason: string | null): void;
}

/** Something the user can act on: show the message as it is. */
export class TransportError extends Error {
  override readonly name = 'TransportError';
  /** What is different on the board, if the page had to let go of it because of this error. */
  release: Release | null = null;
}

/**
 * How much the browser may hold for this page while it is busy: about 5 seconds at the board's highest
 * USB rate (205 KB/s). The default is 255 bytes, which is too small for any stream.
 */
export const RECEIVE_BUFFER_BYTES = 1024 * 1024;

/** What letting go of a board could not put back, as text for people. */
export interface Release {
  notRestored: string[];
  /** SD logging was on before. */
  sdLoggingTurnedOff: boolean;
}
