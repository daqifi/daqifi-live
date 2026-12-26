---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:94e929e072f4a12009f23383f58b4c1421dbf12437aeac4db8aea73015d4a3c9
ratifiedSections: (preamble)=d3bcceac89d9c48f; Invariants=cde17b34d5096472; Scenarios=dc2fe87a0f447a4a; Start contract=1cf3a8789f4bca61
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Start a recording

The experimenter starts to record the chosen inputs at the chosen rate.

## Invariants

- INV-019 — Report a recording as started only after its first sample arrives. If none arrives, report the error of the board.
- INV-020 — Record the requested rate at the start. Never show it as the rate that the board used.
- INV-021 — Never replace an unsaved recording of a real board without permission from the person.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| Four inputs and 1,000 Hz are chosen | The person starts | Record the inputs and the requested rate. Show signals within one second. |
| `AI0` and `DIO0` are chosen | The person starts | Record both with the same time stamps. |
| The board refuses the rate | The page reads the error queue | Show the text and the code. Keep the inputs and allow another try. |
| The board accepts the start and sends nothing | Two seconds pass | Stop the stream and say that no samples arrived. |
| 4,921 Hz is chosen | The first sample arrives | Record 4,921 Hz as the requested rate. The measured rate is not known yet. |
| A recording of a real board is not saved | The person starts again | Ask before replacing it. |

## Start contract

The [recording health](show-recording-health.md) derives the measured rate from later samples.

Send `SYSTem:StartStreamData` with the rate. Read `SYSTem:ERRor?` only when no sample arrives, because text and samples share one connection.
If the rate needs it, pause monitoring first with `CONFigure:ADC:OBDiag 0`. The [stop](stop-recording.md) turns it on again.
