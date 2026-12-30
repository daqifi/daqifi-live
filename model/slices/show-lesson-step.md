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
| Noise of 0.7 mV is on the input | The student compares averages | Show a scatter of about 0.07 mV for 100 samples. |
| A free input has an offset of 15 mV | The student compares averages | Show less scatter for more samples, and the same 15 mV next to the input. |

## Averages

The table shows the standard deviation of moving averages over the last 5 seconds. The lengths are 1, 4, 16, 64 and 100 samples.

On 2026-12-30, a free input of a real board at 1,000 Hz had a mean of 15.5 to 15.8 mV and a scatter of 0.67 to 0.70 mV. The scatter was 0.16 to 0.18 mV for 17 samples and 0.13 to 0.15 mV for 25. That fits random noise. There was no hum of the mains, so the lesson has none.
