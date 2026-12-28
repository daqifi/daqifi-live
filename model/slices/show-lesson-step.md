---
schemaVersion: 1
pattern: state-view
swimlane: Visitor → Lesson
status: draft
version: 1
---

# Show a lesson step

Answer one question: what do I do now?

## Invariants

- INV-091 — Say what is missing before a question can be answered: the inputs, the rate, the resistor or more samples.
- INV-092 — Calculate each value in a lesson from the stored samples of the recording, for a simulated and for a real board.
- INV-093 — Let the student go to the next step at any time, also without an answer.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The step needs 10 Hz and the recording runs at 1,000 Hz | The student looks at the step | Say `Select Stop, choose 10 Hz and select Start.` |
| The step needs two inputs and only one is recorded | The student looks at the step | Name the inputs to choose. |
| The step needs another resistor and the board is simulated | The student selects the button for the swap | Change the voltage during the recording. |
| The step needs another resistor and the board is real | The student looks at the step | Say which resistor to put in. The page can't see it. |
| Noise of 20 mV is on the input | The student compares averages | Show a scatter of about 2 mV for 100 samples. |
| A hum of 60 Hz is on the input at 1,000 Hz | The student compares averages | Show less scatter for 17 samples than for 25. |

## Averages

The table shows the standard deviation of moving averages over the last 5 seconds. The lengths are 1, 10, 17, 20, 25 and 100 samples.
At 1,000 Hz, 17 samples hold one wave of 60 Hz mains, 20 samples one wave of 50 Hz mains, and 100 samples full waves of both.
