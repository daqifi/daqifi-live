# What the proof of concept showed

A proof of concept ran on 2026-12-23. It is evidence for the [slice specifications](../model/slices/) and has not been moved into this repository.
Check these numbers again with the code of this repository before you publish any of them.

## With a real board

One Nyquist 1 with firmware 3.10.0, Chrome on an Apple silicon Mac.

| Inputs | Rate | Data | Time | Samples | Lost |
| --- | --- | --- | --- | --- | --- |
| 16 | 1,000 Hz | open inputs | 1 min | 61,071 | 0 |
| 16 | 4,921 Hz | open inputs | 10 min | 2,958,296 | 0 |
| 16 | 4,921 Hz | counter pattern | 10 min | 2,958,390 | 0 |
| 8 | 6,760 Hz | open inputs | 15 s | 109,525 | 0 |
| 1 | 12,941 Hz | open input | 5 min | 3,893,416 | 0 |

- Every value of the counter pattern was compared with the expected value. None was wrong.
- A page that was blocked for eight seconds at 200 KB/s lost nothing.
- Four restarts and three reconnections worked.
- The 10-minute counter run drew 78 frames per second on average. Other runs drew 120. The reason is unknown.

## With the simulated board only

- The page drew 60 frames per second with 16 inputs while Chrome slowed the processor down four and six times. This is a hint about a small laptop and not a measurement of one.
- A page that was blocked for five seconds at 16 inputs and 4,921 Hz lost nothing. After six seconds, 919 samples were lost, and the page and the board counted the same number.
- A page behind another tab for 40 seconds lost nothing.
- In 30 minutes at 16 inputs and 4,921 Hz, no sample was lost on the way. After 21 minutes, the page discarded its oldest samples at the limit of 256 MB.
- A recording of 1.8 million samples became a CSV file of 224 MB in 2.3 seconds.
- The demo also ran in test builds of Firefox 137 and WebKit 18.4.

## Known faults of the proof of concept

- It sent a stop command as soon as it connected. That ends an SD card recording without a question. See [Connect a board](../model/slices/connect-board.md).
- It left the command echo off and the inputs on. See [Release the board](../model/slices/release-board.md).
- It discarded the oldest samples when memory was full. See [Stop a full recording](../model/slices/stop-full-recording.md).

## Not tested

- A Chromebook, Windows or Linux.
- A browser that a school or a company manages.
- Digital lines. The decoder read them from test files that Google.Protobuf wrote. The page ignored them, and no board sent them.
- The accuracy of the voltages.
- Firmware versions other than 3.10.0, and more than one board.
- A computer that sleeps during a recording.
- The queries that detect an SD card recording before the first stop command.
