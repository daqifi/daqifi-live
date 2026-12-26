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
ratifiedHash: sha256:c3a3ee6ccddbf28c3d2d87c7f5590a179c6c0a32f1454c31ef5b377c8694e480
ratifiedSections: (preamble)=9b94d03ea9598724; Invariants=9a2479957b010e3e; Scenarios=67757be603b48c38
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Show recording settings

Answer one question: what am I recording now?

## Invariants

- INV-022 — Show the inputs, requested rate and monitoring state of the recording itself, and not those of the next one.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording runs with 16 inputs | The person looks at the controls | Show the 16 inputs and the requested rate as locked. |
| The rate paused monitoring | The recording runs | Show that monitoring is paused. |
| A recording has stopped | The person chooses other inputs | Keep the strips and the report of the stopped recording until a new one starts. |
