---
schemaVersion: 1
pattern: automation
swimlane: Memory guard → Recording
status: draft
version: 1
---

# Stop a full recording

The recording lives in the memory of the page, and that memory has a limit. A person expects a recording to be complete, so the page stops at the limit and keeps everything.

## Invariants

- INV-048 — Stop the recording before memory passes the limit. Never discard a stored sample to make room.
- INV-049 — Say that the recording stopped because memory was full. Keep that reason with the recording.
- INV-050 — Finish as in [Stop a recording](stop-recording.md), including the loss report and the monitoring of the board. If the person stops at the same moment, record one stop.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording runs | It reaches the memory limit | Stop the stream. Keep every sample from the first one. Give the reason `memory full`. |
| The page is behind another tab | The recording reaches the limit | Stop. Show the reason when the person returns. |
| The board does not answer the stop | Samples continue to arrive | Keep the recording and store no more. Say that the board can still be streaming. |
| The person clicks Stop | The recording reaches the limit at the same time | Record one stop. |
| The recording stopped at the limit | The person starts again without saving | Ask before replacing it. |

## Memory contract

Start with a limit of 256 MB. The proof of concept held about 20 minutes of 16 inputs at 4,921 Hz in that space.
At 1,000 Hz, 30 minutes used 76 MB. Check the limit on a real Chromebook before the first release.

## Decision

On 2026-12-23, the owner chose to stop at the limit. The alternatives were to discard the oldest samples or to write to a file during the recording.
