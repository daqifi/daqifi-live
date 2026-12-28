---
schemaVersion: 1
pattern: state-change
swimlane: Visitor → Lesson
status: draft
version: 1
---

# Answer a lesson step

The student types what they measured or calculated. The page says if it is right, and why.

## Invariants

- INV-094 — Compare an answer about a measurement with what this recording shows, and not with a fixed number.
- INV-095 — After a wrong answer, give a hint first. Show the answer only when the student asks for it.
- INV-096 — Keep the answers in the memory of the page. Do not send or store them.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A signal generator is set to 7 Hz and not to 9 Hz | The student answers 7 | Say that it is right. Do not say that the signal has 9 Hz. |
| The student has counted wrong | They select **Check** | Give the hint. Offer to show the answer. |
| The student types `1,58` | They select **Check** | Read it as 1.58. |
| The student types `1,000` | They select **Check** | Read it as 1,000. |
| The student types `10,00` or `2,0` | They select **Check** | Read it as 10 or 2, and never as 1,000 or 20. |
| The student types a word | They select **Check** | Ask for a number. Do not count it as a wrong answer. |
| The input has a constant voltage | The student counts waves | Say that the recording does not show it clearly enough. |
