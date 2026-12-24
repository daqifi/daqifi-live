---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Board
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:a46a207546967f397455f7ab4685e52016efc8776b2b488545a86d4cf5c6d7b1
ratifiedSections: (preamble)=fff91598c303e5d8; Invariants=ee27b92cf6191d44; Open Questions=d701b1512340136c; Scenarios=e9556f1ee50fe50e
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Show rate choices

Answer one question: how fast can I sample these inputs?

## Invariants

- INV-017 — Never offer a rate above the limit that the board reported.
- INV-053 — Pause monitoring only for a rate that needs it.
- INV-063 — If a digital line is chosen, say which pulses are too short to record at the chosen rate.
- INV-018 — Say before the start when a rate pauses the voltage and temperature monitoring of the board.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The board reports 4,921 Hz for 16 inputs | The person opens the list | Offer common rates below the limit, and the limit itself. |
| Four inputs are chosen. The board reports 5,713 Hz with monitoring and 8,979 Hz without | The person chooses 6,000 Hz | Say that monitoring pauses above 5,713 Hz. |
| `DIO0` and 1,000 Hz are chosen | The person looks at the rate | Say that a pulse shorter than 1 ms can be missed. |
| The board reports no limit | The page asks for it | Offer no rate. Explain that the board did not answer. |

## Open Questions

- [ ] Does the highest rate hold with digital lines? The firmware does not lower its USB limit for them, but each sample grows by 9 bytes. Measure 16 analog inputs with digital lines, and digital lines alone.
