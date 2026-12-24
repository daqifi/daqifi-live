import { type Cursor, readVarint32, readVarint64, zigzagDecode } from './wire.ts';

/**
 * What the board says about itself in its reply to `SYSTem:SYSInfoPB?`: the fields of
 * DaqifiOutMessage this page uses. The others (network, private channels) are skipped.
 */
export interface BoardStatus {
  timestampHz: number;
  analogInputs: number;
  /** ADC resolution as a count of codes (4096 for 12 bits), not as a number of bits. */
  adcCodes: number;
  portRange: number[];
  calM: number[];
  calB: number[];
  internalScale: number[];
  enabledMask: number;
  battery: number;
  temperature: number;
  name: string;
  hostName: string;
  partNumber: string;
  hardware: string;
  firmware: string;
  serial: string;
}

/** Decodes the body of a status frame, or returns null when the bytes are not a valid message. */
export function decodeStatus(data: Uint8Array, start: number, end: number): BoardStatus | null {
  const status: BoardStatus = {
    timestampHz: 0, analogInputs: 0, adcCodes: 0, portRange: [], calM: [], calB: [], internalScale: [],
    enabledMask: 0, battery: 0, temperature: 0, name: '', hostName: '', partNumber: '', hardware: '',
    firmware: '', serial: '',
  };
  const cursor: Cursor = { pos: start, ok: true };
  while (cursor.pos < end) {
    const tag = readVarint32(data, end, cursor);
    const field = tag >>> 3;
    if (!cursor.ok || field === 0) return null;
    switch (tag & 7) {
      case 0: {
        if (field === 69) {
          status.serial = readVarint64(data, end, cursor).toString(16).toUpperCase();
        } else {
          const value = readVarint32(data, end, cursor);
          if (field === 10) status.battery = value;
          else if (field === 11) status.temperature = zigzagDecode(value);
          else if (field === 16) status.timestampHz = value;
          else if (field === 17) status.analogInputs = value;
          else if (field === 27) status.adcCodes = value;
        }
        if (!cursor.ok) return null;
        break;
      }
      case 1: cursor.pos += 8; break;
      case 2: {
        const length = readVarint32(data, end, cursor);
        const from = cursor.pos;
        if (!cursor.ok || from + length > end) return null;
        const body = data.subarray(from, from + length);
        if (field === 22) status.enabledMask = body.reduce((mask, byte, i) => mask | (byte << (8 * i)), 0) >>> 0;
        else if (field === 25) status.portRange.push(...floats(body));
        else if (field === 29) status.internalScale.push(...floats(body));
        else if (field === 31) status.calM.push(...floats(body));
        else if (field === 32) status.calB.push(...floats(body));
        else if (field === 55) status.hostName = text(body);
        else if (field === 57) status.name = text(body);
        else if (field === 66) status.partNumber = text(body);
        else if (field === 67) status.hardware = text(body);
        else if (field === 68) status.firmware = text(body);
        cursor.pos = from + length;
        break;
      }
      case 5: cursor.pos += 4; break;
      default: return null;
    }
  }
  // Every board names its model. Text or noise can look like a message, but not like one with that.
  return cursor.pos === end && status.partNumber !== '' ? status : null;
}

const text = (body: Uint8Array): string => new TextDecoder().decode(body);

function floats(body: Uint8Array): number[] {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  return Array.from({ length: body.length >> 2 }, (_, i) => view.getFloat32(i * 4, true));
}

/** Volts for one ADC code. The offset is in volts and is not scaled: this is the board's own formula. */
export function voltsPerCode(status: BoardStatus, channel: number): { gain: number; offset: number } {
  return {
    gain: ((status.portRange[channel] ?? 5) / (status.adcCodes || 4096))
      * (status.calM[channel] ?? 1) * (status.internalScale[channel] ?? 1),
    offset: status.calB[channel] ?? 0,
  };
}
