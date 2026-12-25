import type { Recording } from '../session/recording.ts';

/** The recording as CSV text, in pieces, so that a long one never has to exist as a single string. */
export function* csvParts({ setup, store }: Recording): Generator<string> {
  const heading = (name: string, label: string, unit: string): string =>
    quote([name, label, setup.simulated ? 'simulated' : '', unit].filter((word) => word !== '').join(' '));
  yield `${[
    heading('time_s', '', ''),
    ...setup.analog.map(({ name, label }) => heading(name, label, '(V)')),
    ...setup.digital.map(({ name, label }) => heading(name, label, '')),
  ].join(',')}\r\n`;

  // There are 4,096 possible readings, so each is formatted once.
  const volts = setup.analog.map(() => new Map<number, string>());
  for (const run of store.runs()) {
    let part = '';
    for (let i = 0; i < run.length; i++) {
      part += run.time(i).toFixed(6);
      for (const [c, { gain, offset }] of setup.analog.entries()) {
        const code = run.code(c, i);
        part += ',';
        if (code === null) continue;
        let text = volts[c].get(code);
        if (text === undefined) volts[c].set(code, (text = (code * gain + offset).toFixed(4)));
        part += text;
      }
      const levels = run.levels(i);
      for (const { channel } of setup.digital) part += levels === null ? ',' : levels & (1 << channel) ? ',1' : ',0';
      part += '\r\n';
    }
    yield part;
  }
}

/** The facts of the recording go into the name, because the file itself starts with the columns. */
export function suggestedName({ setup, startedAt, missing, damaged, incomplete }: Recording): string {
  const time = startedAt.toLocaleString('sv').replace(/[: ]/g, '-'); // Swedish writes 2026-12-23 14:05:09
  // Without the difference from UTC, two recordings can get the same name in the night when the clocks go back.
  const ahead = -startedAt.getTimezoneOffset();
  const pad = (value: number): string => String(value).padStart(2, '0');
  const zone = `${ahead < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(ahead) / 60))}${pad(Math.abs(ahead) % 60)}`;
  return `${[
    'daqifi', ...(setup.simulated ? ['simulated'] : []), `${time}${zone}`, `${setup.requestedHz}Hz`, `fw${setup.firmware}`, `missing${missing}`,
    ...(damaged > 0 ? [`damaged${damaged}`] : []), ...(incomplete > 0 ? [`incomplete${incomplete}`] : []),
  ].join('-')}.csv`;
}

const quote = (text: string): string => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
