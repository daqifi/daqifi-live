---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: draft
version: 1
---

# Choose inputs

The experimenter picks the analog inputs to record. The board reports how fast it can sample them.

## Invariants

- INV-014 — Apply every choice, including one that is made while the board still answers the one before.
- INV-015 — Take the highest rate from the board, for exactly the inputs that are chosen. Never calculate it in the page.
- INV-016 — Reject a change of inputs while a recording runs.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| No input is chosen | The person clicks 16 inputs one after the other without waiting | Choose all 16. Report the rate for 16 inputs. |
| All inputs are chosen | The person clears the list | Offer no rate. Do not allow a start. |
| A recording runs | The person looks at the inputs | Show them as locked. Say how to change them. |
| A chosen rate is above the new limit | The person adds inputs | Lower the rate to the new limit and show it. |

## What the bench test taught

The proof of concept locked the list after each click while it asked the board. On the real board, quick clicks were lost: 16 clicks chose one input. A fake port that answered at once hid the fault.
Test this rule with a board that takes at least 100 ms to answer.
