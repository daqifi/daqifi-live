import type { Choice } from '../session/inputs.ts';
import type { Limits, Session } from '../session/session.ts';
import { MEMORY_FULL, type Recording, STOPPED } from '../session/recording.ts';
import type { RefusalError } from '../session/refusal.ts';
import type { Release } from '../transport/transport.ts';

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

export function boardText({ simulated, board, phase }: Session): { name: string; detail: string } {
  if (phase === 'closed') return { name: 'No board connected', detail: '' };
  return simulated
    ? { name: 'Demo board', detail: `Firmware ${board.firmware}` }
    : { name: board.partNumber === 'Nq1' ? 'Nyquist 1' : board.partNumber, detail: `On USB · Firmware ${board.firmware} · ${board.serial.slice(-6)}` };
}

/** How many analog inputs and digital lines are chosen. */
export function countInputs({ analog, digital }: Choice): number {
  let count = 0;
  for (let bits = analog | (digital << 16); bits !== 0; bits &= bits - 1) count++;
  return count;
}

/** What the person has to know before the next start, or about the recording that runs. */
export function notes(session: Session): string[] {
  const { phase, recording, limits, requestedHz, choice } = session;
  // The text at the end of the recording gives the cause, if there is one.
  if (phase === 'closed') {
    if (session.lostReason === null) return [];
    return [...(recording?.endReason === session.lostReason ? [] : [session.lostReason]), 'Plug the board in, then select Connect again.'];
  }
  if (phase === 'recording' && recording) {
    return [
      recording.silent && `No samples since ${duration(recording.store.latest)}. Check the board and its cable.`,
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
    choice.digital !== 0 && `At ${hertz(requestedHz)}, a pulse on a digital line can be missed if it is shorter than ${period(requestedHz)}.`,
  ].filter((note) => typeof note === 'string');
}

export interface Fact {
  name: string;
  value: string;
  state?: 'good' | 'warn' | 'bad';
}

/** The counts stay apart: one damaged part can also leave a gap. No count from the board is not the same as zero. */
export function lossText({ setup, measuredHz, missing, damaged, incomplete, discardedAtStop, lostAtEnds, boardDropped, boardAgrees, nothingLost, silent }: Recording): string {
  if (nothingLost) return 'None';
  const hz = measuredHz ?? setup.requestedHz;
  const count = (value: number | null, word: string): string | false => value !== null && value > 0 && `${grouped.format(value)} ${word}`;
  return [
    `${grouped.format(missing)} missing${missing / hz >= 0.1 ? ` (${grouped.format(missing / hz)} s)` : ''}`,
    count(damaged, 'damaged'),
    count(incomplete, 'incomplete'),
    count(lostAtEnds, 'lost at the start or the end'),
    count(discardedAtStop, 'discarded at the stop'),
    silent && 'no samples arrive now',
    boardDropped === null ? 'no count from the board' : (discardedAtStop === null || lostAtEnds === null) && 'the end is not checked',
    typeof boardDropped === 'number' && !boardAgrees && `the board says that it dropped ${boardDropped === 0 ? 'none' : grouped.format(boardDropped)}`,
  ].filter((part) => typeof part === 'string').join(' · ');
}

const SAVED = { no: 'No', 'download started': 'Download started', yes: 'Yes' } as const;

export function facts(recording: Recording): Fact[] {
  const { setup, samples, store, measuredHz, nothingLost, unbroken, saved, ended, secondsLeft } = recording;
  return [
    { name: 'Length', value: duration(store.latest) },
    { name: 'Samples', value: grouped.format(samples) },
    { name: 'Lost', value: lossText(recording), state: nothingLost ? 'good' : unbroken && !recording.lostAtEnds ? 'warn' : 'bad' },
    { name: 'Requested', value: hertz(setup.requestedHz) },
    { name: 'Measured', value: measuredHz === null ? 'not measured' : hertz(measuredHz) },
    ended
      ? { name: 'Saved', value: SAVED[saved], state: saved === 'yes' ? 'good' : undefined }
      : { name: 'Time left', value: duration(secondsLeft), state: secondsLeft < 60 ? 'warn' : undefined },
  ];
}

/** Why the recording ended, unless the person stopped it. Samples that came after the end are named too. */
export function endText({ memoryFull, nothingLost, late, endReason }: Recording): string {
  return [
    endReason !== null && endReason !== MEMORY_FULL && endReason !== STOPPED
      && `${endReason} The recording ended, and every sample that arrived is here.`,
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

export interface Question {
  title: string;
  text: string;
  link?: { text: string; href: string };
  /** The first one changes nothing. Escape means the same. */
  answers: [string, ...string[]];
  /** The answer that most people want, if it is not the first one. */
  usual?: number;
}

export const ADDRESS = 'https://live.daqifi.com';
const APP = { text: 'Get the DAQiFi app', href: 'https://daqifi.com/software/' };

/** What went wrong, and one step that helps. */
export function refusalText({ reason, found }: RefusalError): Question {
  switch (reason) {
    case 'recording to SD card': return {
      title: 'This board is recording to its SD card',
      text: 'Another program started that recording. If you stop it, the part up to now stays on the card.',
      answers: ['Leave it alone', 'Stop the recording and connect'],
    };
    case 'streaming over WiFi': return {
      title: 'This board is streaming over WiFi',
      text: 'Another program receives these samples. If you stop the stream, that program gets no more of them.',
      answers: ['Leave it alone', 'Stop the stream and connect'],
    };
    case 'stream in progress': return {
      title: 'This board is already sending samples',
      text: 'The board did not say where they go. If you stop the stream, a recording on its SD card can end too.',
      answers: ['Leave it alone', 'Stop the stream and connect'],
    };
    case 'another model': return {
      title: `This board is a ${found}`,
      text: 'This page supports the Nyquist 1. Use the DAQiFi app for this board.',
      link: APP,
      answers: ['Close'],
    };
    case 'firmware too old': return {
      title: 'The firmware of this board is too old',
      text: `The board has version ${found}, which does not report how fast it can sample. Update the firmware with the DAQiFi app, then connect again.`,
      link: APP,
      answers: ['Close'],
    };
    case 'SD logging still on': return {
      title: 'The SD card of this board is busy',
      text: 'The board did not turn its SD card recording off, so a stream could write over the last recording. Wait one minute, then connect again.',
      answers: ['Close'],
    };
    case 'port in use': return {
      title: 'Another program uses this board',
      text: 'Disconnect the board in the DAQiFi app or in the other browser tab, then connect again.',
      answers: ['Close'],
    };
    case 'no answer': return {
      title: 'The board did not answer',
      text: 'Unplug the board and plug it in again. Wait until it has started, then connect again.',
      answers: ['Close'],
    };
    case 'blocked by a setting': return {
      title: 'A setting of this browser blocks USB devices',
      text: `The administrator of this computer can add ${ADDRESS} to the setting SerialAskForUrls.`,
      link: { text: 'The setting, for administrators', href: 'https://chromeenterprise.google/policies/serial-ask-for-urls/' },
      answers: ['Close'],
    };
  }
}

/** Why this browser cannot connect a board, or null if it can. */
export function missingSupport({ secure, serial }: { secure: boolean; serial: boolean }): { text: string; link?: string } | null {
  if (!secure) return { text: 'The browser needs a secure address to connect a board. Open', link: ADDRESS };
  return serial ? null : { text: 'To connect a board, open this page in Chrome or Edge on a computer. The demo works in this browser.' };
}

export const isAndroid = (userAgent: string): boolean => userAgent.includes('Android');

/**
 * Below the buttons of the start page. Chrome on Android has Web Serial since version 148, but its list of boards stays
 * empty unless the maker of the phone opened its USB ports to the browser. The page cannot ask for that.
 */
export function startHint(userAgent: string): string {
  return isAndroid(userAgent)
    ? 'Most Android phones do not show USB boards to the browser. To connect a board, open this page in Chrome or Edge on a computer.'
    : 'No board here? The demo runs a simulated one on this page.';
}

/**
 * After a prompt that closed without a board, or null if there is nothing to add. Ubuntu installs Chromium as a snap,
 * and its prompt stays empty until the person gives it access to USB. The page cannot see why the prompt closed.
 */
export function closedPromptHelp(userAgent: string): { text: string; command: string; after: string } | null {
  if (!userAgent.includes('Linux') || isAndroid(userAgent)) return null; // ChromeOS says CrOS
  return {
    text: 'No board in the list? If Chromium is a snap, run',
    command: 'sudo snap connect chromium:raw-usb',
    after: 'and start it again. This gives Chromium access to all USB devices.',
  };
}

/** Before an unsaved recording is lost. */
export function discardQuestion({ saved, ended }: Recording, action: string): Question {
  return saved === 'download started' ? {
    title: 'Is the file complete?',
    text: 'The browser does not tell this page if the download was completed. Look for the file in your downloads. If you go on, the file stays, and the page removes its own copy.',
    answers: ['Go back', action],
  } : {
    title: 'This recording is not saved',
    text: `It is only in this page. If you go on, it is lost. To save it, go back and select ${ended ? '' : 'Stop, and then '}Save CSV.`,
    answers: ['Go back', action],
  };
}

/** What is different on the board after the release, or null if nothing is. */
export function releaseText({ notRestored, sdLoggingTurnedOff }: Release): Question | null {
  if (notRestored.length === 0 && !sdLoggingTurnedOff) return null;
  return {
    title: 'The board is disconnected',
    text: [
      notRestored.length > 0 && `The board did not confirm its earlier settings for ${listed(notRestored)}. Restart the board to be sure.`,
      sdLoggingTurnedOff && 'Recording to the SD card was on before. It is off now, because the next USB stream would write over the last recording.',
    ].filter((sentence) => typeof sentence === 'string').join(' '),
    answers: ['Close'],
  };
}

const listed = (names: string[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
