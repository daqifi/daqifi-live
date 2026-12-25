/** An analog input without a reading in this sample. */
export const MISSING = -0x80000000;

const BLOCK = 4096;
/** Samples per summary bucket, finest first. Each must divide the next, and the last must divide BLOCK. */
const LEVELS = [16, 256] as const;
const GAP = -32768;
/** The bit of the digital lines in the marks of `gaps`. The analog inputs have the bits below it. */
export const LINES_BIT = 1 << 16;

interface Summary {
  min: Int16Array;
  max: Int16Array;
  /** The digital lines that were low, and those that were high, at some time in the bucket. */
  lows: Uint16Array;
  highs: Uint16Array;
}

interface Block {
  length: number;
  times: Float64Array;
  /** One run of BLOCK codes per channel. */
  codes: Int16Array;
  /** The levels of the digital lines, one bit each, and whether the sample had them. */
  levels: Uint16Array;
  present: Uint8Array;
  /** Two bits per LEVELS[0] samples: before one of them, samples are missing (1) or a value is missing (2). */
  gaps: Uint8Array;
  summaries: Summary[];
}

/** The digital lines in slots of time: which were low and which were high. A line with no reading has neither bit. */
export interface DigitalEnvelope {
  lows: Uint16Array;
  highs: Uint16Array;
}

/** Stored samples that lie together in memory. */
export interface Run {
  length: number;
  time(i: number): number;
  code(channel: number, i: number): number | null;
  levels(i: number): number | null;
}

/**
 * The samples of a recording, in memory. They go into fixed blocks with a small summary, so that
 * drawing costs the same for one second as for an hour. At the size limit it takes no more samples,
 * and it never removes one.
 */
export class SampleStore {
  /** Analog inputs in each sample. */
  readonly channels: number;
  /** The digital lines that are kept, one bit each. */
  readonly lines: number;
  length = 0;
  latest = 0;

  /** The last sample lacked a value. */
  private lacking = false;
  private readonly blocks: Block[] = [];
  private readonly maxBlocks: number;

  constructor(channels: number, lines: number, limitBytes: number) {
    this.channels = channels;
    this.lines = lines;
    this.maxBlocks = Math.max(1, Math.floor(limitBytes / SampleStore.blockBytes(channels, lines)));
  }

  static blockBytes(channels: number, lines: number): number {
    const buckets = LEVELS.reduce((sum, size) => sum + BLOCK / size, 0);
    return BLOCK * 8 + BLOCK / LEVELS[0] + channels * 2 * (BLOCK + 2 * buckets) + (lines === 0 ? 0 : 3 * BLOCK + 4 * buckets);
  }

  get bytes(): number {
    return this.blocks.length * SampleStore.blockBytes(this.channels, this.lines);
  }

  /** Samples that still fit. */
  get room(): number {
    return this.maxBlocks * BLOCK - this.length;
  }

  /**
   * Adds a sample, or returns false when it does not fit. `levels` is null for a sample without them, and
   * `afterGap` says that samples are missing in front of it.
   */
  append(seconds: number, values: Int32Array, levels: number | null, afterGap = false): boolean {
    let block = this.blocks[this.blocks.length - 1];
    if (block === undefined || block.length === BLOCK) {
      if (this.blocks.length === this.maxBlocks) return false;
      this.blocks.push((block = this.newBlock()));
    }
    const i = block.length++;
    block.times[i] = seconds;
    const lacked = this.lacking;
    this.lacking = levels === null && this.lines !== 0;
    const { codes, summaries } = block;
    for (let c = 0; c < this.channels; c++) {
      const missing = values[c] === MISSING;
      const code = missing ? GAP : values[c];
      this.lacking ||= missing;
      codes[c * BLOCK + i] = code;
      for (let level = 0; level < LEVELS.length; level++) {
        const size = LEVELS[level];
        const { min, max } = summaries[level];
        const at = c * (BLOCK / size) + Math.floor(i / size);
        if (i % size === 0) {
          min[at] = 32767;
          max[at] = GAP;
        }
        if (missing) continue;
        if (code < min[at]) min[at] = code;
        if (code > max[at]) max[at] = code;
      }
    }
    if (levels !== null && this.lines !== 0) {
      block.levels[i] = levels & this.lines;
      block.present[i] = 1;
      for (let level = 0; level < LEVELS.length; level++) {
        const at = Math.floor(i / LEVELS[level]);
        summaries[level].highs[at] |= levels & this.lines;
        summaries[level].lows[at] |= ~levels & this.lines;
      }
    }
    block.gaps[Math.floor(i / LEVELS[0])] |= (afterGap ? 1 : 0) | (lacked ? 2 : 0);
    this.length++;
    this.latest = seconds;
    return true;
  }

  private newBlock(): Block {
    const digital = this.lines === 0 ? 0 : 1;
    return {
      length: 0,
      times: new Float64Array(BLOCK),
      codes: new Int16Array(BLOCK * this.channels),
      levels: new Uint16Array(BLOCK * digital),
      present: new Uint8Array(BLOCK * digital),
      gaps: new Uint8Array(BLOCK / LEVELS[0]),
      summaries: LEVELS.map((size) => ({
        min: new Int16Array((BLOCK / size) * this.channels), max: new Int16Array((BLOCK / size) * this.channels),
        lows: new Uint16Array((BLOCK / size) * digital), highs: new Uint16Array((BLOCK / size) * digital),
      })),
    };
  }

  /**
   * Lowest and highest code of every channel in each of `columns` equal time slots from `from`.
   * `min` and `max` hold one run of `columns` per channel; a slot with no sample has min > max.
   * The digital lines go into `digital` in the same way.
   */
  envelope(
    from: number, secondsPerColumn: number, columns: number, min: Int16Array, max: Int16Array, digital: DigitalEnvelope,
  ): void {
    min.fill(32767, 0, columns * this.channels);
    max.fill(GAP, 0, columns * this.channels);
    digital.lows.fill(0, 0, columns);
    digital.highs.fill(0, 0, columns);
    const to = from + secondsPerColumn * columns;
    for (let b = this.firstBlock(from); b < this.blocks.length && this.blocks[b].times[0] < to; b++) {
      const block = this.blocks[b];
      const { times, length, codes, summaries, levels, present } = block;
      const columnOf = (i: number): number => Math.floor((times[i] - from) / secondsPerColumn);
      for (let i = 0, size = 1; i < length; i += size) {
        const column = columnOf(i);
        if (column >= columns) break;
        // The largest summary that starts here and lasts half a slot at most, so that a peak is never more than
        // that out of place. One that goes across a gap, or into the first slot from before it, is split up.
        let level = LEVELS.length - 1;
        for (; level >= 0; level--) {
          if (i % LEVELS[level] !== 0) continue;
          const last = Math.min(i + LEVELS[level], length) - 1;
          if (times[last] - times[i] <= secondsPerColumn / 2 && (column >= 0 || times[last] < from)) break;
        }
        size = level < 0 ? 1 : LEVELS[level];
        if (column < 0) continue;
        const summary = level < 0 ? null : summaries[level];
        const [low, high] = summary ? [summary.min, summary.max] : [codes, codes];
        const [at, perChannel] = [i / size, BLOCK / size];
        for (let c = 0; c < this.channels; c++) {
          const slot = c * columns + column;
          const lowest = low[c * perChannel + at];
          const highest = high[c * perChannel + at];
          if (highest === GAP) continue;
          if (lowest < min[slot]) min[slot] = lowest;
          if (highest > max[slot]) max[slot] = highest;
        }
        if (this.lines === 0) continue;
        if (summary) {
          digital.lows[column] |= summary.lows[at];
          digital.highs[column] |= summary.highs[at];
        } else if (present[i] === 1) {
          digital.lows[column] |= ~levels[i] & this.lines;
          digital.highs[column] |= levels[i];
        }
      }
    }
  }

  /**
   * Marks each of the same slots in which an input goes on after a gap, with one bit per input. A gap can be narrower
   * than a slot, and the slots on both sides are then full. `longest` is the longest step, in seconds, between two
   * samples without a gap.
   */
  gaps(from: number, secondsPerColumn: number, columns: number, longest: number, marks: Uint32Array): void {
    marks.fill(0, 0, columns);
    const every = 2 * LINES_BIT - 1;
    const to = from + secondsPerColumn * columns;
    for (let b = this.firstBlock(from); b < this.blocks.length && this.blocks[b].times[0] < to; b++) {
      const { times, length, gaps } = this.blocks[b];
      for (let bucket = 0; bucket * LEVELS[0] < length; bucket++) {
        if (gaps[bucket] === 0) continue;
        for (let i = bucket * LEVELS[0]; i < Math.min((bucket + 1) * LEVELS[0], length); i++) {
          const column = Math.floor((times[i] - from) / secondsPerColumn);
          if (column < 0 || column >= columns || (i === 0 && b === 0)) continue;
          const [block, before] = i > 0 ? [this.blocks[b], i - 1] : [this.blocks[b - 1], BLOCK - 1];
          if (times[i] - block.times[before] > longest) marks[column] |= every;
          else if (gaps[bucket] & 2) marks[column] |= this.missingValues(block, before) & ~this.missingValues(this.blocks[b], i);
        }
      }
    }
  }

  /** The inputs that have no value in one sample. */
  private missingValues({ codes, present }: Block, i: number): number {
    let mask = this.lines !== 0 && present[i] === 0 ? LINES_BIT : 0;
    for (let c = 0; c < this.channels; c++) if (codes[c * BLOCK + i] === GAP) mask |= 1 << c;
    return mask;
  }

  /** Calls `visit` for every stored sample from `from` to `to`, and for one more on each side. */
  visit(from: number, to: number, visit: (seconds: number, run: Run, i: number) => void): void {
    for (let b = this.firstBlock(from); b < this.blocks.length; b++) {
      const { times, length } = this.blocks[b];
      const run = this.run(this.blocks[b]);
      for (let i = Math.max(0, lowerBound(times, length, from) - 1); i < length; i++) {
        visit(times[i], run, i);
        if (times[i] > to) return;
      }
    }
  }

  /** The sample nearest to a time: a code per channel and the digital levels, null where missing. */
  at(seconds: number): { seconds: number; codes: (number | null)[]; levels: number | null } | null {
    if (this.length === 0) return null;
    const after = this.firstBlock(seconds);
    const { times, length } = this.blocks[after];
    const i = Math.min(lowerBound(times, length, seconds), length - 1);
    // The sample before it can be the last one of the block before.
    const [block, before] = i > 0 || after === 0 ? [after, Math.max(0, i - 1)] : [after - 1, BLOCK - 1];
    return seconds - this.blocks[block].times[before] < times[i] - seconds ? this.sample(block, before) : this.sample(after, i);
  }

  private sample(b: number, i: number): { seconds: number; codes: (number | null)[]; levels: number | null } {
    const run = this.run(this.blocks[b]);
    return { seconds: run.time(i), codes: Array.from({ length: this.channels }, (_, c) => run.code(c, i)), levels: run.levels(i) };
  }

  /** All samples, a block at a time. */
  *runs(): Generator<Run> {
    for (const block of this.blocks) yield this.run(block);
  }

  private run(block: Block): Run {
    return {
      length: block.length,
      time: (i) => block.times[i],
      code: (channel, i) => {
        const code = block.codes[channel * BLOCK + i];
        return code === GAP ? null : code;
      },
      levels: (i) => (block.present[i] === 1 ? block.levels[i] : null),
    };
  }

  /** The block that holds a time, or the nearest one. */
  private firstBlock(seconds: number): number {
    let low = 0;
    let high = this.blocks.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const block = this.blocks[middle];
      if (block.times[block.length - 1] < seconds) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low);
  }
}

/** First index in `times` that is not before `seconds`. */
function lowerBound(times: Float64Array, length: number, seconds: number): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < seconds) low = middle + 1;
    else high = middle;
  }
  return low;
}
