---
schemaVersion: 1
pattern: state-change
swimlane: Visitor → Recording
status: draft
version: 1
---

# Open a recording file

The visitor opens a CSV file that this page saved before, and looks at it with the same tools. No board is necessary.

**This is a proposal.** Nobody has approved it, and no code exists.

## Invariants

- INV-068 — Open only a file with the columns that this page writes. Refuse any other file, and name the first row that is wrong.
- INV-069 — Never change a value of the file, and never fill in a value that is missing.
- INV-070 — Read the file on the computer of the person. Send nothing to a server.
- INV-071 — Never replace a recording that is not saved, unless the person agrees.
- INV-088 — Open a file only while no board is connected. A board must never stay connected behind the signals of a file.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A file was saved by this page | The person opens it | Show each input with its name, its volts and its times. |
| The headings of the file say `simulated` | The person opens it | Show `Simulated signals`, as in the demo. |
| A cell is empty | The person looks at that time | Show a gap for that input. |
| A cell holds the text `n/a` | The person opens the file | Refuse it. Name the row and the column. |
| The time of a row is not later than the time of the row before | The person opens the file | Refuse it. Name the row. |
| A spreadsheet has saved the file again with semicolons | The person opens the file | Refuse it. Say that a spreadsheet can change the file, and ask for the original one. |
| The file needs more memory than the limit | The person opens it | Refuse it, and say how many samples fit. |
| A real recording in the page is not saved | The person opens a file | Ask before the page replaces the recording. |
| A board is connected | The person drops a file on the page | Open nothing. Say that the board must be disconnected first. Keep the board and the recording as they are. |
| The connection was lost, and its recording is not saved | The person opens a file and does not agree to replace the recording | Keep the recording on the screen. |
| The connection was lost, and its recording is not saved | The person opens a file that is refused | Keep the recording on the screen. |

## Open Questions

- [ ] Where does a person open a file? Recommendation: a third button on the start page, and a file that is dropped on the page.
- [ ] A file has volts, and the page keeps the readings of the board. The volts of a file need about twice the memory. Recommendation: measure this with a full recording before we set the limit.
- [ ] Must the page also read the files of the DAQiFi app? Recommendation: no. Their columns are different and can change with each version of the app.
