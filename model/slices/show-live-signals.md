---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-24
ratifiedHash: sha256:0fca900b9f7fd4fed69a4f54bfdf5f6ce285c9c07ff55c5764c36669146ea25e
ratifiedSections: (preamble)=622c4eb7ff407821; Drawing contract=402cd7d44514784f; Invariants=2c4f2e7e60b78461; Open Questions=1aface390f0aba9c; Scenarios=54028a3a27fb6b53
reviewedBy: Tyler Kron
reviewedOn: 2026-12-24
version: 1
---

# Show live signals

Answer one question: what does the signal look like now, and what did it look like a moment ago?

## Invariants

- INV-028 — Convert readings to volts with the range and calibration that the board reports.
- INV-029 — Show every peak in the window, at every zoom.
- INV-065 — Show each digital line as high or low. Show every change in the window, at every zoom.
- INV-030 — Show missing samples as a gap in the line, at every zoom.
- INV-031 — Draw at 60 frames per second with 16 analog inputs and 16 digital lines on the slowest supported computer.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| One sample in ten seconds is a spike | The person looks at the 60 second window | Show the spike. |
| `DIO0` is high for one sample in ten seconds | The person looks at the 60 second window | Show the pulse. |
| `AI0` and `DIO0` are recorded | The person moves the reading line | Show the volts and the level at the same time stamp. |
| A digital value is missing | The person looks at that time | Show a gap, and not a low level. |
| A recording runs | The person drags the strip back | Hold that moment on the screen and keep recording. Offer a way back to live. |
| A person uses only the keyboard | They move the reading line | Show the time and the value of each input. |
| The screen is 1366 x 768 | 16 analog inputs are shown | Show every strip and its value without scrolling. |
| The screen is 1366 x 768 | 16 analog inputs and 16 digital lines are shown | Keep the digital lines together in one block. The strips may scroll. |
| 100 samples are missing | The person looks at that time | Show a gap. |

## Drawing contract

Summarize samples into minimum and maximum pairs, so that a frame does not read every sample. Never use an average, because it hides a peak.
Offer windows from 1 to 60 seconds, a fixed 0 to 5 V scale and a scale that fits the signal.
Draw a digital line with two fixed levels. The voltage scale does not apply to it.

## Open Questions

- [ ] Which computer is the slowest that we support? The proof of concept reached 60 frames per second with a processor slowed down four times. Test a real Chromebook to set this limit.
- [ ] What does a digital line show when nothing is connected to it? Check on a board, and explain it on the page if the level is not stable.
- [ ] How accurate are the volts? No known voltage has been connected yet. Measure at least three voltages per input before we state an accuracy.
