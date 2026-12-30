import type { LessonId } from '../lessons/lessons.ts';
import { SimulatedBoard } from '../sim/board.ts';
import { lessonSignals } from '../sim/lesson-signals.ts';
import { RECEIVE_BUFFER_BYTES } from './transport.ts';

/** What a lesson has on its breadboard: its circuit, and the resistor that the person can swap. */
export interface Wiring {
  lesson: LessonId;
  ohms: number;
}
export type ToBoard = { type: 'open' } | { type: 'wire'; wiring: Wiring } | { type: 'write'; data: Uint8Array } | { type: 'read'; bytes: number };
export type FromBoard = ArrayBuffer;

/** What a USB serial driver hands over at a time, more or less. */
const CHUNK_BYTES = 4096;

const scope = self as unknown as { postMessage(message: FromBoard, transfer: Transferable[]): void; onmessage: unknown };
const board = new SimulatedBoard();
/** Bytes sent and not yet read by the page: the browser's receive buffer, which is not endless. */
let unread = 0;

function deliver(): void {
  board.run(performance.now());
  while (board.available > 0 && unread < RECEIVE_BUFFER_BYTES) {
    const { buffer } = board.read(CHUNK_BYTES);
    unread += buffer.byteLength;
    scope.postMessage(buffer as ArrayBuffer, [buffer as ArrayBuffer]);
  }
}

scope.onmessage = ({ data }: MessageEvent<ToBoard>): void => {
  if (data.type === 'open') {
    setInterval(deliver, 4);
  } else if (data.type === 'wire') {
    board.run(performance.now());
    board.wiring = lessonSignals(data.wiring.lesson, data.wiring.ohms);
  } else if (data.type === 'read') {
    unread -= data.bytes;
  } else {
    board.run(performance.now());
    board.receive(data.data);
    deliver();
  }
};
