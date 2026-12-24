---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:b3f1710753212bdb85a62f3549fae0dbdb0816895ad8588f4d520dfd865a005a
ratifiedSections: (preamble)=e1f4c56778aaf45a; Digital port contract=0d5b6801e8346916; Invariants=35e565dce2fee7a8; Scenarios=a37b80ea54e5cf04; What the bench test taught=ef2bb4f1810aca1d
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Choose inputs

The experimenter picks the analog inputs and digital lines to record. The board reports how fast it can sample them.

## Invariants

- INV-014 — Apply every choice, including one that is made while the board still answers the one before.
- INV-015 — Take the highest rate from the board, for exactly the inputs that are chosen. Never calculate it in the page.
- INV-060 — Never change the direction or the level of a digital line. Other equipment can depend on it.
- INV-016 — Reject a change of inputs while a recording runs.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| No input is chosen | The person clicks 16 inputs one after the other without waiting | Choose all 16. Report the rate for 16 inputs. |
| `AI0` is chosen | The person adds `DIO0` and `DIO1` | Turn the digital port on. Ask the board for its highest rate again. |
| Only `DIO0` is chosen | The board reports a rate | Offer that rate. Allow a start without an analog input. |
| `DIO0` is the only digital line that is chosen | The person removes it | Turn the digital port off. |
| All inputs are chosen | The person clears the list | Offer no rate. Do not allow a start. |
| A recording runs | The person looks at the inputs | Show them as locked. Say how to change them. |
| A chosen rate is above the new limit | The person adds inputs | Lower the rate to the new limit and show it. |

## Digital port contract

The board streams all 16 lines or none. `DIO:PORt:ENAble` sets this, and [connecting](connect-board.md) records the state that it found.
Set it before the page asks for the highest rate, because the board needs at least one active input to report a rate.

## What the bench test taught

The proof of concept locked the list after each click while it asked the board. On the real board, quick clicks were lost: 16 clicks chose one input. A fake port that answered at once hid the fault.
Test this rule with a board that takes at least 100 ms to answer.
