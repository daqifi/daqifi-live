/** The commands this page sends. Spelling and values follow the firmware's SCPI command table. */
export const Scpi = {
  /** -1 turns off both the echo and the "DAQIFI> " prompt. */
  echo: (value: number) => `SYSTem:ECHO ${value}`,
  echoState: 'SYSTem:ECHO?',
  /** 0 = standby, 1 = on, 2 = on with less power. The board answers 0 only when it has shut down. */
  power: (value: number) => `SYSTem:POWer:STATe ${value}`,
  powerState: 'SYSTem:POWer:STATe?',
  /** 0 = protobuf. */
  format: (value: number) => `SYSTem:STReam:FORmat ${value}`,
  formatState: 'SYSTem:STReam:FORmat?',
  /** 0 = USB, 1 = WiFi, 2 = SD card, 3 = USB and SD card. The last two need SD logging. */
  target: (value: number) => `SYSTem:STReam:INTerface ${value}`,
  targetState: 'SYSTem:STReam:INTerface?',
  statusFrame: 'SYSTem:SYSInfoPB?',
  nextError: 'SYSTem:ERRor?',
  capabilities: 'CONFigure:CAPabilities:JSON?',
  stop: 'SYSTem:StopStreamData',
  start: (hz: number) => `SYSTem:StartStreamData ${hz}`,
  /** The form with one argument is a bit mask in decimal, bit 0 = channel 0. */
  enableAnalog: (mask: number) => `ENAble:VOLTage:DC ${mask}`,
  analogState: 'ENAble:VOLTage:DC?',
  /** The board streams all 16 digital lines or none. */
  digitalPort: (on: boolean) => `DIO:PORt:ENAble ${on ? 1 : 0}`,
  digitalPortState: 'DIO:PORt:ENAble?',
  /** 0 = input, 1 = output. A line that another function of the board uses gives an error. */
  digitalDirection: (line: number) => `DIO:PORt:DIRection? ${line}`,
  /** 1 while a stream runs. */
  streamState: 'SYSTem:StreamData?',
  streamStats: 'SYSTem:STReam:STATS?',
  /** The board's own voltage and temperature readings, which share the ADC scan with the inputs. */
  monitoring: (on: boolean) => `CONFigure:ADC:OBDiag ${on ? 1 : 0}`,
  monitoringState: 'CONFigure:ADC:OBDiag?',
  /**
   * With SD logging on, every stream that is not a WiFi stream is also written to the card, over the
   * last recording. This page never records to the card, so it switches that off and checks it.
   */
  sdLoggingOff: 'SYSTem:STORage:SD:ENAble 0',
  sdLoggingState: 'SYSTem:STORage:SD:ENAble?',
} as const;

/**
 * Asks if the board streams, where to, if SD logging is on, and for the echo. The answers share one line, such
 * as `1;0;0;1`, which can be found between the samples of a stream in any format. Firmware 3.10.0 answers all
 * four during a stream.
 */
export const STREAM_QUESTION = [Scpi.streamState, Scpi.targetState, Scpi.sdLoggingState, Scpi.echoState].join(';:');

/**
 * The last question before a start: everything that the recording depends on, in one line. The answer is one line
 * too, such as `0;0;0;-1;0;1;15;0`. A stream that runs makes the board refuse a part of it.
 */
export const START_QUESTION = [STREAM_QUESTION, Scpi.formatState, Scpi.monitoringState, Scpi.analogState, Scpi.digitalPortState].join(';:');

export interface StreamAnswer {
  streaming: boolean;
  target: number;
  /** Null for firmware before 3.5.0, which has no query for it. */
  sdLogging: boolean | null;
}

/** The last answer to `STREAM_QUESTION` in a piece of the byte stream, read as Latin-1 text. */
export function findStreamAnswer(bytes: string): StreamAnswer | null {
  const match = [...bytes.matchAll(/([01]);([0-3])(?:;([01]);-?[01]\r\n|;?(?:\r\n)?\*\*ERROR: -113)/g)].at(-1);
  return match ? { streaming: match[1] === '1', target: Number(match[2]), sdLogging: match[3] === undefined ? null : match[3] === '1' } : null;
}

/** The Nyquist's USB identity (Microchip vendor ID, CDC serial). */
export const USB_VENDOR_ID = 0x04d8;
export const USB_PRODUCT_ID = 0xf794;

/** The error in a queue reply (`-222,"Data out of range"`) or a pushed line (`**ERROR: -222, "..."`). */
export function scpiError(line: string): { code: number; text: string } | null {
  const match = /^(?:\*\*ERROR:\s*)?([+-]?\d+)\s*,\s*"([^"]*)"/.exec(line.trim());
  return match ? { code: Number(match[1]), text: match[2] } : null;
}

/** `Key=Value` lines of `SYSTem:STReam:STATS?`. */
export function parseStats(lines: readonly string[]): Record<string, number> {
  const stats: Record<string, number> = {};
  for (const line of lines) {
    const match = /^\s*(\w+)\s*[=:]\s*(\d+)\s*$/.exec(line);
    if (match) stats[match[1]] = Number(match[2]);
  }
  return stats;
}
