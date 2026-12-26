import { FrameDecoder } from '../protocol/frames.ts';
import { Scpi, START_QUESTION, STREAM_QUESTION, type StreamAnswer, findStreamAnswer, parseStats, scpiError } from '../protocol/scpi.ts';
import { type BoardStatus, voltsPerCode } from '../protocol/status.ts';
import { type Release, type Transport, TransportError } from '../transport/transport.ts';
import { type AvailableInputs, availableMask, channelsOf, type Choice, INPUT_COUNT, sendsDigitalInTime, UNAVAILABLE } from './inputs.ts';
import { Recording, STOPPED } from './recording.ts';
import { type Refusal, RefusalError } from './refusal.ts';
import { type Setting, SETTINGS, settingNames } from './settings.ts';

/** The board's highest rates for the chosen inputs, with its monitoring on and with it paused. */
export interface Limits {
  monitored: number;
  paused: number;
}

export type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'releasing' | 'closed';

export interface SessionOptions {
  limitBytes: number;
  /** What is wired to the inputs, if the page knows. */
  labels?: { analog: readonly string[]; digital: readonly string[] };
  /** Something changed that the page may show. New samples do not call it. */
  onChange?(): void;
  /** `reason` is null after `close()`, or says why the link was lost. */
  onClosed?(reason: string | null): void;
}

/** The person has to allow this first: it would replace real signals that are not saved. */
export class UnsavedRecordingError extends Error {
  override readonly name = 'UnsavedRecordingError';
}

const REPLY_MS = 2000;
/** Behind the first two periods: the board has no values yet at the end of the first one. */
const FIRST_SAMPLE_MS = 2000;
const LINE_REPLY_MS = 500;
const STOP_MS = 3000;
const ANSWER_MS = 500;
/** A stop first lets the board close the file on its SD card. */
const STOP_OTHER_MS = 10_000;
const POWER_MS = 12_000;
const SD_CLOSE_MS = 10_000;
const RETRY_MS = 500;
const QUIET_MS = 100;
const QUIET_WAITS = 4;
/** A running stream without samples for this long, and two periods, is silent. */
const SILENCE_MS = 2000;
const WATCH_MS = 500;
/** How many looks at a silent stream lie between two questions to the board. */
const WATCHES_PER_QUESTION = 8;

/** One board, from the connection to its release: the inputs, the rate and the recordings. */
export class Session {
  board!: BoardStatus;
  available: AvailableInputs = { analog: [], digital: [] };
  /** What the person chose. The board can be some clicks behind. */
  choice: Choice = { analog: 0, digital: 0 };
  /** Null while nothing is chosen, and when the board did not report a rate. */
  limits: Limits | null = null;
  /** The board was asked for its highest rate and did not give one. */
  limitUnknown = false;
  requestedHz = 100;
  phase: Phase = 'idle';
  /** The recording on the screen: the one that runs, or the last one. */
  recording: Recording | null = null;
  /** The board did not confirm the last stop. */
  mayStillStream = false;
  /** The board did not confirm that its monitoring is on again. */
  monitoringUnconfirmed = false;

  private readonly transport: Transport;
  private readonly options: SessionOptions;
  private readonly decoder: FrameDecoder;
  private readonly encoder = new TextEncoder();
  private readonly textDecoder = new TextDecoder('latin1');

  /** Text while commands are answered, samples while the board streams. The two never mix on USB. */
  private reading: 'text' | 'samples' | 'answer' | 'nothing' = 'text';
  private answer: StreamAnswer | null = null;
  /** The settings as the page found them, and those that it has written since. */
  private readonly found = new Map<Setting, number>();
  private readonly written = new Map<Setting, number>();
  /** SD logging was on, and what became of it. */
  private sdLogging: 'was off' | 'turned off' | 'not confirmed' | 'still on' = 'was off';
  /** Why the link was lost, or null. */
  lostReason: string | null = null;
  private partial = '';
  private lines: string[] = [];
  /** How often data has arrived. */
  private chunks = 0;
  /** The board's last answer, between the samples, whether it streams. */
  private streaming: boolean | null = null;
  private wake: (() => void) | null = null;
  /** Where samples go. It becomes `recording` when the first one arrives. */
  private target: Recording | null = null;
  private applying: Promise<void> | null = null;
  private choiceChanged = false;
  private stopping: Promise<void> | null = null;
  private watch: ReturnType<typeof setInterval> | undefined;

  constructor(transport: Transport, options: SessionOptions) {
    this.transport = transport;
    this.options = options;
    this.decoder = new FrameDecoder({
      sample: (sample) => {
        const { target } = this;
        if (!target) return true;
        if (!target.add(sample)) return false;
        if (target.samples === 1 && this.recording !== target) this.recording = target;
        if (target.late === 1 && target.memoryFull) void this.stop();
        return true;
      },
      damaged: () => this.target?.addDamage(),
      status: (status) => {
        this.board = status;
      },
      streaming: (on) => {
        this.streaming = on;
      },
      answer: (now) => {
        this.answer = now;
      },
    });
  }

  get simulated(): boolean {
    return this.transport.kind === 'simulated';
  }

  /** Whether a rate makes the board pause its own voltage and temperature readings. */
  pausesMonitoring(hz: number): boolean {
    return this.limits !== null && this.monitoringFound && hz > this.limits.monitored;
  }

  /**
   * Opens the link, looks at the board and prepares it. Another program can be at work on it, so the page
   * changes nothing before it knows that. `allowStopOf` is the refusal that the person read and answered with
   * permission to stop that stream.
   */
  async open({ allowStopOf }: { allowStopOf?: Refusal } = {}): Promise<void> {
    await this.transport.open({
      onData: (chunk) => this.onData(chunk),
      onCut: () => this.onCut(),
      onClosed: (reason) => this.onClosed(reason),
    });
    try {
      await this.endOtherStream(allowStopOf);
      await this.identify();
      await this.prepare();
      await this.readAvailableInputs();
      if (this.isClosed()) throw this.lossError();
    } catch (error) {
      if (this.isClosed()) throw this.lossError();
      const release = await this.letGo();
      if (this.lostReason !== null) throw this.lossError(); // it was already on its way out
      if (error instanceof TransportError) error.release = release;
      throw error;
    }
  }

  private lossError(): TransportError {
    const error = new TransportError(this.lostReason ?? LOST);
    error.release = this.lostRelease();
    return error;
  }

  /** A board that lost its power has its own settings again. For one on a battery, see `continue`. SD logging stays off on both. */
  private lostRelease(): Release {
    return { notRestored: this.sdLogging === 'not confirmed' ? ['SD card recording'] : [], sdLoggingTurnedOff: this.sdLogging === 'turned off' };
  }

  /** Looks for a stream that this page did not start, and stops it if that takes nothing from anyone. */
  private async endOtherStream(allowed: Refusal | undefined): Promise<void> {
    const heard = this.chunks;
    const state = await this.askForStream(STOP_MS);
    if (state === null && this.chunks === heard) throw new RefusalError('no answer');
    if (state?.streaming === false) return;
    const reason: Refusal | null = state === null ? 'stream in progress'
      : state.target === 1 ? 'streaming over WiFi'
      : state.sdLogging === false && state.target === 0 ? null
      : state.sdLogging === null ? 'stream in progress' : 'recording to SD card';
    if (reason !== null && reason !== allowed) throw new RefusalError(reason);
    await this.send(Scpi.stop, STOP_OTHER_MS);
    if ((await this.askForStream(STOP_OTHER_MS, (now) => !now.streaming)) === null) throw new RefusalError('stream in progress');
  }

  /** Asks until an answer is the one that is wanted. Null = none was, in this time. */
  private async askForStream(limitMs: number, wanted: (now: StreamAnswer) => boolean = () => true): Promise<StreamAnswer | null> {
    this.clearText();
    this.answer = null;
    this.reading = 'answer';
    const arrived = (): boolean => this.answer !== null && wanted(this.answer);
    // The first question can be lost: an old stream still fills the buffers of the board, or another program left
    // half a command. Never send an empty line first, because that would run the half command.
    for (let waited = 0; waited < limitMs && !arrived() && !this.isClosed(); waited += ANSWER_MS) {
      if (!(await this.trySend(STREAM_QUESTION))) break;
      await this.until(arrived, ANSWER_MS);
    }
    const answer = arrived() ? (this.answer as StreamAnswer | null) : null;
    if (answer?.streaming === false) await this.untilQuiet(REPLY_MS); // the answers to earlier questions
    this.reading = 'text';
    this.clearText();
    return answer;
  }

  private async identify(): Promise<void> {
    await this.readStatus();
    const { partNumber, firmware } = this.board;
    if (partNumber !== 'Nq1') throw new RefusalError('another model', partNumber.replace(/^Nq/, 'Nyquist '));
    // Older firmware does not answer, and neither does a board whose reply was lost. So one silence proves nothing.
    if ((await this.readHighestRate({ orZero: true }) ?? await this.readHighestRate({ orZero: true })) !== null) return;
    // Every version answers this one, so a second silence is about the board and not about its version.
    throw (await this.stillAnswers()) ? new RefusalError('firmware too old', firmware) : new RefusalError('no answer');
  }

  private async prepare(): Promise<void> {
    for (const setting of settingNames) this.found.set(setting, Number(await this.ask(SETTINGS[setting].query, isNumber)));
    // The target stays on USB (0), which means "the connection that the start comes from". WiFi can be there only because
    // the last stream went over WiFi, and a stream that is started over USB would then go to nobody. A stream to the card
    // needs SD logging, and that stays off.
    this.found.set('target', 0);
    const sdLoggingFound = (await this.ask(Scpi.sdLoggingState, isNumber)) === '1';
    await this.clearErrors();
    await this.write('echo', -1);
    if (!(await this.turnSdLoggingOff(sdLoggingFound))) throw new RefusalError('SD logging still on');
    if (this.found.get('power') === 0) {
      await this.write('power', 1);
      if (!(await this.retry(POWER_MS, async () => (await this.ask(Scpi.powerState, isNumber)) !== '0'))) {
        throw new TransportError('The board did not switch on. Unplug it, plug it in again and connect again.');
      }
    }
    await this.confirm('format', 0);
    await this.confirm('target', 0);
  }

  /** An old error would look like the answer to the next change. */
  private async clearErrors(): Promise<void> {
    for (let i = 0; i < 32 && scpiError(await this.ask(Scpi.nextError, isError))!.code !== 0; i++);
  }

  /**
   * With SD logging on, the firmware would write each stream over the last recording on the card. The board refuses
   * while it still closes a file. The state tells, and the error is out of the queue. False = it stayed on.
   */
  private async turnSdLoggingOff(found: boolean): Promise<boolean> {
    if (found) this.sdLogging = 'not confirmed';
    const off = await this.retry(SD_CLOSE_MS, async () => {
      await this.command(Scpi.sdLoggingOff).catch(() => {});
      return (await this.ask(Scpi.sdLoggingState, isNumber)) === '0';
    });
    if (!off) this.sdLogging = 'still on';
    else if (found) this.sdLogging = 'turned off';
    return off;
  }

  /**
   * Another program can have used the board since the page connected, over WiFi for example. So each start looks
   * again: nothing may stream, SD logging must be off, and the board must have the inputs that the page names.
   * It puts right what it can.
   */
  private async prepareStart(): Promise<void> {
    const now = await this.askForStream(STOP_MS);
    if (now === null) throw new TransportError('The board did not say if it is free, so nothing was started. Try again.');
    if (now.streaming) throw new TransportError(TAKEN);
    if (now.sdLogging !== false && !(await this.turnSdLoggingOff(true))) {
      throw new TransportError('The SD card of the board is busy. Wait one minute, then start again.');
    }
    const { analog, digital } = this.choice;
    const wanted: [Setting, number][] = [
      ['echo', -1], ['target', 0], ['format', 0], ['monitoring', this.monitoringFound ? 1 : 0], ['analog', analog], ['digital', digital !== 0 ? 1 : 0],
    ];
    for (const [setting, value] of wanted) {
      if (Number(await this.ask(SETTINGS[setting].query, isNumber)) !== value) await this.confirm(setting, value);
      if (setting === 'monitoring') this.monitoringUnconfirmed = false;
    }
    await this.checkDigitalLines();
  }

  /** The board sends 0 for a line that it no longer reads, with no mark. That would look like a real low. */
  private async checkDigitalLines(): Promise<void> {
    const gone: string[] = [];
    for (const line of channelsOf(this.choice.digital)) {
      let reason = await this.askForLine(line);
      if (reason === UNAVAILABLE.silent) reason = await this.askForLine(line); // one answer can be lost
      this.available.digital[line] = reason;
      if (reason !== null) gone.push(`DIO${line} cannot be recorded now (${reason}).`);
    }
    if (gone.length > 0) throw new TransportError(`${gone.join(' ')} Check the inputs, then start again.`);
  }

  /**
   * The last look, with nothing between it and the start. The firmware runs the commands from USB and from WiFi in
   * two tasks, so another program can still get in between the answer and the start. Only a person can rule that out.
   */
  private async checkStart(monitoringPaused: boolean): Promise<void> {
    const { analog, digital } = this.choice;
    const monitoring = this.monitoringFound && !monitoringPaused;
    const answer = await this.ask(START_QUESTION, (line) => /^[01];/.test(line)).catch((error: unknown) => {
      if (!(error instanceof TransportError) || this.isClosed()) throw error;
      throw new TransportError('The board did not confirm its settings, so nothing was started. Try again.');
    });
    if (answer.startsWith('1')) throw new TransportError(TAKEN);
    if (answer !== `0;0;0;-1;0;${monitoring ? 1 : 0};${analog};${digital !== 0 ? 1 : 0}`) throw new TransportError(CHANGED);
  }

  /** Tries until it worked, with a pause between two tries. False = it did not work in this time. */
  private async retry(limitMs: number, attempt: () => Promise<boolean>): Promise<boolean> {
    for (const limit = performance.now() + limitMs; ;) {
      if (await attempt()) return true;
      if (performance.now() >= limit) return false;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }

  /** The inputs that the board had when the page found it. */
  get analogFound(): number {
    return this.found.get('analog') ?? 0;
  }

  /** After a lost connection: if this is the same board, what the page did to it before still counts. */
  continue(earlier: Session): boolean {
    const { serial } = this.board;
    if (!/[^0]/.test(serial) || earlier.board.serial !== serial) return false; // two boards without a number are not the same one
    if (earlier.sdLogging === 'turned off') this.sdLogging = 'turned off';
    // A board on a battery keeps what the page wrote. After a restart, it has settings of its own again.
    for (const [setting, value] of earlier.written) {
      if (this.found.get(setting) !== value) continue;
      this.found.set(setting, earlier.found.get(setting)!);
      if (!this.written.has(setting)) this.written.set(setting, value);
    }
    this.requestedHz = earlier.requestedHz;
    return true;
  }

  /** Lets go of the board, with the settings that it had before. */
  async release(): Promise<Release> {
    if (this.isClosed()) return this.lostRelease();
    await this.stop().catch(() => {});
    if (!this.isClosed()) this.phase = 'releasing'; // a choice now would mix its replies with the ones of the restore
    this.options.onChange?.();
    await this.applying?.catch(() => {});
    return this.letGo();
  }

  private async letGo(): Promise<Release> {
    const notRestored = await this.restore();
    if (this.sdLogging === 'not confirmed') notRestored.push('SD card recording');
    await this.transport.close();
    return { notRestored, sdLoggingTurnedOff: this.sdLogging === 'turned off' };
  }

  /** Puts back each setting that the page has written, and reads it. Returns the names of those that are not back. */
  private async restore(): Promise<string[]> {
    const names: string[] = [];
    if (this.mayStillStream) {
      await this.endOldStream().catch(() => {});
      if (this.mayStillStream) names.push('the stream, which can still run');
    }
    let unanswered = 0;
    for (const setting of settingNames.filter((one) => this.written.has(one))) {
      // Two in a row without an answer: the rest would only make the person wait.
      if (this.isClosed() || unanswered === 2 || this.reading !== 'text') {
        names.push(SETTINGS[setting].name);
        continue;
      }
      try {
        const { query } = SETTINGS[setting];
        const found = this.found.get(setting)!;
        if (Number(await this.ask(query, isNumber)) !== found) {
          await this.write(setting, found);
          if (Number(await this.ask(query, isNumber)) !== found) names.push(SETTINGS[setting].name);
        }
        unanswered = 0;
      } catch (error) {
        if (!(error instanceof TransportError)) throw error;
        names.push(SETTINGS[setting].name);
        // A late reply would look like the answer to the next question. The error queue has a reply of its own.
        unanswered = (await this.stillAnswers()) ? unanswered + 1 : 2;
      }
    }
    return names;
  }

  private async stillAnswers(): Promise<boolean> {
    try {
      await this.ask(Scpi.nextError, isError);
      return true;
    } catch (error) {
      if (!(error instanceof TransportError)) throw error;
      return false;
    }
  }

  private async write(setting: Setting, value: number): Promise<void> {
    this.written.set(setting, value);
    await this.command(SETTINGS[setting].set(value), setting === 'power' && value === 0 ? POWER_MS : REPLY_MS);
  }

  /** Writes a setting and reads it back. A command can be lost without an error. */
  private async confirm(setting: Setting, value: number): Promise<void> {
    await this.write(setting, value);
    const { name, query } = SETTINGS[setting];
    if (Number(await this.ask(query, isNumber)) !== value) throw new TransportError(`The board did not take the change of ${name}.`);
  }

  // --- inputs and rate ----------------------------------------------------------------------------

  /**
   * Chooses the inputs. It can be called again while the board still answers the last call: the board
   * then gets the newest choice, and none is lost. Resolves when the board has answered.
   */
  choose(next: Choice): Promise<void> {
    if (this.phase !== 'idle') return Promise.reject(new TransportError('Stop the recording to change the inputs.'));
    this.choice = {
      analog: next.analog & availableMask(this.available.analog),
      digital: next.digital & availableMask(this.available.digital),
    };
    this.choiceChanged = true;
    this.applying ??= this.applyChoice();
    this.options.onChange?.();
    return this.applying;
  }

  private async applyChoice(): Promise<void> {
    try {
      while (this.choiceChanged) {
        this.choiceChanged = false;
        let limits: Limits | null;
        try {
          limits = await this.readLimits(this.choice);
        } catch (error) {
          if (this.choiceChanged && !this.isClosed()) continue;
          // The board can still have the inputs from before, and their samples would get the wrong names.
          this.limits = null;
          this.limitUnknown = true;
          throw error;
        }
        if (this.choiceChanged) continue;
        this.limits = limits;
        if (limits && this.requestedHz > limits.paused) this.requestedHz = limits.paused;
      }
    } finally {
      this.applying = null;
      this.options.onChange?.();
    }
  }

  /** Sets the inputs on the board and asks how fast it can sample them. */
  private async readLimits({ analog, digital }: Choice): Promise<Limits | null> {
    this.limitUnknown = false;
    if (this.mayStillStream) await this.endOldStream();
    await this.confirm('analog', analog);
    // With a port that another program left on, the board would send and count digital readings that nobody chose.
    if (availableMask(this.available.digital) !== 0 || this.found.get('digital') !== 0) await this.confirm('digital', digital !== 0 ? 1 : 0);
    if (analog === 0 && digital === 0) return null;
    // Each limit belongs to a state of the monitoring, so the board has to confirm that state first.
    let paused: number | null;
    try {
      await this.confirm('monitoring', 0);
      paused = await this.readHighestRate();
    } finally {
      if (this.monitoringFound) await this.resumeMonitoring();
    }
    if (this.isClosed()) throw new TransportError(LOST);
    if (this.monitoringUnconfirmed) {
      throw new TransportError('The board did not confirm that its voltage and temperature checks are on again. Choose the inputs again.');
    }
    const monitored = this.monitoringFound ? await this.readHighestRate() : paused;
    if (paused !== null && monitored !== null) return { paused, monitored };
    this.limitUnknown = true;
    return null;
  }

  /** Null = the board did not give one. With no input it gives 0, which only `orZero` takes for an answer. */
  private async readHighestRate({ orZero = false } = {}): Promise<number | null> {
    try {
      const hz: unknown = JSON.parse(await this.ask(Scpi.capabilities, (line) => line.startsWith('{'))).streaming?.current_max_rate_hz;
      if (typeof hz !== 'number' || !(hz > 0 || (hz === 0 && orZero))) return null;
      return hz === 5860 ? 5859 : hz; // at 5,860 Hz, the time stamps of the board fit two different gaps
    } catch (error) {
      if (error instanceof TransportError || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  private async readAvailableInputs(): Promise<void> {
    const count = Math.min(INPUT_COUNT, this.board.analogInputs);
    this.available.analog = Array.from({ length: count }, () => null);
    if (!sendsDigitalInTime(this.board.firmware)) {
      this.available.digital = Array.from({ length: INPUT_COUNT }, () => UNAVAILABLE.firmware);
      return;
    }
    const reasons: (string | null)[] = [];
    for (let line = 0; line < INPUT_COUNT; line++) reasons.push(await this.askForLine(line));
    this.available.digital = reasons;
  }

  /** Why the board cannot record this digital line now, or null if it can. */
  private async askForLine(line: number): Promise<string | null> {
    // The queue answers after the query, so its reply also tells that the query has none.
    this.lines = [];
    await this.send(`${Scpi.digitalDirection(line)}\r\n${Scpi.nextError}`);
    const answered = await this.until(() => this.lines.some(isError), LINE_REPLY_MS);
    const direction = this.lines.find(isFlag);
    const refused = answered && scpiError(this.lines.find(isError)!)!.code !== 0;
    if (!answered) await this.untilQuiet(REPLY_MS);
    return refused ? UNAVAILABLE.owned : direction === undefined ? UNAVAILABLE.silent : direction === '1' ? UNAVAILABLE.output : null;
  }

  // --- recording ----------------------------------------------------------------------------------

  /** Starts a recording. Resolves when its first sample is in. */
  async start({ replaceUnsaved = false } = {}): Promise<void> {
    if (this.phase !== 'idle') return;
    if (this.recording?.irreplaceable && !replaceUnsaved) throw new UnsavedRecordingError();
    this.phase = 'starting';
    this.options.onChange?.();
    try {
      await this.applying;
      if (!this.limits) {
        throw new TransportError(this.limitUnknown ? 'The board did not confirm the inputs. Choose them again.' : 'Choose at least one input.');
      }
      if (this.mayStillStream) await this.endOldStream();
      await this.prepareStart();
      const pause = this.pausesMonitoring(this.requestedHz);
      try {
        if (pause) await this.confirm('monitoring', 0);
        await this.checkStart(pause);
        await this.startStream(this.newRecording(pause));
      } catch (error) {
        if (pause && !this.mayStillStream) await this.resumeMonitoring();
        throw error;
      }
      // The memory limit, or a lost link, can have ended it already.
      if (this.phase === 'starting') {
        this.phase = 'recording';
        this.watchStream(this.recording!);
      }
    } catch (error) {
      if (this.phase === 'starting' && this.reading === 'text') await this.clearErrors().catch(() => {}); // from questions that a running stream refused
      if (this.phase === 'starting') {
        this.phase = 'idle';
        // A line that is not available any more leaves the choice, and the rates change with it.
        if (this.choice.digital & ~availableMask(this.available.digital)) await this.choose(this.choice).catch(() => {});
      }
      // The board can be unplugged at any time, also during the lines above.
      if (this.isClosed()) throw new TransportError(this.lostReason ?? LOST);
      throw error;
    } finally {
      this.options.onChange?.();
    }
  }

  private newRecording(monitoringPaused: boolean): Recording {
    const { board, choice, options } = this;
    return new Recording({
      analog: channelsOf(choice.analog).map((channel) => ({
        name: `AI${channel}`, channel, label: options.labels?.analog[channel] ?? '', ...voltsPerCode(board, channel),
      })),
      digital: channelsOf(choice.digital).map((channel) => ({
        name: `DIO${channel}`, channel, label: options.labels?.digital[channel] ?? '',
      })),
      requestedHz: this.requestedHz, timestampHz: board.timestampHz, adcCodes: board.adcCodes, monitoringPaused,
      firmware: board.firmware, simulated: this.simulated, limitBytes: options.limitBytes,
    });
  }

  private async startStream(next: Recording): Promise<void> {
    this.decoder.reset('samples');
    this.target = next;
    this.reading = 'samples';
    // Only a sample proves the start. A transport can report late that the board took the command, or never.
    void this.trySend(Scpi.start(this.requestedHz));
    if (await this.until(() => next.samples > 0, FIRST_SAMPLE_MS + 2000 / this.requestedHz)) return;
    if (this.isClosed()) throw new TransportError(LOST);
    // No sample: the board refused, and its error queue says why. A stream to somewhere else is not from this page.
    this.target = null;
    const end = await this.stopStream();
    this.mayStillStream = end === 'unconfirmed';
    if (end === 'taken') throw new TransportError(TAKEN);
    if (this.mayStillStream) throw new TransportError(`The board sent no samples and did not confirm the stop. ${CAN_STREAM}`);
    const refusal = scpiError(await this.ask(Scpi.nextError, isError))!;
    throw new TransportError(refusal.code === 0
      ? 'The board accepted the start but sent no samples.'
      : `The board refused to start: ${refusal.text} (${refusal.code}).`);
  }

  /**
   * A stream can end without a word: another program stops it, or the computer sleeps and the board stays silent
   * after that. The old values on the screen would then look like new ones. A page that hangs does not count,
   * because this counts its own looks at the stream and not the time.
   */
  private watchStream(recording: Recording): void {
    const allowed = Math.ceil((SILENCE_MS + 2000 / this.requestedHz) / WATCH_MS);
    let samples = 0;
    let looks = 0;
    this.watch = setInterval(() => {
      if (recording.samples !== samples) {
        ({ samples } = recording);
        looks = 0;
        if (recording.silent) this.options.onChange?.();
        recording.silent = false;
        return;
      }
      if (++looks < allowed) return;
      if (!recording.silent) {
        recording.silent = true;
        this.answer = null;
        this.options.onChange?.();
      }
      if (this.decoder.endsWithReply) this.decoder.finish();
      const now = this.answer;
      if (now && !(now.streaming && isOurs(now))) void this.stop('The board stopped sending samples. Another program can have stopped it.');
      else if ((looks - allowed) % WATCHES_PER_QUESTION === 0) void this.trySend(STREAM_QUESTION);
    }, WATCH_MS);
  }

  /** Ends the recording. A second call, also from the memory limit, waits for the same stop. */
  stop(reason = STOPPED): Promise<void> {
    if (this.stopping) return this.stopping;
    if (!this.target || this.phase === 'closed') return Promise.resolve();
    this.stopping = this.finish(this.target, reason).finally(() => {
      this.stopping = null;
      this.options.onChange?.();
    });
    return this.stopping;
  }

  private async finish(recording: Recording, reason: string): Promise<void> {
    clearInterval(this.watch);
    this.phase = 'stopping';
    this.options.onChange?.();
    const end = await this.stopStream((how) => {
      if (how === 'stopped') this.decoder.finish(); // else the last message is not cut off: more of it comes
      recording.end(how === 'taken' ? 'Another program started its own stream on this board.' : reason);
      this.target = null;
    });
    const stopped = end === 'stopped';
    this.mayStillStream = end === 'unconfirmed';
    const { dropped, discarded, due } = stopped ? await this.readBoardCounts(recording) : NO_COUNTS;
    recording.boardDropped = dropped;
    recording.compare(due);
    // A full memory ends the recording before the board stops, so that rest is not a part of it.
    if (!recording.memoryFull) recording.discardedAtStop = discarded;
    if (stopped && recording.setup.monitoringPaused) await this.resumeMonitoring();
    if (end === 'taken' && recording.setup.monitoringPaused) this.monitoringUnconfirmed = true; // the next start does it
    if (!this.isClosed()) this.phase = 'idle';
  }

  /**
   * Stops the stream of this page, and asks right behind it whether the board streams. The board sends its last
   * sample before it answers, so the answer ends the stream. A silence cannot show that: at 1 Hz it is normal, and
   * a page that hangs sees one too. `onEnd` runs when no more samples are read.
   *
   * Another program can have taken over the board. So this is the only place that stops a stream after the page has
   * connected, and it asks first. Without an answer it stops nothing.
   */
  private async stopStream(onEnd?: (end: StreamEnd) => void): Promise<StreamEnd> {
    this.answer = null;
    await this.askInStream(STREAM_QUESTION, STREAM_QUESTION, () => this.answer !== null);
    const now = this.answer as StreamAnswer | null;
    this.streaming = now?.streaming ?? null;
    if (now?.streaming && isOurs(now)) {
      this.streaming = null;
      await this.askInStream(`${Scpi.stop}\r\n${Scpi.streamState}`, Scpi.streamState, () => this.streaming !== null);
    }
    const end = now?.streaming && !isOurs(now) ? 'taken' : this.streaming === false ? 'stopped' : 'unconfirmed';
    const quiet = end !== 'unconfirmed' && await this.untilQuiet(REPLY_MS);
    onEnd?.(end);
    this.reading = end === 'stopped' || quiet ? 'text' : 'nothing';
    this.clearText();
    return end;
  }

  /** Asks between the samples, which the page still takes. `again` is for an answer that was lost. */
  private async askInStream(question: string, again: string, arrived: () => boolean): Promise<void> {
    this.decoder.expectAnswer();
    let sent = await this.trySend(question);
    // Rounds and not a time, so that a page that hangs still reads what waited meanwhile.
    for (let round = 1; sent && !arrived() && round <= STOP_MS / QUIET_MS && !this.isClosed(); round++) {
      const before = this.chunks;
      if (await this.until(arrived, QUIET_MS)) return;
      if (this.chunks === before && this.decoder.endsWithReply) this.decoder.finish();
      else if (round % 5 === 0) sent = await this.trySend(again);
    }
  }

  /** The board's own counts for the last stream. Null for a count that did not arrive as a number: it is not zero. */
  private async readBoardCounts({ setup }: Recording): Promise<BoardCounts> {
    this.lines = [];
    if (!(await this.trySend(Scpi.streamStats))) return NO_COUNTS;
    // The lines come in one burst, so quiet means that all of them are here.
    await this.until(() => parseStats(this.lines).QueueDroppedSamples !== undefined, REPLY_MS);
    await this.untilQuiet(REPLY_MS);
    const {
      QueueDroppedSamples: queue, DioDroppedSamples: digital = setup.digital.length === 0 ? 0 : undefined,
      StopDiscardedSamples: analogTail, StopDiscardedDioSamples: digitalTail, TotalSamplesStreamed: taken,
    }: Record<string, number | undefined> = parseStats(this.lines);
    return {
      dropped: queue === undefined || digital === undefined ? null : queue + digital,
      // The analog and the digital part of one sample have a count each. Older firmware has neither.
      discarded: analogTail === undefined || digitalTail === undefined ? null : Math.max(analogTail, digitalTail),
      // One for each tick, also when only digital lines are on. The board sends each in one message.
      due: taken === undefined || queue === undefined || analogTail === undefined ? null : taken + queue - analogTail,
    };
  }

  private async resumeMonitoring(): Promise<void> {
    try {
      await this.write('monitoring', 1);
      this.monitoringUnconfirmed = (await this.ask(Scpi.monitoringState, isFlag)) !== '1';
    } catch (error) {
      if (!(error instanceof TransportError)) throw error;
      this.monitoringUnconfirmed = true;
    }
  }

  /** Before a new start: the last stop was not confirmed. */
  private async endOldStream(): Promise<void> {
    this.reading = 'samples';
    this.decoder.reset('samples');
    const end = await this.stopStream();
    if (end === 'unconfirmed') throw new TransportError(`The board did not confirm the stop. ${CAN_STREAM}`);
    this.mayStillStream = false;
    if (end === 'taken') throw new TransportError(TAKEN);
    if (this.monitoringFound) await this.resumeMonitoring();
  }

  // --- link ---------------------------------------------------------------------------------------

  private get monitoringFound(): boolean {
    return this.found.get('monitoring') !== 0;
  }

  private isClosed(): boolean {
    return this.phase === 'closed';
  }

  /** The rest of a message is lost. A later one must not complete it. */
  private onCut(): void {
    if (this.reading === 'samples') this.decoder.finish();
    this.partial = '';
  }

  private onClosed(reason: string | null): void {
    clearInterval(this.watch);
    this.phase = 'closed';
    this.lostReason = reason;
    this.decoder.finish();
    this.target?.end(reason ?? STOPPED);
    if (this.target) this.target.boardDropped = this.target.discardedAtStop = this.target.lostAtEnds = null;
    this.target = null;
    this.wake?.();
    this.options.onClosed?.(reason);
    this.options.onChange?.();
  }

  private onData(chunk: Uint8Array): void {
    this.chunks++;
    if (this.reading === 'samples') {
      this.decoder.push(chunk);
    } else if (this.reading === 'answer') {
      this.partial += this.textDecoder.decode(chunk);
      this.answer = findStreamAnswer(this.partial) ?? this.answer;
      this.partial = this.partial.slice(-64); // an answer can come in two parts
    } else if (this.reading === 'text') {
      this.partial += this.textDecoder.decode(chunk);
      const parts = this.partial.split('\r\n');
      this.partial = parts.pop()!;
      this.lines.push(...parts.filter((line) => line !== ''));
    }
    this.wake?.();
  }

  private clearText(): void {
    this.lines = [];
    this.partial = '';
  }

  /** A board that has stopped reading would keep the page waiting for ever. */
  private async send(command: string, limitMs = REPLY_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TransportError(`The board did not take ${command}.`)), limitMs);
    });
    try {
      await Promise.race([this.transport.write(this.encoder.encode(`${command}\r\n`)), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** False = the board did not take it, or the link is gone. */
  private async trySend(command: string): Promise<boolean> {
    try {
      await this.send(command);
      return true;
    } catch (error) {
      if (!(error instanceof TransportError)) throw error;
      return false;
    }
  }

  /** Sends a query and returns the first line that `matches`. */
  private async ask(query: string, matches: (line: string) => boolean, limitMs = REPLY_MS): Promise<string> {
    this.lines = [];
    await this.send(query);
    let answer: string | undefined;
    if (await this.until(() => (answer = this.lines.find(matches)) !== undefined, limitMs)) return answer!;
    throw new TransportError(this.isClosed() ? LOST : `The board did not answer ${query}.`);
  }

  /** Sends a command that has no reply, and asks the error queue whether the board took it. */
  private async command(command: string, limitMs = REPLY_MS): Promise<void> {
    await this.send(command, limitMs);
    const verdict = scpiError(await this.ask(Scpi.nextError, isError, limitMs))!;
    if (verdict.code !== 0) throw new TransportError(`The board refused ${command}: ${verdict.text} (${verdict.code}).`);
  }

  private async readStatus(): Promise<void> {
    this.reading = 'samples';
    this.decoder.reset('reply');
    await this.send(Scpi.statusFrame);
    const arrived = await this.until(() => this.board !== undefined, REPLY_MS);
    await this.untilQuiet(REPLY_MS); // the CR LF behind the frame
    this.reading = 'text';
    if (!arrived) throw new RefusalError('no answer');
  }

  /**
   * Waits until nothing has arrived for a moment. False = data still arrived after `limitMs`.
   * The moment is several short waits: when the page hangs, one wait can end before the data that is due.
   */
  private async untilQuiet(limitMs: number): Promise<boolean> {
    const limit = performance.now() + limitMs;
    for (let quiet = 0; quiet < QUIET_WAITS;) {
      const before = this.chunks;
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS / QUIET_WAITS));
      quiet = this.chunks === before ? quiet + 1 : 0;
      if (quiet === 0 && performance.now() >= limit) return false;
    }
    return true;
  }

  private async until(condition: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (!condition()) {
      const left = deadline - performance.now();
      if (left <= 0 || this.isClosed()) return false;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
    return true;
  }
}

/** What the board counted in its last stream. Null = it did not say. */
interface BoardCounts {
  dropped: number | null;
  discarded: number | null;
  /** The samples that the page must have, or must miss. */
  due: number | null;
}
const NO_COUNTS: BoardCounts = { dropped: null, discarded: null, due: null };
/** How a stream of this page ended. `taken` = the board now streams for another program, and that goes on. */
type StreamEnd = 'stopped' | 'unconfirmed' | 'taken';
/** The page streams to USB, with SD logging off. Any other stream is from another program. */
const isOurs = (now: StreamAnswer): boolean => now.target === 0 && now.sdLogging === false;
const CAN_STREAM = 'It can still be streaming. Look if another program uses it. If none does, unplug it and plug it in again.';
const TAKEN = 'Another program started a stream on this board. Stop it there and start again. Or disconnect and connect again, and the page asks what to do.';
const CHANGED = 'Another program changed the settings of this board, so nothing was started. Close that program, then start again.';
const LOST = 'The connection to the board was lost.';
const isNumber = (line: string): boolean => /^-?\d+$/.test(line);
const isFlag = (line: string): boolean => line === '0' || line === '1';
const isError = (line: string): boolean => !line.startsWith('**') && scpiError(line) !== null;
