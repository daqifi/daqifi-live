---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Board
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:cacc5af6f14e90d2d01d5a062745fc8e4dc9103dbc4ecbba170a6f959a14d646
ratifiedSections: (preamble)=958b3730d5bb6740; Digital line contract=893dd69d13df2dc8; Invariants=f94dffc987c91aff; Scenarios=c6d04867b5f8f41f
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Show available inputs

Answer one question: which inputs of this board can I record now?

## Invariants

- INV-059 — Offer only inputs that the board can record now. Show each other input with the reason why not.
- INV-061 — Offer digital lines only if the firmware sends each reading with the sample that it belongs to. Version 3.10.0 is the first.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A Nyquist 1 has just been switched on | The person opens the input list | Offer `AI0` to `AI15` and `DIO0` to `DIO15`. |
| Another program made `DIO3` an output | The person opens the input list | Show `DIO3` as not available, with the reason `set as an output`. |
| A counter on the board uses `DIO5` | The person opens the input list | Show `DIO5` as not available, with the name of its user. |
| The board has firmware 3.9.1 | The person opens the input list | Offer the analog inputs. Say that digital lines need firmware 3.10.0. |
| The board does not answer for one line | The page asks for its state | Show that line as not available. Offer the others. |

## Digital line contract

The firmware source has these facts. They have not been tried from the page on a board.

- All 16 lines are inputs after the board is switched on.
- `DIO:PORt:DIRection? <line>` answers `0` for an input and `1` for an output.
- For a line that another function of the board uses, that query fails and the error names the user. The stream sends `0` for such a line, with no mark. The page must ask for each line before it offers it.
- Before 3.10.0, a digital reading could arrive in a later sample after a delay. Its time was then wrong, and the page cannot detect that. The board reports no capability for this, so check the version number.
