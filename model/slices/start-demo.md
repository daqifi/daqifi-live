---
schemaVersion: 1
pattern: state-change
swimlane: Visitor → Board
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/2
shippedVersion: 1
shippedOn: 2026-12-23
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:8da3f0678b02fddddb5e60cc077f24ab98f5efd8977627273e9123d0919b9458
ratifiedSections: (preamble)=dd760dc22f649264; Demo contract=78302e79781ff7d6; Invariants=e86cc28051fc4dc4; Open Questions=379213ae4975009f; Scenarios=2dd374787782e1eb
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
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
