---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Board
status: draft
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
version: 2
---

# Show connection help

Answer one question: what can I do now to get this board connected?

## Invariants

- INV-012 — Give every refusal its own cause and one next step.
- INV-013 — Tell a blocked browser setting apart from a missing browser feature. The first needs an administrator. The second needs another browser.
- INV-083 — On Linux, when the prompt closes without a board, show how to give a Chromium snap access to USB. Say that this access is for all USB devices. Change only the hint. The session, an unsaved recording and the board stay as they are. Do not call the closed prompt an error.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The browser has no Web Serial | The start page opens | Say which browsers can connect a board. Keep the demo available. |
| A policy blocks serial devices | The person tries to connect | Say that an administrator can allow `https://live.daqifi.com`. Link the page for administrators. |
| The DAQiFi app holds the port | The person tries to connect | Tell the person to disconnect the board in that program. |
| The board records to its SD card | The page shows the refusal | Offer two choices: leave it alone, or stop the recording and connect. |
| The board streams over WiFi | The page shows the refusal | Offer two choices: leave it alone, or stop the stream and connect. |
| The start page is open on Linux | The person closes the prompt without a board | Replace the hint below the buttons with: "No board in the list? If Chromium is a snap, run `sudo snap connect chromium:raw-usb` and start it again. This gives Chromium access to all USB devices." Open no dialog. |
| The start page is open on another system | The person closes the prompt without a board | Change nothing. |
| The firmware is too old | The page shows the refusal | Name the version that was found. Link the firmware update. |
| A stream is in progress and its target is unknown | The page shows the refusal | Offer the same two choices, and say that a recording can end. |
| The board is another model | The page shows the refusal | Name the model and say that this page supports the Nyquist 1. |
| The page is open on an address without HTTPS | The start page opens | Link `https://live.daqifi.com` and say that the browser needs a secure address. |

## Open Questions

- [ ] Does a managed Chromebook report a policy block in a way that the page can recognize? Check on a real one.
