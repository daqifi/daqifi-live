import { USB_PRODUCT_ID, USB_VENDOR_ID } from '../protocol/scpi.ts';
import { Writer, varintSize, zigzagEncode } from '../protocol/wire.ts';
import { Noise, type Signal, analogSignals, digitalSignals } from './signals.ts';

const TIMESTAMP_HZ = 42_000_000;
const STREAM_TIMER_HZ = 10_500_000;
const CHANNELS = 16;
const ADC_CODES = 4096;
/** The USB ring the firmware uses while it streams, and the samples it can hold behind it. */
const RING_BYTES = 64 * 1024;
const POOL_SAMPLES = 1100;
/** Room the encoder wants before it takes a sample out of the pool (STREAMING_MSG_MAX_SIZE). */
const MESSAGE_ROOM = 128;
/** Inputs with an ADC module of their own. The other eleven share one, and cost more time. */
const DEDICATED = new Set([4, 8, 10, 12, 14]);
const MONITORING_CHANNELS = 7;

/**
 * The highest rate the firmware accepts for protobuf over USB on a Nyquist 1, or 0 with no input. The
 * numbers are the fitted ones in firmware/src/services/streaming.h (3.10.0): encoder time, scan time
 * and USB. Digital lines count only when they are alone.
 */
export function maxRateHz(mask: number, monitoring: boolean, digital = false): number {
  let dedicated = 0;
  let shared = 0;
  for (let i = 0; i < CHANNELS; i++) {
    if (mask & (1 << i)) DEDICATED.has(i) ? dedicated++ : shared++;
  }
  const total = dedicated + shared;
  const monitors = monitoring ? MONITORING_CHANNELS : 0;
  const scanned = shared + monitors;
  const scan = scanned === 0
    ? Infinity
    : Math.floor(1e9 / Math.floor(((scanned * (100 + 16) * 120 + 6000) * 11) / 10));
  if (total === 0) return digital ? Math.min(16_000, monitoring ? 10_400 : Infinity, scan) : 0;
  let periodNs = 52_700 + 3000 * dedicated;
  if (monitors > 0) periodNs = 75_300 + 2160 * dedicated + 13_470 * shared + 2260 * monitors;
  else if (shared > 0) periodNs = 58_000 + 2160 * dedicated + 10_000 * shared;
  const encoder = Math.floor(880_000_000 / periodNs);
  const usb = total === 1 ? 22_000 : Math.floor(120_000 / (1 + total));
  return Math.min(encoder, usb, scan);
}

interface Command {
  pattern: string;
  /** Runs during a stream. The others are refused then, with -221. */
  whileStreaming?: boolean;
  /** Firmware 3.5.0 is the first with it. */
  since350?: boolean;
  run(args: string[]): string | void;
}

/** The values of SYSTem:STReam:INTerface. */
const TARGETS = { usb: 0, wifi: 1, sd: 2, 'usb and sd': 3 } as const;

class ScpiFault extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** What a board can be like when the page finds it. The defaults are those after it was switched on. */
export interface BoardState {
  seed?: number;
  firmware?: string;
  sdLogging?: boolean;
  monitoring?: boolean;
  /** Where a stream goes that another program started. */
  stream?: keyof typeof TARGETS;
  /** The name of the model: Nq1, Nq2 or Nq3. */
  model?: string;
  /** -1 = no echo and no prompt. */
  echo?: number;
  /** 0 = standby, 1 = on. */
  power?: number;
  format?: number;
  /** How long it takes to come out of standby. The firmware looks once a second, and then needs 0.2 s. */
  powerUpMs?: number;
  /** Firmware before 3.8.0 reads its counter for each sample, a little late each time. Up to this many ticks here. */
  stampJitterTicks?: number;
  mask?: number;
  digitalPort?: boolean;
  /** False for firmware before 3.5.0, which has no capability report and no query for SD logging. */
  reportsRates?: boolean;
  /** Digital lines, as bit masks: set as outputs, used by another function, and not answered for. */
  outputs?: number;
  owned?: number;
  silent?: number;
  /** False for firmware that does not count the samples it discards at a stop. */
  countsDiscarded?: boolean;
}

const SERIAL = 0xd0d0_0000_0000_0001n;

/**
 * A Nyquist 1 at the level of its USB bytes: SCPI text in, SCPI text and protobuf frames out. It does
 * what firmware 3.10.0 does for the commands this page sends, with the same limits: a 64 KB USB ring
 * with 1,100 samples behind it, and a sample that finds both full is dropped and counted.
 *
 * It has no clock of its own: the caller says what time it is.
 */
export class SimulatedBoard {
  mask: number;
  streaming = false;
  /** The digital port streams all 16 lines or none. */
  digitalPort: boolean;
  /** Set to lose one input for a tick now and then, as a real ADC can (the message gets a mask). */
  missOneIn = 0;
  /** Set to drop a digital reading now and then, as a full queue does. */
  missDigitalOneIn = 0;
  /** Set to accept a start and send nothing. */
  mute = false;
  monitoring: boolean;
  /** What is wired to the analog inputs. */
  wiring: readonly Signal[] = analogSignals;

  private readonly state: BoardState;
  sdLogging: boolean;
  echo: number;
  power: number;
  format: number;
  target: number;
  private powerUpAt = Infinity;
  /** Set to refuse to turn SD logging off, as a board does while its card is busy. */
  cardBusy = false;
  private rate = 0;
  private readonly errors: [number, string][] = [];
  private line = '';
  private now = 0;

  private readonly ring = new Uint8Array(RING_BYTES);
  private ringRead = 0;
  private ringUsed = 0;

  private readonly poolValues = new Int16Array(POOL_SAMPLES * CHANNELS);
  private readonly poolTicks = new Uint32Array(POOL_SAMPLES);
  private readonly poolMask = new Uint16Array(POOL_SAMPLES);
  /** The levels of the 16 lines, or -1 for a sample without them. */
  private readonly poolDigital = new Int32Array(POOL_SAMPLES);
  private poolRead = 0;
  private poolUsed = 0;

  private enabled: number[] = [];
  private startedAt = 0;
  private emitted = 0;
  private periodTicks = 0;
  private baseTicks = 0;
  private readonly noise: Noise;
  private readonly writer = new Writer();
  private readonly stats = { streamed: 0, dropped: 0, digitalDropped: 0, bytes: 0, discarded: 0, digitalDiscarded: 0 };

  constructor(state: BoardState = {}) {
    this.state = state;
    this.noise = new Noise(state.seed);
    this.sdLogging = state.sdLogging ?? false;
    this.monitoring = state.monitoring ?? true;
    this.mask = state.mask ?? 1;
    this.digitalPort = state.digitalPort ?? false;
    this.echo = state.echo ?? 1;
    this.power = state.power ?? 1;
    this.format = state.format ?? 0;
    this.target = TARGETS[state.stream ?? 'usb'];
  }

  /** The settings that a program can change, without the ones that a stream has. */
  get settings(): Record<string, number | boolean> {
    const { mask, digitalPort, monitoring, format, target, power, echo } = this;
    return { mask, digitalPort, monitoring, format, target, power, echo };
  }

  /** Bytes waiting to be read. */
  get available(): number {
    return this.ringUsed;
  }

  get firmware(): string {
    return this.state.firmware ?? '3.10.0';
  }

  get model(): string {
    return this.state.model ?? 'Nq1';
  }

  get takenSamples(): number {
    return this.stats.streamed;
  }

  get droppedSamples(): number {
    return this.stats.dropped;
  }

  /** Bytes from the host. */
  receive(data: Uint8Array): void {
    for (const byte of data) {
      if (byte === 0x0d || byte === 0x0a) {
        const command = this.line.trim();
        this.line = '';
        if (command !== '') this.execute(command);
      } else {
        this.line += String.fromCharCode(byte);
      }
    }
  }

  /** Moves the board's clock on: takes every sample that is due and encodes what fits. */
  run(nowMs: number): void {
    this.now = nowMs;
    if (nowMs >= this.powerUpAt) {
      this.power = 1;
      this.powerUpAt = Infinity;
    }
    if (this.state.stream && this.startedAt === 0) this.start(100);
    if (!this.streaming) return;
    const due = Math.floor(((nowMs - this.startedAt) / 1000) * (TIMESTAMP_HZ / this.periodTicks));
    while (this.emitted < due) this.trigger();
  }

  /** Takes up to `max` bytes out of the USB ring. */
  read(max: number): Uint8Array {
    const size = Math.min(max, this.ringUsed);
    const out = new Uint8Array(size);
    const first = Math.min(size, RING_BYTES - this.ringRead);
    out.set(this.ring.subarray(this.ringRead, this.ringRead + first));
    out.set(this.ring.subarray(0, size - first), first);
    this.ringRead = (this.ringRead + size) % RING_BYTES;
    this.ringUsed -= size;
    if (this.streaming) this.encode();
    return out;
  }

  private write(data: Uint8Array): void {
    if (data.length > RING_BYTES - this.ringUsed) return; // all or nothing, like the firmware
    const at = (this.ringRead + this.ringUsed) % RING_BYTES;
    const first = Math.min(data.length, RING_BYTES - at);
    this.ring.set(data.subarray(0, first), at);
    this.ring.set(data.subarray(first), 0);
    this.ringUsed += data.length;
  }

  private writeText(text: string): void {
    this.write(new TextEncoder().encode(text));
  }

  // --- acquisition --------------------------------------------------------------------------------

  private trigger(): void {
    const n = this.emitted++;
    // The inputs that share an ADC have no value yet at the first tick, and the firmware then sends nothing.
    if (n === 0 && this.enabled.some((i) => !DEDICATED.has(i))) return;
    if (this.poolUsed === POOL_SAMPLES) {
      this.stats.dropped++;
      return;
    }
    const t = (n * this.periodTicks) / TIMESTAMP_HZ;
    const slot = (this.poolRead + this.poolUsed) % POOL_SAMPLES;
    const count = this.enabled.length;
    for (let j = 0; j < count; j++) {
      const code = Math.round((this.wiring[this.enabled[j]].volts(t, this.noise) / 5) * ADC_CODES);
      this.poolValues[slot * CHANNELS + j] = Math.max(0, Math.min(ADC_CODES - 1, code));
    }
    let present = (1 << count) - 1;
    if (this.missOneIn > 0 && n % this.missOneIn === this.missOneIn - 1) present &= ~(1 << (n % count));
    this.poolMask[slot] = present;
    this.poolDigital[slot] = this.digitalPort ? this.readLines(t) : -1;
    if (this.digitalPort && this.missDigitalOneIn > 0 && n % this.missDigitalOneIn === this.missDigitalOneIn - 1) {
      this.poolDigital[slot] = -1;
      this.stats.digitalDropped++;
    }
    // The firmware never sends 0, which protobuf would leave out.
    const late = Math.floor(Math.random() * ((this.state.stampJitterTicks ?? 0) + 1));
    this.poolTicks[slot] = Math.max(1, (this.baseTicks + n * this.periodTicks + late) % 2 ** 32);
    this.poolUsed++;
    this.stats.streamed++;
    this.encode();
  }

  /** A line that another function uses reads as low, with no mark. So does a line set as an output. */
  private readLines(t: number): number {
    const unread = (this.state.owned ?? 0) | (this.state.outputs ?? 0);
    let levels = 0;
    for (let i = 0; i < CHANNELS; i++) if (!(unread & (1 << i)) && digitalSignals[i].high(t)) levels |= 1 << i;
    return levels;
  }

  private encode(): void {
    while (this.poolUsed > 0 && RING_BYTES - this.ringUsed >= MESSAGE_ROOM) {
      const slot = this.poolRead;
      const message = encodeSample(
        this.writer.reset(), this.poolTicks[slot], this.poolValues, slot * CHANNELS, this.enabled.length, this.poolMask[slot],
        this.poolDigital[slot], 0xffff & ~(this.state.outputs ?? 0),
      );
      if (this.target === TARGETS.usb || this.target === TARGETS['usb and sd']) this.write(message);
      this.stats.bytes += message.length;
      this.poolRead = (this.poolRead + 1) % POOL_SAMPLES;
      this.poolUsed--;
    }
  }

  // --- commands -----------------------------------------------------------------------------------

  /** One line. It can hold several commands with `;` between them, and their replies then share a line too. */
  private execute(input: string): void {
    if (this.echo > -1) this.writeText(`${input}\r\n`);
    let open = false;
    for (const unit of input.split(';')) {
      const [header, rest = ''] = splitOnce(unit.trim(), ' ');
      const args = rest === '' ? [] : rest.split(',').map((arg) => arg.trim());
      try {
        const command = this.commands.find((candidate) => headerMatches(candidate.pattern, header));
        if (!command || (command.since350 && this.state.reportsRates === false)) throw new ScpiFault(-113, 'Undefined header');
        if (this.streaming && !command.whileStreaming) throw new ScpiFault(-221, 'Settings conflict');
        const reply = command.run(args);
        if (reply === undefined) continue;
        this.writeText(`${open ? ';' : ''}${reply}`);
        open = true;
      } catch (error) {
        if (!(error instanceof ScpiFault)) throw error;
        this.errors.push([error.code, error.message]);
        if (open) this.writeText('\r\n');
        open = false;
        // An error is also pushed as a line, except into a running stream, where it would break a frame.
        if (!this.streaming || this.target === TARGETS.wifi) this.writeText(`**ERROR: ${error.code}, "${error.message}"\r\n`);
      }
    }
    if (open) this.writeText('\r\n');
    if (this.echo > -1) this.writeText('DAQIFI> ');
  }

  private readonly commands: Command[] = [
    {
      pattern: 'SYSTem:ECHO', whileStreaming: true,
      run: ([value]) => { this.echo = integer(value, -1, 1); },
    },
    { pattern: 'SYSTem:ECHO?', whileStreaming: true, run: () => `${this.echo}` },
    {
      pattern: 'SYSTem:POWer:STATe',
      run: ([value]) => {
        const wanted = integer(value, 0, 2);
        if (wanted > 0 && this.power === 0) this.powerUpAt = this.now + (this.state.powerUpMs ?? 1200);
        else this.power = wanted;
      },
    },
    { pattern: 'SYSTem:POWer:STATe?', whileStreaming: true, run: () => `${this.power}` },
    { pattern: 'SYSTem:STReam:FORmat', run: ([value]) => { this.format = integer(value, 0, 3); } },
    { pattern: 'SYSTem:STReam:FORmat?', whileStreaming: true, run: () => `${this.format}` },
    {
      pattern: 'SYSTem:STReam:INTerface',
      run: ([value]) => {
        const target = integer(value, 0, 3);
        if (target >= TARGETS.sd && !this.sdLogging) throw new ScpiFault(-200, 'Execution error');
        this.target = target;
      },
    },
    { pattern: 'SYSTem:STReam:INTerface?', whileStreaming: true, run: () => `${this.target}` },
    { pattern: '*IDN?', whileStreaming: true, run: () => `DAQiFi,${this.model},0,01-02` },
    {
      pattern: 'SYSTem:ERRor?', whileStreaming: true,
      run: () => {
        const [code, message] = this.errors.shift() ?? [0, 'No error'];
        return `${code},"${message}"`;
      },
    },
    {
      pattern: 'SYSTem:SYSInfoPB?',
      run: () => {
        const body = this.describe();
        this.write(new Writer().varint(body.length).raw(body).raw([0x0d, 0x0a]).take());
      },
    },
    { pattern: 'CONFigure:CAPabilities:JSON?', since350: true, run: () => this.capabilities() },
    { pattern: 'CONFigure:ADC:OBDiag', run: ([value]) => { this.monitoring = integer(value, 0, 1) === 1; } },
    { pattern: 'CONFigure:ADC:OBDiag?', run: () => (this.monitoring ? '1' : '0') },
    {
      pattern: 'SYSTem:STORage:SD:ENAble',
      run: ([value]) => {
        if (this.cardBusy) throw new ScpiFault(-200, 'Execution error');
        this.sdLogging = integer(value, 0, 1) === 1;
        if (!this.sdLogging && this.target >= TARGETS.sd) this.target = TARGETS.usb;
      },
    },
    { pattern: 'SYSTem:STORage:SD:ENAble?', since350: true, whileStreaming: true, run: () => (this.sdLogging ? '1' : '0') },
    { pattern: 'ENAble:VOLTage:DC?', run: () => `${this.mask}` },
    {
      pattern: 'ENAble:VOLTage:DC',
      run: ([value]) => { this.mask = integer(value, 0, 0x7fffffff) & 0xffff; },
    },
    { pattern: 'DIO:PORt:ENAble', run: ([value]) => { this.digitalPort = integer(value, -0x80000000, 0x7fffffff) > 0; } },
    { pattern: 'DIO:PORt:ENAble?', whileStreaming: true, run: () => (this.digitalPort ? '1' : '0') },
    {
      pattern: 'DIO:PORt:DIRection?', whileStreaming: true,
      run: ([value]) => {
        const line = integer(value, 0, CHANNELS - 1);
        if ((this.state.silent ?? 0) & (1 << line)) return undefined;
        // The reply does not name the function that uses the line. Only the log does.
        if ((this.state.owned ?? 0) & (1 << line)) throw new ScpiFault(-200, 'Execution error');
        return (this.state.outputs ?? 0) & (1 << line) ? '1' : '0';
      },
    },
    { pattern: 'SYSTem:StartStreamData', run: ([value]) => this.start(integer(value, 1, 22_000)) },
    { pattern: 'SYSTem:StopStreamData', whileStreaming: true, run: () => this.stop() },
    { pattern: 'SYSTem:StreamData?', whileStreaming: true, run: () => (this.streaming ? '1' : '0') },
    {
      pattern: 'SYSTem:STReam:STATS?', whileStreaming: true,
      run: () => [
        `TotalSamplesStreamed=${this.stats.streamed}`,
        ...(this.state.countsDiscarded === false ? []
          : [`StopDiscardedSamples=${this.stats.discarded}`, `StopDiscardedDioSamples=${this.stats.digitalDiscarded}`]),
        `TotalBytesStreamed=${this.stats.bytes}`, `QueueDroppedSamples=${this.stats.dropped}`, 'UsbDroppedBytes=0',
        `DioDroppedSamples=${this.stats.digitalDropped}`,
      ].join('\r\n'),
    },
  ];

  private start(hz: number): void {
    if (this.power === 0) throw new ScpiFault(-200, 'Execution error');
    const limit = maxRateHz(this.mask, this.monitoring, this.digitalPort);
    if (limit === 0) throw new ScpiFault(-221, 'Settings conflict');
    if (hz > limit) throw new ScpiFault(-222, 'Data out of range');
    this.enabled = [];
    for (let i = 0; i < CHANNELS; i++) if (this.mask & (1 << i)) this.enabled.push(i);
    this.rate = hz;
    // The timer counts whole cycles and rounds up, so the real rate is never above the one asked for.
    this.periodTicks = Math.max(2, Math.ceil(STREAM_TIMER_HZ / hz)) * (TIMESTAMP_HZ / STREAM_TIMER_HZ);
    this.baseTicks = Math.floor((this.now / 1000) * TIMESTAMP_HZ) % 2 ** 32;
    this.startedAt = this.mute ? Infinity : this.now;
    this.emitted = this.poolRead = this.poolUsed = 0;
    Object.assign(this.stats, { streamed: 0, dropped: 0, digitalDropped: 0, bytes: 0, discarded: 0, digitalDiscarded: 0 });
    this.streaming = true;
  }

  private stop(): void {
    if (!this.streaming) return;
    this.streaming = false;
    // What was taken and not yet encoded is never sent.
    this.stats.discarded = this.poolUsed;
    for (let i = 0; i < this.poolUsed; i++) if (this.poolDigital[(this.poolRead + i) % POOL_SAMPLES] !== -1) this.stats.digitalDiscarded++;
    this.poolUsed = 0;
  }

  /** The reply to SYSInfoPB?, in the field order of the firmware's encoder. */
  private describe(): Uint8Array {
    const sixteen = (value: number): number[] => Array.from({ length: CHANNELS }, () => value);
    const ticksPerSample = this.rate ? Math.ceil(STREAM_TIMER_HZ / this.rate) * 4 : 0;
    return new Writer()
      .uint32(1, Math.floor((this.now / 1000) * TIMESTAMP_HZ) % 2 ** 32)
      .uint32(8, 1).uint32(9, 3).uint32(10, 92).sint32(11, 31)
      .uint32(16, TIMESTAMP_HZ).uint32(17, CHANNELS).uint32(18, 8)
      .blob(21, [0xff, 0xff]).blob(22, [this.mask & 0xff, this.mask >> 8])
      .floats(23, [5]).floats(25, sixteen(5)).uint32(27, ADC_CODES).uint32(28, ADC_CODES)
      .floats(29, sixteen(1)).floats(31, sixteen(1)).floats(32, sixteen(0))
      .uint32(35, 16).blob(37, [0xff, 0xff]).uint32(40, 12)
      .text(55, 'DAQIFI').uint32(56, 9760).text(57, 'Demo board')
      .text(66, this.model).text(67, '2.0.0').text(68, this.firmware).uint64(69, SERIAL)
      .uint32(70, STREAM_TIMER_HZ).uint32(71, ticksPerSample)
      .uint32(72, this.rate ? Math.floor((STREAM_TIMER_HZ * 1000) / Math.ceil(STREAM_TIMER_HZ / this.rate)) : 0)
      .take();
  }

  /** The parts of the capability document that a client of the stream reads. */
  private capabilities(): string {
    return JSON.stringify({
      schema_version: 2,
      identity: { vendor: 'DAQiFi', model: 'Nyquist', variant: this.model.toUpperCase(), serial: SERIAL.toString(16).toUpperCase(), firmware_rev: this.firmware, usb: { vid: USB_VENDOR_ID, pid: USB_PRODUCT_ID, class: 'CDC' } },
      channels: [
        ...Array.from({ length: CHANNELS }, (_, id) => ({
          id, kind: 'analog-input', unit: 'V', resolution_bits: 12, simultaneous: DEDICATED.has(id), ranges: [{ min: 0, max: 5 }],
        })),
        ...Array.from({ length: CHANNELS }, (_, id) => ({
          id, kind: 'digital-io', features: { input: true, output: true }, extensions: {},
        })),
      ],
      streaming: {
        encodings: ['pb', 'csv', 'json', 'csv_compact'], sample_rate_range_hz: { min: 1, max: 22_000 },
        current_max_rate_hz: maxRateHz(this.mask, this.monitoring, this.digitalPort), rate_validation: 'error',
      },
    });
  }
}

/**
 * One streaming message, byte for byte as the firmware's encode_streaming_fields() writes it: the
 * timestamp, the packed zigzag codes of the channels that are present, field 76 (which channels those
 * are) only when one is missing, and the digital lines with their directions. `digital` is -1 for a
 * sample without them. The result is empty when there is nothing to send.
 */
export function encodeSample(
  writer: Writer, ticks: number, values: ArrayLike<number>, from: number, channels: number, present: number,
  digital = -1, inputs = 0xffff,
): Uint8Array {
  if (digital < 0 && (channels === 0 || present === 0)) return writer.take();
  const all = (1 << channels) - 1;
  let packed = 0;
  for (let j = 0; j < channels; j++) if (present & (1 << j)) packed += varintSize(zigzagEncode(values[from + j]));
  const missing = packed > 0 && (present & all) !== all;
  const size = (ticks !== 0 ? 1 + varintSize(ticks) : 0) + (packed > 0 ? 1 + varintSize(packed) + packed : 0)
    + (missing ? 2 + varintSize(present) : 0) + (digital >= 0 ? 9 : 0);
  writer.varint(size).uint32(1, ticks);
  if (packed > 0) {
    writer.byte(0x12).varint(packed);
    for (let j = 0; j < channels; j++) if (present & (1 << j)) writer.varint(zigzagEncode(values[from + j]));
  }
  if (missing) writer.uint32(76, present);
  if (digital >= 0) writer.blob(5, [digital & 0xff, digital >> 8]).blob(37, [inputs & 0xff, inputs >> 8]);
  return writer.take();
}

function splitOnce(text: string, separator: string): [string, string?] {
  const at = text.indexOf(separator);
  return at < 0 ? [text] : [text.slice(0, at), text.slice(at + 1).trim()];
}

/** SCPI headers match in full or in the short form, which is the capitals of the pattern. */
export function headerMatches(pattern: string, header: string): boolean {
  const wanted = pattern.split(':');
  const given = header.replace(/^:/, '').split(':');
  return wanted.length === given.length && wanted.every((word, i) => {
    const text = given[i].toUpperCase();
    return text === word.toUpperCase() || text === word.replace(/[a-z]/g, '');
  });
}

function integer(text: string | undefined, min: number, max: number): number {
  if (text === undefined || text === '') throw new ScpiFault(-109, 'Missing parameter');
  if (!/^[+-]?\d+$/.test(text)) throw new ScpiFault(-104, 'Data type error');
  const value = Number(text);
  if (value < min || value > max) throw new ScpiFault(-222, 'Data out of range');
  return value;
}
