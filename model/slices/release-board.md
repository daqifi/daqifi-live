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
- INV-043 — Restore the settings that [connecting](connect-board.md) recorded, and read them back. INV-054 is the one exception.
- INV-044 — Release the port even if a setting was not restored. Name that setting.
- INV-054 — Leave SD logging off. If it was on before, tell the person that it is off now.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording is not saved | The person disconnects | Ask first. If the person cancels, keep the board and the recording. |
| The page changed the inputs, the digital port and the command echo | The person disconnects | Restore all three. |
| SD logging was on before the page connected | The person disconnects | Leave it off and say so. The next USB stream of any program would otherwise write over the last recording. |
| The board does not answer | The person disconnects | Release the port and name the settings that may have changed. |
| The page closes without a disconnect | The board is connected again later | Connect as usual. The earlier settings are lost. |

## What the bench test taught

The proof of concept left the command echo off and all inputs on. A person who opened a terminal afterwards would have seen no echo.
