---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Save a part

The experimenter saves only the time that is on the screen. A long recording often has a few seconds that matter.

**This is a proposal.** Nobody has approved it, and no code exists.

At 4,920 samples per second, a recording has more rows after 3.5 minutes than Excel can open. A full recording has 5.6 million rows, and Excel opens 1,048,576.

## Invariants

- INV-082 — Write every sample from the first time to the last time on the screen, with the same columns and values as the whole file.
- INV-083 — Keep the times of the recording. Do not start the part at zero.
- INV-084 — Never mark the recording as saved because a part was saved.
- INV-085 — Say `part` in the suggested file name, with the first and the last time. Count the missing samples of that part only.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording of 60 seconds has ended, and the screen shows the seconds from 20 to 30 | The person saves the part | Write the rows from 20 to 30 seconds. The first time is `20.` and not `0.` |
| The same rows are in the whole file | A person compares the two files | Find the same text in each row. |
| The recording has 919 missing samples, and none in the part | The page suggests a file name | Include `part`, `20s-30s` and `missing0`. |
| The part has a gap at its start | The page suggests a file name | Count the samples that are missing inside the part. |
| Only the part was saved | The person selects **Disconnect** | Ask before the page removes the recording. |
| A recording runs | The person looks for this command | Do not offer it. |
| The recording is shorter than the window | The person looks at the command | Offer only the whole recording. |

## Open Questions

- [ ] Is the part always the time on the screen? Recommendation: yes. The person sees what goes into the file, and the page needs no second way to choose a time. The longest window is 60 seconds, which is 295,000 rows at the highest rate.
- [ ] With that answer, a part never has too many rows for Excel. Must **Save CSV** give the warning for the whole recording? Recommendation: yes, one line in the summary.
