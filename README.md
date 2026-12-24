# DAQiFi Live

A web page that shows and records live signals from a [DAQiFi](https://daqifi.com/) Nyquist 1 over USB. There is nothing to install.
A person without a board can try the same page with simulated signals.

**This project is in the planning stage.** The repository holds a proposal for review and no page yet. The page will live at `live.daqifi.com`.

- [Intent](docs/intent.md): who needs this, what is in scope and how we will check the result.
- [Event model](model/model.em): the behavior from start to end, in small slices.
- [Slice specifications](model/slices/): the rules and failure cases of each slice.
- [Evidence](docs/evidence.md): what a proof of concept showed, and what nobody has tested.

![A visitor tries the demo. An experimenter connects a board, chooses analog inputs and digital lines, records, saves the recording and releases the board. A recording survives a lost connection. A full recording stops by itself.](model/model.svg)

See the [contributor instructions](AGENTS.md) for the process and the checks.

[MIT license](LICENSE)
