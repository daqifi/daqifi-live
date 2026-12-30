# DAQiFi Live

A web page that shows and records live signals from a [DAQiFi](https://daqifi.com/) Nyquist 1 over USB. There is nothing to install.
A person without a board can try the same page with simulated signals.

**The demo works, and the page has recorded from one real board, on a Mac, and on Windows and Linux in virtual machines.** Nobody has tried a board on a Chromebook. It is online at [live.daqifi.com](https://live.daqifi.com/).

## Try the demo

You need Node.js 24 or newer.

```sh
npm ci
npm start
```

Open `http://localhost:4173/` and select **Start the demo**. The simulated board has 16 analog inputs and 16 digital lines.
A recording stops when it has filled 256 MB. To see that in a few seconds, open `http://localhost:4173/?memoryMB=0.1`.

## Take a lesson

The start page has three lessons, about the sample rate, a voltage divider and noise. Each one works with the simulated board. [Lessons for a class](docs/lessons.md) has the address of each lesson and the parts for a real board.

## Connect a board

Use Chrome or Edge on a computer. Plug a Nyquist 1 into USB, open the same address and select **Connect a board**.
If Chromium on Ubuntu finds no board, [give it access to USB](docs/try-a-board.md#chromium-on-ubuntu) first.
The page looks at the board first. If the board records to its SD card or streams over WiFi, the page asks before it stops that. **Disconnect** puts the inputs and the other settings of the board back. SD logging stays off, the stream target stays on USB, and the board keeps the last rate.

The page has recorded from [one real board](docs/evidence.md#the-page-with-a-real-board-in-a-browser), in a browser that is built on Chromium. [Try a real board](docs/try-a-board.md) has the steps.

## Build the page

`npm start` also writes `dist/index.html`. That one file is the whole page, and it opens without a server.

## Read the plan

- [Intent](docs/intent.md): who needs this, what is in scope and how we will check the result.
- [Event model](model/model.em): the behavior from start to end, in small slices.
- [Slice specifications](model/slices/): the rules and failure cases of each slice.
- [Hosting](docs/hosting.md): how `live.daqifi.com` works, and how to release. [For administrators](docs/administrators.md) explains the browser setting.
- [Evidence](docs/evidence.md): what the demo and a proof of concept showed, and what nobody has tested.

![A visitor tries the demo. An experimenter connects a board, chooses analog inputs and digital lines, records, saves the recording and releases the board. A recording survives a lost connection. A full recording stops by itself.](model/model.svg)

See the [contributor instructions](AGENTS.md) for the process and the checks.

[MIT license](LICENSE)
