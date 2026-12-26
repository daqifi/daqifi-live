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
ratifiedHash: sha256:db687f5f172a2e35369b84b6f960209114240a2a264b08db51d65013dbc1509e
ratifiedSections: (preamble)=f8bbf3610a1ef040; Invariants=4670de37476aa2e5; Scenarios=b65601e842a94604
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Show the recording

Answer one question: what did I record, is it complete, and is it safe on my computer?

## Invariants

- INV-037 — Keep the loss report with its recording until that recording is replaced. It holds the missing samples, the damaged parts, the incomplete samples and the count of the board.
- INV-038 — Show if the recording is saved.
- INV-051 — Show why the recording ended, unless the person stopped it.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A complete recording has stopped | The person looks at the summary | Show its length, the number of samples, and that none were lost. |
| The last sample was damaged and no gap was found | The person looks at the summary | Show 0 missing and 1 damaged. Do not say that nothing was lost. |
| That recording was saved | The person looks at the summary | Still show 1 damaged. |
| The recording stopped after one sample | The person looks at the summary | Show one sample and the requested rate. Show `not measured` for the measured rate. |
| A recording has 919 missing samples | The person saves it | Still show the 919 missing samples. |
| The recording was saved | The person looks at the summary | Show that it is saved. |
| Memory was full | The person looks at the summary | Say that the recording stopped because memory was full, and that it is complete up to that moment. |
| The board was unplugged during the recording | The person looks at the summary | Show the samples up to that moment and the cause of the end. |
