/** The commands this page sends. Spelling and values follow the firmware's SCPI command table. */
export const Scpi = {
  /** -1 turns off both the echo and the "DAQIFI> " prompt. */
  echoOff: 'SYSTem:ECHO -1',
  powerOn: 'SYSTem:POWer:STATe 1',
  formatProtobuf: 'SYSTem:STReam:FORmat 0',
  streamToUsb: 'SYSTem:STReam:INTerface 0',
  statusFrame: 'SYSTem:SYSInfoPB?',
  nextError: 'SYSTem:ERRor?',
  capabilities: 'CONFigure:CAPabilities:JSON?',
  stop: 'SYSTem:StopStreamData',
  start: (hz: number) => `SYSTem:StartStreamData ${hz}`,
  /** The form with one argument is a bit mask in decimal, bit 0 = channel 0. */
  enableAnalog: (mask: number) => `ENAble:VOLTage:DC ${mask}`,
  /** The board streams all 16 digital lines or none. */
  digitalPort: (on: boolean) => `DIO:PORt:ENAble ${on ? 1 : 0}`,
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
