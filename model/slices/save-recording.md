---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:34e0fbee9f544f0329b91a132af6ced6591ea059293482b9f405202cf50c7eb0
ratifiedSections: (preamble)=6a28972db7954aab; Invariants=913f76dab3ff116d; Scenarios=4e7a88b72481a71e
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Save a recording

The experimenter saves the recording as a CSV file for a spreadsheet or a script.

## Invariants

- INV-039 — Write one row per sample, in volts, with the time in seconds. Leave the cell of a missing value empty.
- INV-066 — Write a digital line as `1` for high and `0` for low, in the same row as the volts of that sample.
- INV-040 — Keep the data on the computer of the person. Send no sample, serial number or file to a server.
- INV-055 — Start the CSV with the column names. Put the requested rate, firmware version and number of missing samples in the suggested file name. Add the numbers of damaged parts and incomplete samples if there are any.
- INV-041 — Report a recording as saved only when the browser confirms that the file is complete.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording has 1.8 million samples of 16 inputs | The person saves it | Write the whole file. Keep the page usable. |
| The person closes the file dialog | No file was chosen | Change nothing. The recording stays unsaved. |
| The disk is full | The write fails | Report the failure. Keep the recording. |
| The browser can only start a download | The person saves | Say that the download started. Do not say that the file is saved. |
| 1,000 Hz was requested and 3 samples are missing | The page suggests a file name | Include `1000Hz`, `fw3.10.0` and `missing3`. |
| No sample is missing and one part is damaged | The page suggests a file name | Include `missing0` and `damaged1`. |
| `AI0` and `DIO0` were recorded | The person opens the file | Read the columns `time_s`, `AI0 (V)` and `DIO0`. |
| A digital value is missing | The person opens the file | Find an empty cell, and not a `0`. |
| The signals are simulated | The person opens the file | Read `simulated` in every heading. |
