import { Scpi } from '../protocol/scpi.ts';

/**
 * The settings of the board that this page changes. It records them before the first change and puts them
 * back at the release, in this order: the echo comes last, because it adds text to every reply.
 *
 * Two changes stay. SD logging stays off, or the next USB stream of any program would write over the last
 * recording. The rate of the last stream stays too, because the board only takes a rate together with a start.
 */
export const SETTINGS = {
  analog: { name: 'the inputs', query: Scpi.analogState, set: Scpi.enableAnalog },
  digital: { name: 'the digital port', query: Scpi.digitalPortState, set: (value: number) => Scpi.digitalPort(value !== 0) },
  monitoring: { name: 'the voltage and temperature checks', query: Scpi.monitoringState, set: (value: number) => Scpi.monitoring(value !== 0) },
  format: { name: 'the stream format', query: Scpi.formatState, set: Scpi.format },
  target: { name: 'the stream target', query: Scpi.targetState, set: Scpi.target },
  power: { name: 'the power state', query: Scpi.powerState, set: Scpi.power },
  echo: { name: 'the command echo', query: Scpi.echoState, set: Scpi.echo },
} as const;

export type Setting = keyof typeof SETTINGS;
export const settingNames = Object.keys(SETTINGS) as Setting[];

/** What the release could not put back, as text for people. */
export interface Release {
  notRestored: string[];
  /** SD logging was on before. */
  sdLoggingTurnedOff: boolean;
}
