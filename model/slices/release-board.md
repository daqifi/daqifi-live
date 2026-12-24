---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: draft
version: 1
---

# Release the board

The experimenter disconnects the board, so that another program or person can use it.

## Invariants

- INV-042 — Ask before a release, a restart or a closed page discards an unsaved recording of a real board.
- INV-043 — Restore the settings that [connecting](connect-board.md) recorded, and read them back.
- INV-044 — Release the port even if a setting was not restored. Name that setting.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording is not saved | The person disconnects | Ask first. If the person cancels, keep the board and the recording. |
| The page changed the inputs and the command echo | The person disconnects | Restore both. |
| The board does not answer | The person disconnects | Release the port and name the settings that may have changed. |
| The page closes without a disconnect | The board is connected again later | Connect as usual. The earlier settings are lost. |

## What the bench test taught

The proof of concept left the command echo off and all inputs on. A person who opened a terminal afterwards would have seen no echo.

## Open Questions

- [ ] Must SD logging go on again if it was on before? Recommendation: no. The next USB stream of any program would then write over the last recording. Tell the person that it is off.
