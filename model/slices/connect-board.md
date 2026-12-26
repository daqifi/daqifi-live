---
schemaVersion: 1
pattern: state-change
swimlane: Experimenter → Board
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:6fc67b30a95bb5e0a77e4e63b90dc60d4a336084bbd10b9f94e5b435a9732469
ratifiedSections: (preamble)=822d14726cacd41b; Connection contract=543efbd90808d4d4; Invariants=60e462fb2b5839ec; Scenarios=d1ae148e46e0c8da
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Connect a board

The experimenter plugs a Nyquist 1 into USB and chooses it in the browser. The page prepares the board for a recording.
A board can already be at work for another program, so the page looks before it changes a setting.

## Invariants

- INV-006 — Open only the port that the person chose in the prompt of the browser.
- INV-007 — Accept only a supported model. Name the model in the refusal of any other board.
- INV-008 — Turn SD logging off and read back `0` before the first stream. If the board does not confirm, refuse the connection. Send no other SD card command.
- INV-009 — Ask the board if a stream runs before sending a stop command. Never end an SD card recording or a WiFi stream without permission from the person.
- INV-010 — Record the settings found on the board before changing them.
- INV-052 — Accept only firmware that reports its own highest rate. Point to the firmware update in the refusal of an older version.
- INV-011 — Release the port after a refusal, so that another program can use the board.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| An idle Nyquist 1 is plugged in | The person chooses it | Connect. Report the model, firmware version and calibration. |
| The board records to its SD card | The person chooses it | Refuse with the reason `recording to SD card`. Leave the recording alone. Offer to stop it. |
| The board records to its SD card | The person connects again and allows the stop | Stop the stream. Then connect. |
| The board streams over WiFi | The person chooses it over USB | Refuse with the reason `streaming over WiFi`. Leave the stream alone. Offer to stop it. |
| Another program had turned the digital port on | The person chooses the board | Record that state, and the direction of each line. Change no line. |
| The firmware does not report a highest rate | The person chooses the board | Refuse with the reason `firmware too old`. Change no setting. |
| An earlier page left a stream running to USB only | The person chooses the board | Stop that stream and connect. |
| The board streams to USB and to its SD card | The person chooses it | Refuse with the reason `recording to SD card`. Arriving samples do not prove that the card is idle. |
| Samples arrive, and the board does not say where else the stream goes | Three seconds pass | Send no stop. Refuse with the reason `stream in progress` and offer to stop it. |
| The board does not confirm that SD logging is off | The page checks the reply | Refuse the connection. Start no stream. |
| Another program holds the port | The person chooses the board | Refuse with the reason `port in use`. |
| The board stays silent | Three seconds pass | Refuse with the reason `no answer`. Release the port. |
| The person closes the prompt | No port was chosen | Change nothing and show no error. |

## Connection contract

Open the port with a receive buffer of 1 MiB. The default of Web Serial is 255 bytes. Raise DTR, because the board sends nothing without it.
Filter the prompt by USB vendor `0x04D8` and product `0xF794`.

With SD logging on, the firmware also writes a USB stream to the card, over the last recording. INV-008 protects that recording.
Firmware 3.10.0 answers these queries while a stream runs: `SYSTem:STReam:DATA?`, `SYSTem:STReam:INTerface?` and `SYSTem:STORage:SD:ENAble?`.
Use them for INV-009. This was read in the firmware source. It has not been tried on a board.
During a USB stream, the text of a reply arrives between samples. The page must find it there.

INV-052 needs `streaming.current_max_rate_hz` in the reply to `CONFigure:CAPabilities:JSON?`. The firmware source has it from version 3.5.0. Check the reply and not the version number.
Only 3.10.0 has run with this page. Test the oldest version that we name as supported.

The proof of concept sent the stop command first. It would have ended an SD card recording without a question.
