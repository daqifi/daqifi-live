---
schemaVersion: 1
pattern: automation
swimlane: Memory guard → Recording
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-24
ratifiedHash: sha256:9386dd7b8944aa9e5ca5a0f0718d7570eaf1c50d1d95e59a4c5cd2b175f33432
ratifiedSections: (preamble)=5391652c2d7d686a; Decision=22a710c915b480e0; End of the recording=032ca0fd33fb0c25; Invariants=5f5c43f1b85d1e3d; Memory contract=a5e20c92bc1f006d; Scenarios=480a7cc35116b43b
reviewedBy: Tyler Kron
reviewedOn: 2026-12-24
version: 1
covers: watch-memory
---

# Stop a full recording

The recording lives in the memory of the page, and that memory has a limit. A person expects a recording to be complete, so the page stops at the limit and keeps everything.

## Invariants

- INV-048 — End the recording with the last complete sample that fits below the limit. Never discard a stored sample to make room.
- INV-058 — Store no sample after that end, also if a later one would fit. Count each later sample as `arrived too late`, and not as missing or damaged.
- INV-049 — Say that the recording stopped because memory was full. Keep that reason with the recording.
- INV-050 — Finish as in [Stop a recording](stop-recording.md), including the loss report and the monitoring of the board. Record one stop, also if the person stops at the same moment.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording runs | It reaches the memory limit | Stop the stream. Keep every sample from the first one. Give the reason `memory full`. |
| The page is behind another tab | The recording reaches the limit | Stop. Show the reason when the person returns. |
| Memory is full and the stop was sent | 40 more samples arrive before the board confirms | Store none of them. Report 0 missing and 40 that arrived too late. |
| The person clicked Stop and there is still space | Memory fills before the board confirms | End at the limit. Give the reason `memory full` and count the later samples. |
| The board does not answer the stop | Samples continue to arrive | Keep the recording and store no more. Say that the board can still be streaming. |
| The person clicks Stop | The recording reaches the limit at the same time | Record one stop. Give the reason `memory full` only if a sample did not fit. |
| The recording stopped at the limit | The person starts again without saving | Ask before replacing it. |

## End of the recording

The last stored sample is the end of the recording, and not the moment when the board confirms the stop. The recording has no gap at its end.
The page still reads the later samples, because the reply of the board comes after them.
Damage after the end does not count, because no part of the recording is affected.
The board counts its own losses until it stops. If its count is higher than the count of the page, report both.

## Memory contract

Start with a limit of 256 MB. The proof of concept held about 20 minutes of 16 inputs at 4,921 Hz in that space.
The digital lines take about 3.3 more bytes for each sample: 2 for the levels, 1 for a missing reading and the rest for the summary.
At 1,000 Hz, 30 minutes used 76 MB. Check the limit on a real Chromebook before the first release.

## Decision

On 2026-12-23, the owner chose to stop at the limit. The alternatives were to discard the oldest samples or to write to a file during the recording.
