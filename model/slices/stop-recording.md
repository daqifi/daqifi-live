---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Stop a recording

The experimenter ends the recording and can then look at it.

## Invariants

- INV-034 — Keep every sample that arrived before the board stopped, up to the [memory limit](stop-full-recording.md).
- INV-035 — Compare the loss that the page counted with the count of the board. Report both if they differ.
- INV-036 — Turn monitoring on again if the start paused it.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording runs | The person stops it | Stop the stream, keep the last samples and record the loss. |
| The page counted no loss and the board reports 12 dropped samples | The page compares the counts | Report both numbers. Do not say that nothing was lost. |
| The board does not answer the stop | Three seconds pass | Keep the recording. Say that the board can still be streaming. |
| The start paused monitoring | The recording stops | Turn monitoring on and check it. |
