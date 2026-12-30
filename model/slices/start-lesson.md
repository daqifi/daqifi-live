---
schemaVersion: 1
pattern: state-change
swimlane: Visitor → Lesson
status: draft
version: 1
---

# Start a lesson

A student wants to learn how to measure, with or without a board. A teacher wants to send a class one address for it.

## Invariants

- INV-087 — Offer each lesson with the simulated board, in every browser that runs the demo. Offer it with a real board too, if the browser can connect one.
- INV-088 — Do not start a recording for the student. Choose the inputs of the lesson, and leave the start and the rate to the student.
- INV-089 — For a real board, say what the student needs and how to connect it, before the first step. Never ask the student to give an input less than 0 V or more than 5 V.
- INV-090 — Open the page on a lesson when the address names it. Ask before a board is used.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The browser has no Web Serial | The student chooses a lesson | Offer the simulated board only. |
| The browser can connect a board | The student chooses a lesson and then the own board | Open the prompt of the browser. After the connection, show how to build the circuit. |
| The address ends with `?lesson=divider` | The page opens | Ask which board to use for the lesson about the voltage divider. |
| The address names a lesson that does not exist | The page opens | Show the start page. |
| A lesson with the simulated board runs | The student saves the recording | [Mark the signals as simulated](start-demo.md), as in the demo. |
| A lesson runs | The student closes it | Keep the board and the recording. |

## Lessons

| Address | Subject | Inputs |
| --- | --- | --- |
| `?lesson=sample-rate` | A wave of 9 Hz at 1,000, 10 and 50 samples a second | `AI0` |
| `?lesson=divider` | The voltage between two resistors, and an unknown resistor | `AI0`, `AI1` |
| `?lesson=noise` | The scatter of samples and of averages, and an offset | `AI0`, `AI1` |

## Circuits

An input of a Nyquist 1 is like a resistor of 20 kΩ to ground. On 2026-12-29, 5.02 V through 9.85 kΩ gave 3.33 V on a real board. So the divider has resistors of 2.2 kΩ and less, and the simulated board counts the load in. With two resistors of 10 kΩ, the student would see 2.0 V where the rule says 2.5 V.

## Open Questions

- [ ] Has a teacher read the lessons, and done them with students?
- [ ] Has someone built the three circuits on a real board? The board has no analog output, so the first lesson needs a signal generator.
- [x] Does an open input pick up enough hum for a lesson? No. On a real board (2026-12-30), 60 Hz was not above the noise. The noise lesson shows an offset instead.
