import { FrameDecoder } from '../protocol/frames.ts';
import { Scpi, parseStats, scpiError } from '../protocol/scpi.ts';
import { type BoardStatus, voltsPerCode } from '../protocol/status.ts';
import { type Transport, TransportError } from '../transport/transport.ts';
import { type AvailableInputs, availableMask, channelsOf, type Choice, INPUT_COUNT, sendsDigitalInTime, UNAVAILABLE } from './inputs.ts';
import { Recording, STOPPED } from './recording.ts';

/** The board's highest rates for the chosen inputs, with its monitoring on and with it paused. */
export interface Limits {
  monitored: number;
  paused: number;
}

export type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'closed';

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
const FIRST_SAMPLE_MS = 2000;
const LINE_REPLY_MS = 500;
const STOP_MS = 3000;
const QUIET_MS = 100;
const QUIET_WAITS = 4;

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
  private reading: 'text' | 'samples' | 'nothing' = 'text';
  private partial = '';
  private lines: string[] = [];
  /** How often data has arrived. */
  private chunks = 0;
  /** The board's last answer, between the samples, whether it streams. */
  private streaming: boolean | null = null;
  private wake: (() => void) | null = null;
  private monitoringFound = true;
  /** Where samples go. It becomes `recording` when the first one arrives. */
  private target: Recording | null = null;
  private applying: Promise<void> | null = null;
  private choiceChanged = false;
  private stopping: Promise<void> | null = null;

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
    });
  }

  get simulated(): boolean {
    return this.transport.kind === 'simulated';
  }

  /** Whether a rate makes the board pause its own voltage and temperature readings. */
  pausesMonitoring(hz: number): boolean {
    return this.limits !== null && this.monitoringFound && hz > this.limits.monitored;
  }

  /** Opens the link and prepares the board, in the order that Daqifi.Core uses. */
  async open(): Promise<void> {
    await this.transport.open({
      onData: (chunk) => this.onData(chunk),
      onClosed: (reason) => this.onClosed(reason),
    });
    try {
      await this.send(Scpi.echoOff);
      await this.untilQuiet(STOP_MS);
      this.clearText();
      // With SD logging on, the firmware would write each stream over the last recording on the card.
      await this.send(Scpi.sdLoggingOff);
      if ((await this.ask(Scpi.sdLoggingState, isFlag)) !== '0') {
        throw new TransportError('The board did not confirm that its SD card recording is off.');
      }
      for (let i = 0; i < 32 && scpiError(await this.ask(Scpi.nextError, isError))!.code !== 0; i++);
      await this.command(Scpi.powerOn);
      await this.command(Scpi.formatProtobuf);
      await this.command(Scpi.streamToUsb);
      this.monitoringFound = (await this.ask(Scpi.monitoringState, isFlag)) === '1';
      await this.readStatus();
      await this.readAvailableInputs();
    } catch (error) {
      await this.transport.close();
      throw error;
    }
  }

  /** Lets go of the board. */
  async close(): Promise<void> {
    await this.stop();
    await this.transport.close();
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
        const limits = await this.readLimits(this.choice);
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
    await this.command(Scpi.enableAnalog(analog));
    if (availableMask(this.available.digital) !== 0) await this.command(Scpi.digitalPort(digital !== 0));
    if (analog === 0 && digital === 0) return null;
    await this.command(Scpi.monitoring(false));
    const paused = await this.readHighestRate();
    await this.command(Scpi.monitoring(this.monitoringFound));
    const monitored = this.monitoringFound ? await this.readHighestRate() : paused;
    if (paused !== null && monitored !== null) return { paused, monitored };
    this.limitUnknown = true;
    return null;
  }

  private async readHighestRate(): Promise<number | null> {
    try {
      const hz: unknown = JSON.parse(await this.ask(Scpi.capabilities, (line) => line.startsWith('{'))).streaming?.current_max_rate_hz;
      return typeof hz === 'number' && hz > 0 ? hz : null;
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
    for (let line = 0; line < INPUT_COUNT; line++) {
      // The queue answers after the query, so its reply also tells that the query has none.
      this.lines = [];
      await this.send(`${Scpi.digitalDirection(line)}\r\n${Scpi.nextError}`);
      const answered = await this.until(() => this.lines.some(isError), LINE_REPLY_MS);
      const direction = this.lines.find(isFlag);
      const refused = answered && scpiError(this.lines.find(isError)!)!.code !== 0;
      reasons.push(
        refused ? UNAVAILABLE.owned : direction === undefined ? UNAVAILABLE.silent : direction === '1' ? UNAVAILABLE.output : null,
      );
      if (!answered) await this.untilQuiet(REPLY_MS);
    }
    this.available.digital = reasons;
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
      if (!this.limits) throw new TransportError('Choose at least one input.');
      if (this.mayStillStream) await this.endOldStream();
      const pause = this.pausesMonitoring(this.requestedHz);
      if (pause) await this.command(Scpi.monitoring(false));
      try {
        await this.startStream(this.newRecording(pause));
      } catch (error) {
        if (pause && !this.mayStillStream) await this.resumeMonitoring();
        throw error;
      }
      // The memory limit, or a lost link, can have ended it already.
      if (this.phase === 'starting') this.phase = 'recording';
    } catch (error) {
      if (this.phase === 'starting') this.phase = 'idle';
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
    await this.send(Scpi.start(this.requestedHz));
    if (await this.until(() => next.samples > 0, FIRST_SAMPLE_MS)) return;
    if (this.isClosed()) throw new TransportError('The connection to the board was lost.');
    // No sample: the board refused, and its error queue says why.
    this.target = null;
    this.mayStillStream = !(await this.stopStream());
    if (this.mayStillStream) throw new TransportError('The board sent no samples and did not confirm the stop. It can still be streaming.');
    const refusal = scpiError(await this.ask(Scpi.nextError, isError))!;
    throw new TransportError(refusal.code === 0
      ? 'The board accepted the start but sent no samples.'
      : `The board refused to start: ${refusal.text} (${refusal.code}).`);
  }

  /** Ends the recording. A second call, also from the memory limit, waits for the same stop. */
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    if (!this.target || this.phase === 'closed') return Promise.resolve();
    this.stopping = this.finish(this.target).finally(() => {
      this.stopping = null;
      this.options.onChange?.();
    });
    return this.stopping;
  }

  private async finish(recording: Recording): Promise<void> {
    this.phase = 'stopping';
    this.options.onChange?.();
    const stopped = await this.stopStream((ended) => {
      if (ended) this.decoder.finish(); // else the last message is not cut off: more of it comes
      recording.end(STOPPED);
      this.target = null;
    });
    this.mayStillStream = !stopped;
    const { dropped, discarded } = stopped ? await this.readBoardLoss(recording) : { dropped: null, discarded: null };
    recording.boardDropped = dropped;
    // A full memory ends the recording before the board stops, so that rest is not a part of it.
    if (!recording.memoryFull) recording.discardedAtStop = discarded;
    if (stopped && recording.setup.monitoringPaused) await this.resumeMonitoring();
    if (!this.isClosed()) this.phase = 'idle';
  }

  /**
   * Stops the board, and asks right behind it whether it streams. The board sends its last sample before it
   * answers, so the answer ends the stream. A silence cannot show that: at 1 Hz it is normal, and a page that
   * hangs sees one too. `onEnd` runs when no more samples are read.
   */
  private async stopStream(onEnd?: (stopped: boolean) => void): Promise<boolean> {
    this.streaming = null;
    this.decoder.expectAnswer();
    await this.send(`${Scpi.stop}\r\n${Scpi.streamState}`);
    // Rounds and not a time, so that a page that hangs still reads what waited meanwhile.
    for (let round = 1, silent = 0; this.streaming === null && round <= STOP_MS / QUIET_MS && !this.isClosed(); round++) {
      const before = this.chunks;
      if (await this.until(() => this.streaming !== null, QUIET_MS)) break;
      silent = this.chunks === before ? silent + 1 : 0;
      if (silent > 0 && this.decoder.endsWithReply) this.decoder.finish();
      else if (silent > 0 && silent % 5 === 0) await this.send(Scpi.streamState); // the answer was lost
    }
    const stopped = this.streaming === false;
    if (stopped) await this.untilQuiet(REPLY_MS);
    onEnd?.(stopped);
    this.reading = stopped ? 'text' : 'nothing';
    this.clearText();
    return stopped;
  }

  /** The board's own counts for the last stream. Null for a count that did not arrive as a number: it is not zero. */
  private async readBoardLoss({ setup }: Recording): Promise<{ dropped: number | null; discarded: number | null }> {
    this.lines = [];
    await this.send(Scpi.streamStats);
    // The lines come in one burst, so quiet means that all of them are here.
    await this.until(() => parseStats(this.lines).QueueDroppedSamples !== undefined, REPLY_MS);
    await this.untilQuiet(REPLY_MS);
    const {
      QueueDroppedSamples: queue, DioDroppedSamples: digital = setup.digital.length === 0 ? 0 : undefined,
      StopDiscardedSamples: analogTail, StopDiscardedDioSamples: digitalTail,
    }: Record<string, number | undefined> = parseStats(this.lines);
    return {
      dropped: queue === undefined || digital === undefined ? null : queue + digital,
      // The analog and the digital part of one sample have a count each. Older firmware has neither.
      discarded: analogTail === undefined || digitalTail === undefined ? null : Math.max(analogTail, digitalTail),
    };
  }

  private async resumeMonitoring(): Promise<void> {
    try {
      await this.command(Scpi.monitoring(true));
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
    if (!(await this.stopStream())) throw new TransportError('The board did not confirm the stop. It can still be streaming.');
    this.mayStillStream = false;
    if (this.monitoringFound) await this.resumeMonitoring();
  }

  // --- link ---------------------------------------------------------------------------------------

  private isClosed(): boolean {
    return this.phase === 'closed';
  }

  private onClosed(reason: string | null): void {
    this.phase = 'closed';
    this.decoder.finish();
    this.target?.end(reason ?? STOPPED);
    if (this.target) this.target.boardDropped = this.target.discardedAtStop = null;
    this.target = null;
    this.wake?.();
    this.options.onClosed?.(reason);
    this.options.onChange?.();
  }

  private onData(chunk: Uint8Array): void {
    this.chunks++;
    if (this.reading === 'samples') {
      this.decoder.push(chunk);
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

  private send(command: string): Promise<void> {
    return this.transport.write(this.encoder.encode(`${command}\r\n`));
  }

  /** Sends a query and returns the first line that `matches`. */
  private async ask(query: string, matches: (line: string) => boolean): Promise<string> {
    this.lines = [];
    await this.send(query);
    let answer: string | undefined;
    if (await this.until(() => (answer = this.lines.find(matches)) !== undefined, REPLY_MS)) return answer!;
    throw new TransportError(`The board did not answer ${query}.`);
  }

  /** Sends a command that has no reply, and asks the error queue whether the board took it. */
  private async command(command: string): Promise<void> {
    await this.send(command);
    const verdict = scpiError(await this.ask(Scpi.nextError, isError))!;
    if (verdict.code !== 0) throw new TransportError(`The board refused ${command}: ${verdict.text} (${verdict.code}).`);
  }

  private async readStatus(): Promise<void> {
    this.reading = 'samples';
    this.decoder.reset('reply');
    await this.send(Scpi.statusFrame);
    const arrived = await this.until(() => this.board !== undefined, REPLY_MS);
    await this.untilQuiet(REPLY_MS); // the CR LF behind the frame
    this.reading = 'text';
    if (!arrived) throw new TransportError('This device did not identify itself as a DAQiFi board.');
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

const isFlag = (line: string): boolean => line === '0' || line === '1';
const isError = (line: string): boolean => !line.startsWith('**') && scpiError(line) !== null;
