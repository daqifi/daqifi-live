---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: draft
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
