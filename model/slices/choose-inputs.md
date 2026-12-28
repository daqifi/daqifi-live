---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: implemented
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-28
ratifiedHash: sha256:f26dd01d721e7339fc5b34fa48b794c699fb7a73c571d741f6b8fa4ebe9b0271
ratifiedSections: (preamble)=e1f4c56778aaf45a; Digital port contract=0d5b6801e8346916; Invariants=9951e8cfab30a201; Rate contract=2bd89022914c847e; Scenarios=a1137800403a55f8; What the bench test taught=ef2bb4f1810aca1d
reviewedBy: Tyler Kron
reviewedOn: 2026-12-28
implementedIn: https://github.com/daqifi/daqifi-live/pull/36
shippedVersion: 2
shippedOn: 2026-12-28
version: 2
---

# Choose inputs

The experimenter picks the analog inputs and digital lines to record. The board reports how fast it can sample them.

## Invariants

- INV-014 — Apply every choice, including one that is made while the board still answers the one before.
- INV-015 — Take the highest rate from the board, for exactly the inputs that are chosen. Never calculate it in the page. The one exception: offer 5,859 Hz in place of 5,860 Hz.
- INV-060 — Never change the direction or the level of a digital line. Other equipment can depend on it.
- INV-016 — Reject a change of inputs while a recording runs.
- INV-084 — On a phone, show the strips or the inputs, one at a time in the same place. Keep the buttons to start, to stop and to change between the two in view, with the strips and with the inputs.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| No input is chosen | The person clicks 16 inputs one after the other without waiting | Choose all 16. Report the rate for 16 inputs. |
| `AI0` is chosen | The person adds `DIO0` and `DIO1` | Turn the digital port on. Ask the board for its highest rate again. |
| Only `DIO0` is chosen | The board reports a rate | Offer that rate. Allow a start without an analog input. |
| `DIO0` is the only digital line that is chosen | The person removes it | Turn the digital port off. |
| The board reports a highest rate of 5,860 Hz | The page offers it | Offer 5,859 Hz as the highest rate. |
| All inputs are chosen | The person clears the list | Offer no rate. Do not allow a start. |
| A recording runs | The person looks at the inputs | Show them as locked. Say how to change them. |
| The demo opens on a phone | The person looks at the page | Show every strip, the losses and the button to stop without scrolling. Say how many inputs are recorded. |
| The strips are on a phone | The person selects **Inputs** | Show the inputs in place of the strips, with a target of at least 40 pixels for each one. A recording that runs goes on. |
| A phone shows the inputs | The person starts a recording | Show the strips again. |
| The phone is on its side | The strips are shown | Put the controls next to the strips, so that the strips keep the height. Show the five inputs of the demo and the controls without scrolling in a page of 748 x 241 pixels. |
| A chosen rate is above the new limit | The person adds inputs | Lower the rate to the new limit and show it. |

## Rate contract

At 5,860 Hz, 7 wraps of the 32-bit counter of the board are a whole number of samples. The time stamps then fit two different gaps, and a clock of the computer that somebody has just set can make the page choose the wrong one.
At 5,859 Hz, the first other gap that fits is 1,793 wraps longer, or more than 50 hours.

## Digital port contract

The board streams all 16 lines or none. `DIO:PORt:ENAble` sets this, and [connecting](connect-board.md) records the state that it found.
Set it before the page asks for the highest rate, because the board needs at least one active input to report a rate.

## What the bench test taught

The proof of concept locked the list after each click while it asked the board. On the real board, quick clicks were lost: 16 clicks chose one input. A fake port that answered at once hid the fault.
Test this rule with a board that takes at least 100 ms to answer.
