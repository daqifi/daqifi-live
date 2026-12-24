---
schemaVersion: 1
pattern: state-view
swimlane: Visitor → Board
status: draft
version: 1
---

# Show the board

Answer one question: which board do these signals come from?

## Invariants

- INV-004 — Show if the source is a real board or the simulator, in text, while the page is connected.
- INV-005 — Show the firmware version. Show only the last six characters of the serial number, so that a shared screenshot does not identify the board.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The demo starts | The visitor looks at the header | Show `Demo board` and `Simulated signals`. |
| A Nyquist 1 with firmware 3.10.0 connects | The experimenter looks at the header | Show the model, the firmware version and the short serial number. |
| The board is unplugged | The experimenter looks at the page | Show that no board is connected. Keep the recording on the screen. |
| The board is released | The experimenter looks at the page | Show the start page. Do not show the old board as connected. |
