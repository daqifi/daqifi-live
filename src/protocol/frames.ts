import { type Cursor, readVarint32, zigzagDecode } from './wire.ts';
import { findStreamAnswer, type StreamAnswer } from './scpi.ts';
import { type BoardStatus, decodeStatus } from './status.ts';

/** No message is larger. The status reply has about 600 bytes, and a sample of 16 inputs about 50. */
const LONGEST = { reply: 4096, samples: 128 } as const;
/** With only a length prefix buffered, a claim of more than this is taken for noise. */
const MAX_GAP = 1024;
/** At most this many values in one message: more means that the bytes are not a frame. */
export const MAX_VALUES = 32;

/**
 * The two answers that can come between the samples, as the characters that each byte can be: whether the board
 * streams, and the one to `STREAM_QUESTION`. That one ends with the echo, which the page has set to -1. No sample
 * starts like one of them. The long one is first, because it ends like the short one.
 */
const ANSWERS = [['01', ';', '0123', ';', '01', ';', '-', '1', '\r', '\n'], ['01', '\r', '\n']]
  .map((places) => places.map((characters) => [...characters].map((one) => one.charCodeAt(0))));
const LONGEST_ANSWER = ANSWERS[0].length;

/** One streamed sample. The decoder reuses one instance: copy what you keep. */
export interface Sample {
  /** The board's 32-bit counter at the trigger. It wraps. */
  ticks: number;
  count: number;
  /** Raw ADC codes of the channels present, lowest channel first. Only `count` entries count. */
  readonly values: Int32Array;
  /** Bit j = the j-th enabled channel is present; 0 = every enabled channel is present. */
  mask: number;
  hasDigital: boolean;
  digital: number;
}

export interface FrameSink {
  /** False = this cannot be a sample of this stream, so its bytes are damaged. */
  sample(sample: Sample): boolean;
  /** Runs once for each damaged part, however many bytes it has. */
  damaged(): void;
  status(status: BoardStatus): void;
  /** The board answered between the samples whether it streams. Behind a stop, this is the end of the stream. */
  streaming?(on: boolean): void;
  /** The board answered `STREAM_QUESTION` between the samples. */
  answer?(now: StreamAnswer): void;
}

const Step = { Again: 0, Wait: 1 } as const;
type Step = (typeof Step)[keyof typeof Step];

/**
 * Splits the board's byte stream into length-delimited protobuf messages and decodes them.
 *
 * The rules for noise follow Daqifi.Core's ProtobufMessageParser, which are the result of real bench
 * faults: a CR LF pair can sit between frames, a length that cannot be right is skipped one byte at
 * a time, and echoed text before the first frame is stepped over instead of waited on.
 */
export class FrameDecoder {
  private frames = 0;
  /** The bytes just before `start` were damaged: more of them belong to the same part. */
  private inDamage = false;

  private buffer = new Uint8Array(16 * 1024);
  private start = 0;
  private end = 0;
  private readonly sink: FrameSink;
  private readonly cursor: Cursor = { pos: 0, ok: true };
  private readonly current: Sample = {
    ticks: 0, count: 0, values: new Int32Array(MAX_VALUES), mask: 0, hasDigital: false, digital: 0,
  };
  private isStatus = false;
  private expected: keyof typeof LONGEST = 'reply';
  private ending = false;

  constructor(sink: FrameSink) {
    this.sink = sink;
  }

  /**
   * Starts again. Say what comes: a stream has samples only, so damaged bytes that look like a status
   * reply are not one, and a wrong length does not make the decoder wait for long.
   */
  reset(expected: keyof typeof LONGEST): void {
    this.start = this.end = 0;
    this.inDamage = false;
    this.expected = expected;
    this.ending = false;
  }

  /**
   * The board was asked something about its stream. If the last message lost some bytes, the answer behind it can complete
   * it and give a wrong value. So a message that can hold a part of the answer waits for what follows.
   */
  expectAnswer(): void {
    this.ending = true;
  }

  /** Nothing more will come: a message that is still open was cut off. Whole ones can lie behind it. */
  finish(): void {
    // An answer at the end stands apart, or the rest of the message in front of it could take it in.
    const answer = this.answerAtEnd();
    this.end -= answer;
    this.ending = false;
    while (this.start < this.end) if (this.step(true) === Step.Wait) this.skip(1);
    if (answer > 0) this.report(this.end, answer);
    this.start = this.end = 0;
  }

  /** Whether the bytes that wait end with that answer: the message in front of it was cut off. */
  get endsWithReply(): boolean {
    return this.answerAtEnd() > 0;
  }

  /** The length of the answer behind an open message, or 0. */
  private answerAtEnd(): number {
    if (this.expected !== 'samples') return 0;
    return ANSWERS.map((places) => places.length)
      .find((length) => this.end - this.start > length && this.answerAt(this.end - length) === length) ?? 0;
  }

  push(chunk: Uint8Array): void {
    this.append(chunk);
    const firstFrame = this.frames;
    while (this.start < this.end && this.step(this.frames > firstFrame) === Step.Again);
    if (this.start === this.end) this.start = this.end = 0;
  }

  /** The length of the answer that is here. 0 = none, -1 = the bytes fit so far, and the rest is not here yet. */
  private answerAt(at: number): number {
    const { buffer, end } = this;
    if (buffer[at] !== 0x30 && buffer[at] !== 0x31) return 0;
    let open = false;
    for (const places of ANSWERS) {
      let i = 0;
      while (i < places.length && at + i < end && places[i].includes(buffer[at + i])) i++;
      if (i === places.length) return i;
      open ||= at + i === end;
    }
    return open ? -1 : 0;
  }

  private report(at: number, length: number): void {
    const text = String.fromCharCode(...this.buffer.subarray(at, at + length));
    const now = findStreamAnswer(text);
    if (now) this.sink.answer?.(now);
    else this.sink.streaming?.(text[0] === '1');
  }

  private append(chunk: Uint8Array): void {
    if (this.end + chunk.length > this.buffer.length) {
      const held = this.end - this.start;
      const target = held + chunk.length > this.buffer.length
        ? new Uint8Array(Math.max(this.buffer.length * 2, held + chunk.length))
        : this.buffer;
      target.set(this.buffer.subarray(this.start, this.end));
      this.buffer = target;
      this.start = 0;
      this.end = held;
    }
    this.buffer.set(chunk, this.end);
    this.end += chunk.length;
  }

  private step(anyFrameRead: boolean): Step {
    const { buffer, cursor, end } = this;
    const at = this.start;
    // The status reply ends with CR LF, and no frame starts with it.
    if (buffer[at] === 0x0d && at + 1 < end && buffer[at + 1] === 0x0a) {
      this.start += 2;
      return Step.Again;
    }

    if (this.expected === 'samples') {
      const answer = this.answerAt(at);
      if (answer < 0) return Step.Wait;
      if (answer > 0) {
        this.start += answer;
        this.report(at, answer);
        return Step.Again;
      }
    }

    cursor.pos = at;
    const length = readVarint32(buffer, Math.min(end, at + 5), cursor);
    if (!cursor.ok) return end - at >= 5 ? this.skip(1) : Step.Wait;
    if (length === 0 || length > LONGEST[this.expected]) return this.skip(1);

    const body = cursor.pos;
    const frameEnd = body + length;
    if (frameEnd > end) return this.incomplete(at, body, length, anyFrameRead);

    if (!this.decode(body, frameEnd)) return this.skip(1);
    if (this.ending) {
      for (let taken = LONGEST_ANSWER; taken > 0; taken--) {
        const from = frameEnd - taken;
        const answer = from <= at ? 0 : this.answerAt(from);
        if (answer < 0 || (answer === taken && end === frameEnd)) return Step.Wait;
        if (answer > taken) return this.skip(from - at);
      }
    }
    if (this.isStatus) {
      if (this.expected === 'samples') return this.skip(1);
      const status = decodeStatus(buffer, body, frameEnd);
      if (status === null) return this.skip(1);
      this.advance(frameEnd);
      this.sink.status(status);
    } else {
      if (!this.sink.sample(this.current)) return this.skip(1);
      this.advance(frameEnd);
    }
    return Step.Again;
  }

  /** The declared frame is not all here: either it is still arriving, or this is not a frame. */
  private incomplete(at: number, body: number, length: number, anyFrameRead: boolean): Step {
    const { buffer, end } = this;
    if (body === end) return length > MAX_GAP ? this.skip(1) : Step.Wait;
    if (!plausibleTag(buffer[body])) return this.skip(1);
    if (anyFrameRead) return Step.Wait;

    const line = textLineLength(buffer, at, end);
    if (line > 0) return this.skip(line);
    if (this.wellFormedSoFar(body, body + length)) return Step.Wait;

    // Noise is followed by a whole frame; a frame that is still arriving runs past the end.
    for (let i = at + 1; i < end; i++) {
      this.cursor.pos = i;
      const size = readVarint32(buffer, Math.min(end, i + 5), this.cursor);
      const from = this.cursor.pos;
      if (this.cursor.ok && size > 0 && size <= LONGEST[this.expected] && from + size <= end && this.decode(from, from + size)) {
        return this.skip(i - at);
      }
    }
    return Step.Wait;
  }

  private advance(to: number): void {
    this.start = to;
    this.frames++;
    this.inDamage = false;
  }

  private skip(bytes: number): Step {
    this.start += bytes;
    if (!this.inDamage) {
      this.inDamage = true;
      this.sink.damaged();
    }
    return Step.Again;
  }

  /** Decodes the fields of a streaming message into `current`. False = not a valid message. */
  private decode(from: number, end: number): boolean {
    const { buffer, cursor, current } = this;
    current.ticks = current.count = current.mask = current.digital = 0;
    current.hasDigital = false;
    this.isStatus = false;
    cursor.pos = from;
    while (cursor.pos < end) {
      const tag = readVarint32(buffer, end, cursor);
      if (!cursor.ok || tag < 8) return false;
      switch (tag & 7) {
        case 0: {
          const value = readVarint32(buffer, end, cursor);
          if (!cursor.ok) return false;
          if (tag === 0x08) current.ticks = value;
          else if (tag === 76 << 3) current.mask = value;
          else if (tag >= 16 << 3) this.isStatus = true;
          break;
        }
        case 1: cursor.pos += 8; break;
        case 2: {
          const length = readVarint32(buffer, end, cursor);
          const bodyEnd = cursor.pos + length;
          if (!cursor.ok || bodyEnd > end) return false;
          if (tag === 0x12) {
            while (cursor.pos < bodyEnd) {
              const value = readVarint32(buffer, bodyEnd, cursor);
              if (!cursor.ok || current.count === MAX_VALUES) return false;
              current.values[current.count++] = zigzagDecode(value);
            }
          } else if (tag === 0x2a) {
            current.hasDigital = true;
            for (let i = 0; i < length && i < 4; i++) current.digital |= buffer[cursor.pos + i] << (8 * i);
          } else if (tag >= 16 << 3 && tag !== 0x12a) {
            this.isStatus = true;
          }
          cursor.pos = bodyEnd;
          break;
        }
        case 5: cursor.pos += 4; break;
        default: return false;
      }
    }
    return cursor.pos === end;
  }

  /** Whether the bytes here read as a clean run of protobuf fields up to where they stop. */
  private wellFormedSoFar(from: number, declaredEnd: number): boolean {
    const { buffer, cursor, end } = this;
    cursor.pos = from;
    while (cursor.pos < end) {
      const tag = readVarint32(buffer, end, cursor);
      if (!cursor.ok) return end - cursor.pos <= 0;
      if (tag < 8) return false;
      switch (tag & 7) {
        case 0:
          readVarint32(buffer, end, cursor);
          if (!cursor.ok) return cursor.pos >= end;
          break;
        case 1: cursor.pos += 8; break;
        case 2: {
          const length = readVarint32(buffer, end, cursor);
          if (!cursor.ok) return cursor.pos >= end;
          cursor.pos += length;
          break;
        }
        case 5: cursor.pos += 4; break;
        default: return false;
      }
      if (cursor.pos > declaredEnd) return false;
    }
    return true;
  }
}

/** Whether a byte can be the first byte of a message: a real wire type and a field number above 0. */
function plausibleTag(byte: number): boolean {
  const wire = byte & 7;
  return (wire < 3 || wire === 5) && (byte >= 0x80 || byte >> 3 !== 0);
}

/** Length of a line of printable ASCII that ends in CR LF at `from`, or 0. */
function textLineLength(data: Uint8Array, from: number, end: number): number {
  for (let i = from; i + 1 < end; i++) {
    if (data[i] === 0x0d && data[i + 1] === 0x0a) return i + 2 - from;
    if (data[i] < 0x20 || data[i] > 0x7e) return 0;
  }
  return 0;
}
