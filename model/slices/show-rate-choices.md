---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Board
status: draft
version: 1
---

# Show rate choices

Answer one question: how fast can I sample these inputs?

## Invariants

- INV-017 — Never offer a rate above the limit that the board reported.
- INV-018 — Say before the start when a rate pauses the voltage and temperature monitoring of the board.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The board reports 4,921 Hz for 16 inputs | The person opens the list | Offer common rates below the limit, and the limit itself. |
| Four inputs are chosen. The board reports 5,713 Hz with monitoring and 8,979 Hz without | The person chooses 6,000 Hz | Say that monitoring pauses above 5,713 Hz. |
| The board reports no limit | The page asks for it | Offer no rate. Explain that the board did not answer. |

## Open Questions

- [ ] May the page pause monitoring by itself for the highest rates? The proof of concept does, and says so. Recommendation: keep that, with the notice.
