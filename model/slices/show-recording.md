---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Show the recording

Answer one question: what did I record, is it complete, and is it safe on my computer?

## Invariants

- INV-037 — Keep the loss report with its recording until that recording is replaced.
- INV-038 — Show if the recording is saved.
- INV-051 — Show why the recording ended, unless the person stopped it.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A complete recording has stopped | The person looks at the summary | Show its length, the number of samples, and that none were lost. |
| A recording has 919 missing samples | The person saves it | Still show the 919 missing samples. |
| The recording was saved | The person looks at the summary | Show that it is saved. |
| Memory was full | The person looks at the summary | Say that the recording stopped because memory was full, and that it is complete up to that moment. |
| The board was unplugged during the recording | The person looks at the summary | Show the samples up to that moment and the cause of the end. |
