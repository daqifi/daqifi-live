---
schemaVersion: 1
pattern: state-view
swimlane: Experimenter → Board
status: implemented
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-28
ratifiedHash: sha256:eea937fa2b88df7cd73413e21f839185d2ee9a46bb9219af0f1bc6cb6fb1dc23
ratifiedSections: (preamble)=94495a34342bb561; Invariants=f7c8dcb450bcaa97; Open Questions=0e9ed9a8ff780433; Scenarios=b552ddef81ac4554
reviewedBy: Tyler Kron
reviewedOn: 2026-12-28
implementedIn: https://github.com/daqifi/daqifi-live/pull/36
shippedVersion: 3
shippedOn: 2026-12-28
version: 3
---

# Show connection help

Answer one question: what can I do now to get this board connected?

## Invariants

- INV-012 — Give every refusal its own cause and one next step.
- INV-013 — Tell a blocked browser setting apart from a missing browser feature. The first needs an administrator. The second needs another browser.
- INV-083 — On Linux, when the prompt closes without a board, show how to give a Chromium snap access to USB. Say that this access is for all USB devices. Change only the hint. The session, an unsaved recording and the board stay as they are. Do not call the closed prompt an error.
- INV-086 — On Android, offer the demo first and say that most phones show no USB board to the browser. Keep the button to connect, because some devices do.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The browser has no Web Serial | The start page opens | Say which browsers can connect a board. Keep the demo available. |
| The browser runs on Android and has Web Serial | The start page opens | Put **Start the demo** first. Say: "Most Android phones do not show USB boards to the browser. To connect a board, open this page in Chrome or Edge on a computer." |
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

- [ ] Which Android devices list a Nyquist in Chrome? Web Serial is in Chrome for Android since version 148. Its developers wrote that [only devices configured to expose wired serial ports](https://groups.google.com/a/chromium.org/g/blink-dev/c/HBJ-uYFvkpM) return a list with ports, from Android 17. No phone has been tested.
- [ ] Does a managed Chromebook report a policy block in a way that the page can recognize? Check on a real one.
