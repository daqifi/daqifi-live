---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Show recording health

Answer one question: can I trust this recording, and how long can it go on?

## Invariants

- INV-032 — Say that nothing was lost only when no sample is missing or damaged.
- INV-033 — Show the recording time that is left before the page [stops a full recording](stop-full-recording.md).

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| No sample is missing | The person looks at the status | Show `None` for lost samples. |
| Three samples are missing | The recording continues | Show 3 at once. Do not reset the count when later samples are good. |
| Less than one minute of memory is left | The recording runs | Warn the person that the recording will stop. |
