---
schemaVersion: 1
pattern: translation
swimlane: USB connection → Board
status: implemented
implementedIn: https://github.com/daqifi/daqifi-live/pull/24
shippedVersion: 1
shippedOn: 2026-12-25
ratifiedBy: Tyler Kron
ratifiedOn: 2026-12-23
ratifiedHash: sha256:f2cfe7605ecd8683df844bf661b1beb611926f8df6dba0bff0d74eb73d579cf7
ratifiedSections: (preamble)=354abb670ff659e4; Invariants=2eeb9ff26c7c2936; Open Questions=81f85341a255bb13; Scenarios=826d026a94356f2b
reviewedBy: Tyler Kron
reviewedOn: 2026-12-23
version: 1
---

# Close a lost connection

A cable comes loose, the board restarts or the computer sleeps. The recording up to that moment must survive.

## Invariants

- INV-045 — Keep every sample that arrived before the connection was lost, and let the person save them.
- INV-057 — Keep the missing, damaged and incomplete counts. Say that the count of the board is not known.
- INV-046 — Report the loss of a connection once, with its cause if it is known.
- INV-047 — Never connect again or start a recording without the person.

## Scenarios

| Given | When | Then |
| --- | --- | --- |
| A recording runs | The person pulls the cable | End the recording, keep it and say that the board was unplugged. |
| The cable comes loose in the middle of a sample | The page ends the recording | Count one damaged part. Keep every complete sample. |
| No recording runs | The board restarts | Say that the board is gone. Offer to connect again. |
| The connection was lost | The person plugs the board in again | Wait for the person to connect. Keep the old recording until then. |
| The computer slept during a recording | It wakes up | Report the gap or the lost connection. Never join the two parts without a gap. |

## Open Questions

- [ ] What does the browser report after the computer sleeps? This was not tested.
