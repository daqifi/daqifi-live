# Try a real board

**This code has not run with a real board yet.** You make the first try. It takes about 15 minutes and has two parts. Stop at the first thing that looks different, and [send what you saw](#if-something-is-different).

**Your board and its SD card are safe.** Nothing here writes to the card or deletes from it. The settings of the board change and come back. Only SD logging stays off, because the next stream would write over the last recording on the card.

You need:

- a Nyquist 1 with firmware 3.10.0 that nobody else is using, and a USB cable
- a Mac or a Linux computer with Node.js 24 and Chrome
- a wire, to connect an input to a 3.3 V pin and to ground

Close the DAQiFi app and every other program that uses the board.

## Part 1: the script

Open a terminal in the folder of this repository.

| Do | See |
| --- | --- |
| `npm ci` | It ends without an error. |
| `npm run try-board` | It lists the ports, each with the command for it. If there are two, unplug the board and run it again. The port that is gone is the right one. |
| Copy the command for your board and run it. | After about one minute, the last line says `13 of 13 checks passed.` |

Do not unplug the board while the script runs. If you end it early, restart the board.

If the script says that SD logging is on, it has changed nothing. Add `--allow-sd-off` to the end of the command if logging may stay off.

## Part 2: the page

Run `npm start` and open `http://localhost:4173` in Chrome.

| | Do | See |
| --- | --- | --- |
| 1 | Select **Connect a board** and choose the Nyquist. | `Nyquist 1` and `Firmware 3.10.0` at the top |
| 2 | Choose only `AI0` and `DIO0`. Choose 1,000 Hz. Select **Start**. | Two strips that move |
| 3 | Connect `AI0` to 3.3 V. | About 3.3 V |
| 4 | Connect `DIO0` to 3.3 V, and then to ground. | `High`, and then `Low` |
| 5 | Select **Stop**. | `Lost` says `None` |
| 6 | Select **Save CSV** and open the file. | The last time in the file is the `Length` on the page, in seconds. `65.512000` is `1:05`. |
| 7 | Select **Start**, wait ten seconds, and pull the USB cable. | The recording ends and stays on the screen. The page says that the board was unplugged. |
| 8 | Plug the cable in and wait ten seconds. Select **Connect again** and choose the board. | `Nyquist 1` at the top again, the old recording, and the same inputs |
| 9 | Select **Disconnect**, and then **Disconnect and discard**. | The start page, and that the board is disconnected |
| 10 | Connect with the DAQiFi app. | It works as before. |

On a laptop, try one more thing. Connect, start a recording at 1,000 Hz, close the lid for one minute and open it. The page must show a gap, a lost connection, or `No samples since`. It must never show a line without a cut.

## If something is different

Do not go on. Send these:

- the part and the step, and what you saw
- all text of the script, from the terminal
- the two files of this run in `bench/results/`, if they are there
- a picture of the page. Cut off the top line, because it shows the end of the serial number.

If all went well, send the text and the files of the script too. They become the first [evidence](evidence.md) from a real board and a test for later changes. The files hold no serial number.
