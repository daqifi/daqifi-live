---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Save a recording

The experimenter saves the recording as a CSV file for a spreadsheet or a script.

## Invariants

- INV-039 — Write one row per sample, in volts, with the time in seconds. Leave the cell of a missing value empty.
- INV-040 — Keep the data on the computer of the person. Send no sample, serial number or file to a server.
- INV-041 — Report a recording as saved only when the browser confirms that the file is complete.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording has 1.8 million samples of 16 inputs | The person saves it | Write the whole file. Keep the page usable. |
| The person closes the file dialog | No file was chosen | Change nothing. The recording stays unsaved. |
| The disk is full | The write fails | Report the failure. Keep the recording. |
| The browser can only start a download | The person saves | Say that the download started. Do not say that the file is saved. |
| The signals are simulated | The person opens the file | Read `simulated` in every heading. |

## Open Questions

- [ ] Must the file also hold the rate, the firmware version and the loss? A header above the column names breaks some spreadsheet imports. Recommendation: keep the CSV plain and put these facts in the file name or a second file.
