---
schemaVersion: 1
pattern: translation
swimlane: Board stream → Recording
status: draft
version: 1
---

# Receive samples

The board sends samples until it is told to stop. The page keeps each one, or says that it is missing.

## Invariants

- INV-023 — Count each missing sample from the time stamps of the board. Never fill a gap with a made-up value.
- INV-024 — Keep the time correct when the 32-bit counter of the board wraps. At 42 MHz this occurs each 102 seconds.
- INV-025 — Skip damaged bytes and continue with the next complete sample. Count what was skipped.
- INV-026 — Keep reading when the page is in the background or draws slowly.
- INV-027 — Keep memory below a fixed limit. Tell the person before the first sample is discarded, and count each one after that.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The board sends 16 inputs at 4,921 Hz | Ten minutes pass | Keep every sample in order. Report none missing. |
| The board sends its counter test pattern | The page checks each value | Find no wrong value. |
| The page is blocked for five seconds | It reads again | Continue. Count the samples that the board dropped, if there are any. |
| Bytes are lost in the middle of a sample | The next samples arrive | Lose only the damaged samples. Report how many. |
| The receive buffer of the browser overflows | The browser reports the overrun | Open the stream again, continue and count the loss. |
| An input is absent from one sample | The page stores that sample | Mark the value as missing. Keep the other inputs. |

## Stream contract

Each sample is a `DaqifiOutMessage` in protobuf with its length in front. Take the message definition from the firmware and the rules for damaged data from Daqifi.Core.
Check the decoder against files written by Google.Protobuf. Compare it with the parser of Core when either one changes.
The [evidence](../../docs/evidence.md) lists the rates that a real board has reached.

## Open Questions

- [ ] What must happen when memory is full? The proof of concept keeps 256 MB, which is about 20 minutes at 16 inputs and 4,921 Hz, and then discards the oldest samples. The choices are: discard the oldest, stop the recording, or write to a file while it runs. Recommendation: stop and say why, because a person expects a recording to be complete.
