---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:5ca8005a5d5bd462a04aae703feacde5ee1a7f9e949c0a848bf2db748ba23100
ratifiedSections: (preamble)=6ab29dfd38f7e53b; Invariants=190c968634f1a606; Rate contract=29b05b4b2c76068b; Scenarios=2724b17a463c0c19
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Show recording health

Answer one question: can I trust this recording, and how long can it go on?

## Invariants

- INV-032 — Say that nothing was lost only when no sample is missing, damaged or incomplete.
- INV-056 — Derive the measured rate from the time stamps of the board. With fewer than two samples, say `not measured`.
- INV-033 — Show the recording time that is left before the page [stops a full recording](stop-full-recording.md).

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| No sample is missing | The person looks at the status | Show `None` for lost samples. |
| 4,921 Hz was requested | The time stamps show 4,920.3 Hz | Show 4,920.3 Hz as the measured rate. |
| One sample has arrived | The person looks at the status | Show the requested rate, and `not measured` for the measured rate. |
| The first two samples have a gap between them | The page derives the rate | Count the gap. Do not show half the rate. |
| Two samples arrived without their digital reading | The person looks at the status | Show 2 incomplete. Do not say that nothing was lost. |
| Three samples are missing | The recording continues | Show 3 at once. Do not reset the count when later samples are good. |
| Less than one minute of memory is left | The recording runs | Warn the person that the recording will stop. |

## Rate contract

The board puts equal time between samples. The shortest step between two time stamps gives the measured rate.
A step of more than 1.5 requested periods is a gap, even if it is the first one. Until a step without a gap arrives, the measured rate is `not measured`.
