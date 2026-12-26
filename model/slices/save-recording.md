---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/25
shippedVersion: 1
shippedOn: 2026-12-26
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-24
ratifiedHash: sha256:93c7ae1ebf7eca2671c95b198e5d143d5d7f7a84e58f70e9495cce9cf239fa24
ratifiedSections: (preamble)=6a28972db7954aab; Invariants=578a1e802e169bce; Scenarios=007702868bcaca70
reviewedBy: Tyler Kron
reviewedOn: 2026-12-24
version: 1
---

# Save a recording

The experimenter saves the recording as a CSV file for a spreadsheet or a script.

## Invariants

- INV-039 — Write one row per sample, in volts, with the time in seconds. Leave the cell of a missing value empty.
- INV-066 — Write a digital line as `1` for high and `0` for low, in the same row as the volts of that sample.
- INV-040 — Keep the data on the computer of the person. Send no sample, serial number or file to a server.
- INV-055 — Start the CSV with the column names. Put the local start time with its difference from UTC, the requested rate, the firmware version and the number of missing samples in the suggested file name. Add the numbers of damaged parts and incomplete samples if there are any.
- INV-041 — Report a recording as saved only when the browser confirms that the file is complete.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording has 1.8 million samples of 16 inputs | The person saves it | Write the whole file. Keep the page usable. |
| The person closes the file dialog | No file was chosen | Change nothing. The recording stays unsaved. |
| The disk is full | The write fails | Report the failure. Keep the recording. |
| The browser can only start a download | The person saves | Say that the download started. Do not say that the file is saved. |
| 1,000 Hz was requested and 3 samples are missing | The page suggests a file name | Include `1000Hz`, `fw3.10.0` and `missing3`. |
| The recording started on 2026-12-24 at 16:21:34, 7 hours behind UTC | The page suggests a file name | Include `2026-12-24-16-21-34-0700`. |
| Two recordings start at 1:30, before and after the clocks go back | The page suggests a file name for each | Give them different names, with `-0600` and `-0700`. |
| No sample is missing and one part is damaged | The page suggests a file name | Include `missing0` and `damaged1`. |
| `AI0` and `DIO0` were recorded | The person opens the file | Read the columns `time_s`, `AI0 (V)` and `DIO0`. |
| A digital value is missing | The person opens the file | Find an empty cell, and not a `0`. |
| The signals are simulated | The person opens the file | Read `simulated` in every heading. |
