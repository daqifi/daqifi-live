---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Show described signals

Answer one question: what does my sensor measure now?

**This is a proposal.** Nobody has approved it, and no code exists.

## Invariants

- INV-079 — Show the input, such as `AI0`, next to every name that a person gave.
- INV-080 — Show the unit next to every value in that unit. Never show such a value as volts.
- INV-081 — Write the volts of every input to the file. Add a second column for the value in the unit, with the name, the input and the unit in its heading.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| `AI0` is `Pressure` in bar | The person looks at the strip | Show `Pressure`, `AI0` and the value in bar. |
| The same input | The person moves the reading line | Show the value in bar and the volts of the same sample. |
| `AI0` is in bar and `AI1` is in volts | The person chooses the scale from 0 to 5 V | Apply it to the volts of both. Label the strip of `AI0` with the values in bar at its ends. |
| A reading of `AI0` is missing | The person saves the file | Leave both cells empty. |
| `AI0` is `Pressure` in bar | The person opens the file | Read the columns `time_s`, `AI0 (V)` and `Pressure AI0 (bar)`. |
| The signals are simulated | The person opens the file | Read `simulated` in the heading of the second column too. |

## Open Questions

- [ ] The second column makes the file larger. Recommendation: accept that. A file without the volts cannot be corrected after a wrong scale.
- [ ] This adds a column to the approved file format of [saving](save-recording.md). A file without a described input stays as it is now.
