/**
 * The protobuf wire format, as far as the board needs it: varints, zigzag, tags, and a writer.
 * Hand-written because one message type is all there is, and the decoder runs once per sample.
 */

/** Where a read stopped. Shared and reused, so that reading a varint allocates nothing. */
export interface Cursor {
  pos: number;
  /** False when the last read ran off the end or found a varint longer than 10 bytes. */
  ok: boolean;
}

/** Reads a varint as an unsigned 32-bit number. Bits above 32 are read and dropped, as protobuf does. */
export function readVarint32(data: Uint8Array, end: number, cursor: Cursor): number {
  let pos = cursor.pos;
  if (pos < end && data[pos] < 0x80) {
    cursor.pos = pos + 1;
    cursor.ok = true;
    return data[pos];
  }
  let value = 0;
  for (let shift = 0; shift < 70; shift += 7) {
    if (pos >= end) break;
    const byte = data[pos++];
    if (shift < 32) value |= (byte & 0x7f) << shift;
    if (byte < 0x80) {
      cursor.pos = pos;
      cursor.ok = true;
      return value >>> 0;
    }
  }
  cursor.pos = pos;
  cursor.ok = false;
  return 0;
}

/** Reads a varint as a 64-bit number. Used only for the serial number. */
export function readVarint64(data: Uint8Array, end: number, cursor: Cursor): bigint {
  let value = 0n;
  let pos = cursor.pos;
  for (let shift = 0n; shift < 70n; shift += 7n) {
    if (pos >= end) break;
    const byte = data[pos++];
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) {
      cursor.pos = pos;
      cursor.ok = true;
      return BigInt.asUintN(64, value);
    }
  }
  cursor.pos = pos;
  cursor.ok = false;
  return 0n;
}

export const zigzagDecode = (value: number): number => (value >>> 1) ^ -(value & 1);
export const zigzagEncode = (value: number): number => ((value << 1) ^ (value >> 31)) >>> 0;

/** Number of bytes a 32-bit varint takes. */
export function varintSize(value: number): number {
  if (value < 0x80) return 1;
  if (value < 0x4000) return 2;
  if (value < 0x200000) return 3;
  if (value < 0x10000000) return 4;
  return 5;
}

/** Appends protobuf fields to a growing buffer. Zero values are left out, as proto3 does. */
export class Writer {
  bytes = new Uint8Array(1024);
  length = 0;

  reset(): this {
    this.length = 0;
    return this;
  }

  take(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }

  byte(value: number): this {
    if (this.length === this.bytes.length) this.grow(1);
    this.bytes[this.length++] = value;
    return this;
  }

  varint(value: number): this {
    let rest = value >>> 0;
    while (rest > 0x7f) {
      this.byte((rest & 0x7f) | 0x80);
      rest >>>= 7;
    }
    return this.byte(rest);
  }

  raw(data: ArrayLike<number>): this {
    if (this.length + data.length > this.bytes.length) this.grow(data.length);
    this.bytes.set(data, this.length);
    this.length += data.length;
    return this;
  }

  uint32(field: number, value: number): this {
    return value === 0 ? this : this.varint(field << 3).varint(value);
  }

  uint64(field: number, value: bigint): this {
    if (value === 0n) return this;
    this.varint(field << 3);
    let rest = value;
    while (rest > 0x7fn) {
      this.byte(Number(rest & 0x7fn) | 0x80);
      rest >>= 7n;
    }
    return this.byte(Number(rest));
  }

  sint32(field: number, value: number): this {
    return this.uint32(field, zigzagEncode(value));
  }

  blob(field: number, data: ArrayLike<number>): this {
    return data.length === 0 ? this : this.varint((field << 3) | 2).varint(data.length).raw(data);
  }

  text(field: number, value: string): this {
    return this.blob(field, new TextEncoder().encode(value));
  }

  floats(field: number, values: readonly number[]): this {
    return this.blob(field, new Uint8Array(Float32Array.from(values).buffer));
  }

  private grow(extra: number): void {
    const bigger = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
    bigger.set(this.bytes.subarray(0, this.length));
    this.bytes = bigger;
  }
}
