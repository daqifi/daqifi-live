---
schemaVersion: 1
pattern: state-change
swimlane: Visitor → Board
status: draft
version: 1
---

# Start the demo

A visitor without a board wants to see what the page does. The demo runs a simulated board in the page.

## Invariants

- INV-001 — Run the demo without a board, without Web Serial and without a network connection after the page has loaded.
- INV-002 — Send simulated bytes through the same decoder, session and recording code as the bytes of a real board.
- INV-003 — Mark simulated signals on the page, in the suggested file name and in every CSV heading.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The browser has no Web Serial | The visitor starts the demo | Show live simulated signals. |
| A real board is connected | The visitor looks for the demo | Do not offer the demo until the board is released. |
| The demo runs | The visitor saves the recording | Say that the signals are simulated in the file name and in each heading. |
| The demo has just started | The pendulum passes its light gate | Show a pulse on `DIO0` at the same moment. |
| The simulated board accepts 16 inputs | The visitor asks for a rate above its limit | Refuse the start with the same error as the firmware. |

## Demo contract

The demo opens with four analog inputs and `DIO0` at 1,000 Hz and starts to record at once. The visitor can stop, choose other inputs and start again.
The simulated board follows firmware 3.10.0. It answers the same commands, applies the same rate formula and drops samples when nobody reads them.
Its light gate gives one pulse on `DIO0` each time the pendulum passes the middle.
Compare it with recorded replies of a real board. Do not tune it to make a test pass.

## Open Questions

- [ ] Which signals should the demo show first? The proof of concept starts with a heartbeat, a pendulum, a bouncing ball and a guitar string. The light gate belongs to the pendulum.
