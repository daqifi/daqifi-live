---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Recording
status: draft
version: 1
---

# Show the saved part

Answer one question: which part is safe, and what exists only in this page?

**This is a proposal.** Nobody has approved it, and no code exists.

## Invariants

- INV-086 — Show the first and the last time of the part that was saved last, next to the state of the whole recording.
- INV-087 — Say that a part is saved only when the browser confirms that its file is complete.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The seconds from 20 to 30 were saved | The person looks at the summary | Show `Not saved` for the recording, and `Part from 0:20 to 0:30 saved`. |
| The person then saves the whole recording | The person looks at the summary | Show `Saved`. Remove the line about the part. |
| The browser can only start a download | The person saves a part | Say that the download started. |
| The disk is full | The write fails | Say that the part is not saved. Keep the recording. |
| A new recording starts | The person looks at the summary | Show nothing about the old part. |
