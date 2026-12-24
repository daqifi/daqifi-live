/** Analog inputs of a Nyquist 1, and as many digital lines. */
export const INPUT_COUNT = 16;

/** The inputs to record, one bit each. */
export interface Choice {
  analog: number;
  digital: number;
}

/** Why an input cannot be recorded now, or null if it can. One entry per channel. */
export interface AvailableInputs {
  analog: (string | null)[];
  digital: (string | null)[];
}

export const channelsOf = (mask: number): number[] =>
  Array.from({ length: INPUT_COUNT }, (_, i) => i).filter((i) => mask & (1 << i));

function isAtLeast(firmware: string, wantedMinor: number): boolean {
  const [major = 0, minor = 0] = firmware.split('.').map((part) => Number.parseInt(part, 10) || 0);
  return major > 3 || (major === 3 && minor >= wantedMinor);
}
/** Only 3.10.0 and later send a digital reading with the sample that it belongs to. */
export const sendsDigitalInTime = (firmware: string): boolean => isAtLeast(firmware, 10);
/** Before 3.8.0 the board read its counter for each sample, a little late each time. Since then it calculates the stamp. */
export const stampsExactly = (firmware: string): boolean => isAtLeast(firmware, 8);

export const UNAVAILABLE = {
  firmware: 'needs firmware 3.10.0',
  output: 'set as an output',
  owned: 'in use on the board',
  silent: 'no answer from the board',
} as const;

/** The available ones of a list, as a mask. */
export const availableMask = (reasons: readonly (string | null)[]): number =>
  reasons.reduce((mask, reason, i) => (reason === null ? mask | (1 << i) : mask), 0);
