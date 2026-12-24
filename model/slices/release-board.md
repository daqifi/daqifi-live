---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: ready-to-implement
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:65852944c40dbc80957c3025aa21ce77d8cfed3924bb68718f00ed84bfd55f88
ratifiedSections: (preamble)=b9b0e315f592d6e3; Invariants=350d37795c993c67; Scenarios=c929eec9e991e05f; What the bench test taught=c661d9a9f53b805b
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Release the board

The experimenter disconnects the board, so that another program or person can use it.

## Invariants

- INV-042 — Ask before a release, a restart or a closed page discards an unsaved recording of a real board.
- INV-043 — Restore the settings that [connecting](connect-board.md) recorded, and read them back. INV-054 and INV-067 are the exceptions.
- INV-044 — Release the port even if a setting was not restored. Name that setting.
- INV-054 — Leave SD logging off. If it was on before, tell the person that it is off now.
- INV-067 — Leave the stream target on USB, also if it was WiFi before.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording is not saved | The person disconnects | Ask first. If the person cancels, keep the board and the recording. |
| The page changed the inputs, the digital port and the command echo | The person disconnects | Restore all three. |
| SD logging was on before the page connected | The person disconnects | Leave it off and say so. The next USB stream of any program would otherwise write over the last recording. |
| The stream target was WiFi before the page connected | The person disconnects | Leave it on USB. A program on WiFi and a program on USB can then both start a stream. |
| The board does not answer | The person disconnects | Release the port and name the settings that may have changed. |
| The page closes without a disconnect | The board is connected again later | Connect as usual. The earlier settings are lost. |

## What the bench test taught

The proof of concept left the command echo off and all inputs on. A person who opened a terminal afterwards would have seen no echo.
