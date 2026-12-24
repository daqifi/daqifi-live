import type { Limits, Session } from '../session/session.ts';
import type { Recording } from '../session/recording.ts';

/** Every number and message on the page that depends on the board or the recording. */

const RATES = [1, 10, 50, 100, 250, 500, 1000, 2000, 5000, 10_000];

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
export const hertz = (hz: number): string => `${grouped.format(hz)} Hz`;

/** The common rates below the limit of the board, the limit itself, and the rate that is chosen now. */
export function rateChoices(limits: Limits | null, chosen: number): number[] {
  if (!limits) return [];
  const rates = new Set([...RATES, chosen, limits.paused].filter((hz) => hz <= limits.paused));
  return [...rates].sort((a, b) => a - b);
}

export function duration(seconds: number): string {
  const total = Math.floor(seconds);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

/** The time between two samples. */
export function period(hz: number): string {
  const ms = 1000 / hz;
  const [value, unit] = ms >= 1000 ? [ms / 1000, 's'] : ms >= 1 ? [ms, 'ms'] : [ms * 1000, 'µs'];
  return `${Number(value.toPrecision(3))} ${unit}`;
}

export function boardText({ simulated, board }: Session): { name: string; detail: string } {
  return simulated
    ? { name: 'Demo board', detail: `Firmware ${board.firmware}` }
    : { name: board.partNumber === 'Nq1' ? 'Nyquist 1' : board.partNumber, detail: `Firmware ${board.firmware} · ${board.serial.slice(-6)}` };
}

/** What the person has to know before the next start, or about the recording that runs. */
export function notes(session: Session): string[] {
  const { phase, recording, limits, requestedHz, choice } = session;
  if (phase === 'closed') return [];
  if (phase === 'recording' && recording) {
    return [
      recording.secondsLeft < 60 && 'Less than one minute of memory is left. The recording will then stop.',
      'Stop to change the inputs or the rate.',
      recording.setup.monitoringPaused && 'The board paused its voltage and temperature checks.',
    ].filter((note) => typeof note === 'string');
  }
  if (choice.analog === 0 && choice.digital === 0) return ['Choose at least one input.'];
  if (session.limitUnknown) return ['The board did not say how fast it can sample these inputs. Choose them again.'];
  if (!limits) return [];
  return [
    session.mayStillStream && 'The board did not confirm the stop. It can still be streaming.',
    session.monitoringUnconfirmed && 'The board did not confirm that its voltage and temperature checks are on again.',
    session.pausesMonitoring(requestedHz) && `Above ${hertz(limits.monitored)} the board pauses its own voltage and temperature checks.`,
    choice.digital !== 0 && `A pulse on a digital line can be missed if it is shorter than ${period(requestedHz)}.`,
  ].filter((note) => typeof note === 'string');
}

export interface Fact {
  name: string;
  value: string;
  state?: 'good' | 'warn' | 'bad';
}

/** The counts stay apart: one damaged part can also leave a gap. No count from the board is not the same as zero. */
export function lossText({ missing, damaged, incomplete, discardedAtStop, boardDropped, boardAgrees, nothingLost }: Recording): string {
  if (nothingLost) return 'None';
  const count = (value: number | null, word: string): string | false => value !== null && value > 0 && `${grouped.format(value)} ${word}`;
  return [
    `${grouped.format(missing)} missing`,
    count(damaged, 'damaged'),
    count(incomplete, 'incomplete'),
    count(discardedAtStop, 'discarded at the stop'),
    boardDropped === null ? 'no count from the board' : discardedAtStop === null && 'the end is not checked',
    typeof boardDropped === 'number' && !boardAgrees && `the board counted ${grouped.format(boardDropped)}`,
  ].filter((part) => typeof part === 'string').join(' · ');
}

const SAVED = { no: 'No', 'download started': 'Download started', yes: 'Yes' } as const;

export function facts(recording: Recording): Fact[] {
  const { setup, samples, store, measuredHz, nothingLost, unbroken, saved, ended, secondsLeft } = recording;
  return [
    { name: 'Length', value: duration(store.latest) },
    { name: 'Samples', value: grouped.format(samples) },
    { name: 'Lost', value: lossText(recording), state: nothingLost ? 'good' : unbroken ? 'warn' : 'bad' },
    { name: 'Requested', value: hertz(setup.requestedHz) },
    { name: 'Measured', value: measuredHz === null ? 'not measured' : hertz(measuredHz) },
    ended
      ? { name: 'Saved', value: SAVED[saved], state: saved === 'yes' ? 'good' : undefined }
      : { name: 'Time left', value: duration(secondsLeft), state: secondsLeft < 60 ? 'warn' : undefined },
  ];
}

/** Why the recording ended, unless the person stopped it. Samples that came after the end are named too. */
export function endText({ memoryFull, nothingLost, late }: Recording): string {
  return [
    memoryFull && 'The recording stopped because memory was full.',
    memoryFull && (nothingLost ? 'It is complete up to that moment.' : 'Every sample that arrived up to that moment is here.'),
    late > 0 && `${grouped.format(late)} ${late === 1 ? 'sample' : 'samples'} arrived too late and ${late === 1 ? 'is' : 'are'} not in the recording.`,
  ].filter((sentence) => typeof sentence === 'string').join(' ');
}

/** Lines that cannot be recorded, grouped by reason: "DIO3, DIO4: set as an output". */
export function unavailableText(prefix: string, reasons: readonly (string | null)[]): string[] {
  const groups = new Map<string, string[]>();
  for (const [i, reason] of reasons.entries()) if (reason !== null) groups.set(reason, [...(groups.get(reason) ?? []), `${prefix}${i}`]);
  return [...groups].map(([reason, names]) => `${names.length === reasons.length ? `All ${prefix}` : names.join(', ')}: ${reason}`);
}
