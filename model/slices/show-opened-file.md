---
schemaVersion: 1
pattern: state-view
swimlane: Visitor → Recording
status: draft
version: 1
---

# Show the opened file

Answer one question: what is in this file, and what can the page not know about it?

**This is a proposal.** Nobody has approved it, and no code exists.

## Invariants

- INV-072 — Show the name of the file at the top, for as long as its signals are on the screen. Never show a board as connected.
- INV-073 — Count the gaps between the times of the rows. Never say that nothing was lost, because the file cannot show samples that are missing at its start or its end.
- INV-074 — Show the numbers in the name of the file as a part of the name only. A person can change a name.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The rows have equal steps of time | The person looks at the summary | Say `No gaps in the file`. Do not say `None` for lost samples. |
| 100 rows are missing in the middle | The person looks at the summary | Show one gap and its length. Show the gap in the line. |
| The name of the file has `missing3`, and the times have no gap | The person looks at the summary | Show the name as it is. Say `No gaps in the file`. |
| The file has one row | The person looks at the summary | Show one sample. Say that the rate is not known. |
| The file is refused | The person reads the message | Show the reason and the row. Keep what was on the screen before. |

## Open Questions

- [ ] Must the page store the rate, the firmware version and the losses in the file? The CSV starts with the column names by an approved rule. Recommendation: keep that rule, and accept that an opened file shows less than the recording did.
