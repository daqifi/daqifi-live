![DAQiFi Live: live signals in your browser, with nothing to install](.github/images/readme-banner.webp)

# DAQiFi Live

[![Checks](https://img.shields.io/github/actions/workflow/status/daqifi/daqifi-live/ci.yml?style=flat-square&label=checks&branch=main)](https://github.com/daqifi/daqifi-live/actions)
[![status: beta](https://img.shields.io/badge/status-beta-0083B7?style=flat-square)](https://live.daqifi.com/)
[![License: MIT](https://img.shields.io/badge/license-MIT-0083B7?style=flat-square)](LICENSE)

**[Open DAQiFi Live](https://live.daqifi.com/)** · **[Lessons](docs/lessons.md)** · **[For administrators](docs/administrators.md)** · **[Report a problem](https://github.com/daqifi/daqifi-live/issues)** · **[daqifi.com](https://daqifi.com/)**

A web page that shows and records the signals of a [DAQiFi Nyquist 1](https://daqifi.com/) over USB. There is
nothing to install and no account. Without a Nyquist, the same page runs with a simulated board.

[![Analog and digital signals of the simulated board on the page, with a value for each input](.github/images/live-graph.webp)](https://live.daqifi.com/)

## Try the demo

Open [live.daqifi.com](https://live.daqifi.com/) in any current browser, also on a phone, and select **Start the demo**.
The simulated board has 16 analog inputs and 16 digital lines. You can record it and save the recording as CSV.

## Connect a Nyquist

1. Use Chrome or Edge on a computer. The other browsers can't reach a USB device.
2. Plug the Nyquist 1 into USB, open [live.daqifi.com](https://live.daqifi.com/) and select **Connect a board**.
3. Choose the inputs and the rate, then select **Start**.
4. Select **Stop**, and then **Save CSV**.

If the Nyquist is recording to its SD card or streaming over WiFi, the page asks before it stops that. **Disconnect**
puts back the inputs that were on before. SD logging stays off, and the board keeps the last rate.

On Ubuntu, Chromium may first need [access to USB](docs/try-a-board.md#chromium-on-ubuntu). [Try a real board](docs/try-a-board.md)
goes through every step, with the pins.

## Teach with it

Three lessons of about 10 minutes run in the browser: the sample rate, a voltage divider, and noise. Each works with the
simulated board or a real one. [Lessons for a class](docs/lessons.md) has the address of each lesson and the parts to buy.

## Run it on your computer

You need Node.js 24 or newer.

```sh
npm ci
npm start
```

Open `http://localhost:4173/`. `npm start` also writes `dist/index.html`. That one file is the whole page, and it opens
without a server.

A recording stops when it has filled 256 MB. To see that in a few seconds, open `http://localhost:4173/?memoryMB=0.1`.

## Work on it

Every behavior starts as a slice of an event model, with its rules and failure cases, before anyone writes code.
[AGENTS.md](AGENTS.md) has the process and the checks.

| To | Read |
| --- | --- |
| See who it is for and what is in scope | [Intent](docs/intent.md) |
| Read the rules of a behavior | [Slice specifications](model/slices/) |
| See what was tested, and how | [Evidence](docs/evidence.md) |
| Release a new version | [Hosting](docs/hosting.md) |

<details>
<summary>The event model as a picture</summary>

![A visitor tries the demo. An experimenter connects a board, chooses analog inputs and digital lines, records, saves the recording and releases the board. A recording survives a lost connection. A full recording stops by itself.](model/model.svg)

</details>

## The DAQiFi family

| Project | What it is |
| --- | --- |
| [DAQiFi App](https://github.com/daqifi/daqifi-app) | See, record and analyze live signals on Windows, macOS, Linux, Android and iOS |
| **DAQiFi Live** (this repository) | The same signals in a web page, with nothing to install: [live.daqifi.com](https://live.daqifi.com/) |
| [DAQiFi Monitor](https://github.com/daqifi/daqifi-monitor) | Long recordings on the device, collected for you and readable from anywhere (beta) |
| [DAQiFi Core](https://github.com/daqifi/daqifi-core) | The .NET SDK, and an MCP server for AI assistants |
| [DAQiFi Python](https://github.com/daqifi/daqifi-python-core) | The Python library, with notebooks, Home Assistant and Node-RED |
| [DAQiFi for LabVIEW](https://github.com/daqifi/daqifi-labview) | A module for the Python Node, and VIs |
| [DAQiFi for MATLAB](https://github.com/daqifi/daqifi-matlab) | A MATLAB package to read, record and stream, and to open recordings (beta) |
| [Nyquist Firmware](https://github.com/daqifi/daqifi-nyquist-firmware) | The firmware that runs on every Nyquist |
| [Nyquist Hardware](https://github.com/daqifi/daqifi-nyquist-hardware) | Open schematics |

---

Made by [DAQiFi](https://daqifi.com/) · [Contact](https://daqifi.com/contact-us/) · [MIT license](LICENSE)
