---
schemaVersion: 1
pattern: translation
swimlane: Board stream → Recording
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-24
ratifiedHash: sha256:aa95b42bc53e48c15754e0468ab0e4e8bd57931aad24e23feec691c426b714ae
ratifiedSections: (preamble)=d2c44d8864196747; Digital readings=af9fbc6a097d54ba; Invariants=0a01ed24b3dbdf20; Loss counts=447e53668d952ce0; Scenarios=be11741a14de1c58; Stream contract=4f6152a39a9309d6
reviewedBy: Tyler Kron
reviewedOn: 2026-12-24
version: 1
---

# Receive samples

The board sends samples until it is told to stop. The page keeps each one, or says that it is missing.

## Invariants

- INV-023 — Count each missing sample from the time stamps of the board. Never fill a gap with a made-up value.
- INV-024 — Keep the time correct when the 32-bit counter of the board wraps. At 42 MHz this occurs each 102 seconds.
- INV-025 — Skip damaged bytes and continue with the next complete sample. Count each damaged part, also at the end of the recording.
- INV-062 — Keep only the digital lines that were chosen, although the board sends all 16.
- INV-064 — If a sample arrives without a value for a chosen input, count it as `incomplete`. Never store a missing digital value as low.
- INV-026 — Keep reading when the page is in the background or draws slowly.
- INV-027 — Keep every sample that was stored until the recording is replaced. At the memory limit, [stop the recording](stop-full-recording.md).

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| The board sends 16 inputs at 4,921 Hz | Ten minutes pass | Keep every sample in order. Report none missing. |
| The board sends its counter test pattern | The page checks each value | Find no wrong value. |
| The page is blocked for five seconds | It reads again | Continue. Count the samples that the board dropped, if there are any. |
| Bytes are lost in the middle of a sample | The next samples arrive | Lose only the samples next to that place. Count one damaged part if the page can see the damage, and count the missing samples from the gap. |
| The last message is cut off | The recording ends | Count one damaged part, although no later time stamp shows a gap. |
| `AI0` and `DIO0` are chosen. The last message is whole and has no digital reading | The recording ends | Keep the volts of `AI0` and mark `DIO0` as missing. Count 0 missing, 0 damaged and 1 incomplete. |
| The receive buffer of the browser overflows | The browser reports the overrun | Open the stream again, continue and count the loss. |
| An analog input is absent from one sample | The page stores that sample | Mark the value as missing, keep the other inputs and count one incomplete sample. |
| The digital reading is absent from one sample | The page stores that sample | Mark each chosen line as missing. Do not show it as low. Count one incomplete sample. |
| `DIO0` is chosen and `DIO1` changes | The page stores the samples | Do not store `DIO1`. |

## Loss counts

- `missing` counts samples from gaps in the time stamps.
- `damaged` counts the parts of the stream that the page skipped.
- `incomplete` counts samples that arrived without a value for a chosen input.

One damaged sample can also leave a gap. Show the counts apart and never add them.

## Digital readings

The field `digital_data` holds two bytes with one bit for each line. `DIO0` is the lowest bit. The field `digital_port_dir` has a `1` for each input, which is the opposite of the query.
The board leaves `digital_data` out when it dropped the reading. Two zero bytes mean that all lines are low.
The board reads the lines just after the time stamp of the sample. The delay has not been measured.
A recording without analog inputs sends the digital reading in a message of its own.

## Stream contract

Each sample is a `DaqifiOutMessage` in protobuf with its length in front. Take the message definition from the firmware and the rules for damaged data from Daqifi.Core.
The stream has no checksum. If bytes are lost, one stored sample next to that place can hold a wrong value, and in rare cases no count shows it. USB checks its own data, so this needs a fault in the cable, the driver or the browser.
Check the decoder against files written by Google.Protobuf. Compare it with the parser of Core when either one changes.
The [evidence](../../docs/evidence.md) lists the rates that a real board has reached.
