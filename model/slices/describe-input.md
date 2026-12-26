---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Describe an input

The experimenter gives an input a name, and a unit with a scale if a sensor is connected to it. The page can then show `Pressure 2.31 bar` next to `AI0`.

**This is a proposal.** Nobody has approved it, and no code exists.

## Invariants

- INV-075 — Calculate the value in the unit as volts × factor + offset. Use the same two numbers for the screen and the file.
- INV-076 — Keep the volts and the readings of the board as they are. A change of the scale never changes them.
- INV-077 — Never use a scale that the person did not enter during this visit. An old scale on a new sensor gives a wrong value that looks right.
- INV-078 — Accept a unit only with a factor and an offset. Accept a name without them.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A sensor gives 0.5 V at 0 bar and 4.5 V at 10 bar | The person enters these two points | Calculate a factor of 2.5 and an offset of -1.25. Show both. |
| That scale is set | The input reads 2.5 V | Show 5 bar. |
| The two points have the same volts | The person applies the scale | Refuse it. Say that the two voltages must be different. |
| The person enters a name and no unit | The person applies it | Show the name with the volts. |
| Two inputs get the same name | The person applies the second one | Accept it. `AI0` and `AI1` stay on the screen and in the file. |
| The name starts with `=`, `+`, `-` or `@` | The person applies it | Refuse it. A spreadsheet can run such a heading as a formula. |
| A recording has ended | The person corrects the scale | Show the whole recording with the new scale. Mark the recording as not saved. |
| The person comes back the next day | The page opens | Show `AI0` without a name and a unit. |
| The person describes a digital line | The person enters a name | Accept the name. Offer no unit and no scale. |

## Open Questions

- [ ] Must the page remember the names and scales in the browser? It would save time in a lab with fixed sensors. Recommendation: not in the first version, because of INV-077. Later, the page can offer the old scale and ask each time.
- [ ] Do we need curves, for example for a thermistor? Recommendation: no. A straight line covers most sensors with a voltage output.
- [ ] Can the person change a scale while a recording runs? Recommendation: yes. The volts do not change, and the whole recording gets the new scale at once.
- [ ] What happens to the names and scales when the person connects again in the same tab? The page keeps the last recording on the screen until the next one starts (INV-047). Both boards have an `AI0`, and "during this visit" in INV-077 can mean both. See the next section.

### Undecided: connect again after a recording with a scale

**Nobody has decided this.** The table is the recommendation. In each case, `AI0` was `Pressure` in bar with a factor of 2.5 and an offset of -1.25, a recording is on the screen, and the board was unplugged.

| The board that connects | The old recording, and its file | The first new reading of `AI0`, at 2.5 V |
| --- | --- | --- |
| The same serial number | `Pressure`, 5 bar at 2.5 V. The file has both columns. | The name and the scale are there, but not in use. The page asks one time: use them again? It shows 2.5 V until the person says yes, and 5 bar after that. |
| Another serial number | The same as above. Nothing about it changes. | 2.5 V, without a name. The old scale is not offered. |
| No serial number, or only zeros | The same as above. | 2.5 V, without a name. The page cannot know that it is the same board. |

Recommendation: a recording keeps its own names and scales, and a board starts in volts. A new description of `AI0` then never changes the recording of the board before.

The alternative for the same board is to go on without the question. It saves one click after a loose cable. But a person can change the sensor while the board is unplugged, and the old scale then gives a wrong value that looks right.

After the decision, these cases become scenarios, and INV-077 says "for this board" in place of "during this visit".
