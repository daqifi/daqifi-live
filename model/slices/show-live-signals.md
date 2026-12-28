---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: implemented
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-28
ratifiedHash: sha256:8079a07c04f55be3051aab62f573cac0043cba2e70999e01ab0d40c0655e0ef5
ratifiedSections: (preamble)=622c4eb7ff407821; Drawing contract=402cd7d44514784f; Invariants=67d05f6b4e234c04; Open Questions=4071d6af68ea2684; Scenarios=ba7af74caabc84d8
reviewedBy: Tyler Kron
reviewedOn: 2026-12-28
implementedIn: https://github.com/daqifi/daqifi-live/pull/36
shippedVersion: 2
shippedOn: 2026-12-28
version: 2
---

# Show live signals

Answer one question: what does the signal look like now, and what did it look like a moment ago?

## Invariants

- INV-028 — Convert readings to volts with the range and calibration that the board reports.
- INV-029 — Show every peak in the window, at every zoom.
- INV-065 — Show each digital line as high or low. Show every change in the window, at every zoom.
- INV-030 — Show missing samples as a gap in the line, at every zoom.
- INV-082 — At the reading line, show the volts of the nearest sample. If a pixel covers more than one sample, also show the lowest and highest volts that the strip shows within one pixel of the line.
- INV-085 — On a touch screen, put the reading line where the person taps. A second tap on the line removes it. A drag still moves the window.
- INV-031 — Draw at 60 frames per second with 16 analog inputs and 16 digital lines on the slowest supported computer.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| One sample in ten seconds is a spike | The person looks at the 60 second window | Show the spike. |
| `DIO0` is high for one sample in ten seconds | The person looks at the 60 second window | Show the pulse. |
| `AI0` and `DIO0` are recorded | The person moves the reading line | Show the volts and the level at the same time stamp. |
| `AI0` is 1.232 V at the reading line, and the strip goes from 0.940 V to a peak of 4.100 V there | The person looks at the values | Show `1.232 V`, and `0.940 to 4.100 V` next to it. |
| A pixel covers one sample or less | The person moves the reading line | Show only the volts of the sample. |
| A reading of `AI0` is missing at the reading line | The person looks at the values | Show no value, and no lowest and highest volts. |
| A digital value is missing | The person looks at that time | Show a gap, and not a low level. |
| A recording runs | The person drags the strip back | Hold that moment on the screen and keep recording. Offer a way back to live. |
| A recording is on a phone | The person taps a strip | Show the time and the values there, as INV-082 says, until the person removes the line or drags the strip. |
| A person uses only the keyboard | They move the reading line | Show the time and the value of each input, with the lowest and highest volts of INV-082. A screen reader says the same. |
| The screen is 1366 x 768 | 16 analog inputs are shown | Show every strip and its value without scrolling. |
| The screen is 1366 x 768 | 16 analog inputs and 16 digital lines are shown | Keep the digital lines together in one block. The strips may scroll. |
| 100 samples are missing | The person looks at that time | Show a gap. |

## Drawing contract

Summarize samples into minimum and maximum pairs, so that a frame does not read every sample. Never use an average, because it hides a peak.
Offer windows from 1 to 60 seconds, a fixed 0 to 5 V scale and a scale that fits the signal.
Draw a digital line with two fixed levels. The voltage scale does not apply to it.

## Open Questions

- [ ] Must a digital line also say that both levels are in the pixel? It now shows the level of the nearest sample, so a short pulse on the strip can read `Low`. Recommendation: yes, as the next change. The decision of 2026-12-24 had only the volts in it.
- [ ] Which computer is the slowest that we support? The proof of concept reached 60 frames per second with a processor slowed down four times. Test a real Chromebook to set this limit.
- [ ] What does a digital line show when nothing is connected to it? Check on a board, and explain it on the page if the level is not stable.
- [ ] How accurate are the volts? No known voltage has been connected yet. Measure at least three voltages per input before we state an accuracy.
