# Try a real board

**Both parts have passed with [one real board](evidence.md#the-page-with-a-real-board-in-a-browser).** Part 2 ran in Dia, a browser that is built on Chromium. On 2026-12-26, the page also ran in [Google Chrome on a Mac](evidence.md#the-page-with-a-real-board-in-google-chrome-on-a-mac) and in [Edge on Windows](evidence.md#the-page-with-a-real-board-on-windows), without some of the steps. Nobody has tried the step with the lid of a laptop. The try takes about 15 minutes and has two parts. Stop at the first thing that looks different, and [send what you saw](#if-something-is-different).

**Your board and its SD card are safe if no other program uses the board.** Nothing here writes to the card or deletes from it, and nothing changes the memory that the board keeps without power. The end of this page has [each change and how to undo it](#what-changes-on-the-board).

You need:

- a Nyquist 1 with firmware 3.10.0 that nobody else is using, and a USB cable
- a Mac or a Linux computer with Node.js 24 and Chrome
- a wire, to connect an input to +5 V and to ground

**Nothing else may use the board, over USB or over WiFi, until step 10 of part 2.** Close the DAQiFi app and every other program, on other computers and phones too. The page looks at the board right before each start, but a command that arrives in the few milliseconds after that look can still turn SD logging on. The stream then [writes over the last recording on the card](evidence.md#another-program-between-the-check-and-the-start).

**Restart the board** means this, here and in each message: pull the USB cable. If a light is still on, the board has a battery. Hold its button for two seconds, until the light goes out. Plug the cable in and wait ten seconds.

## Part 1: the script

Open a terminal in the folder of this repository.

| Do | See |
| --- | --- |
| `npm ci` | It ends without an error. |
| `npm run try-board` | It lists the ports, each with the command for it. A phone can be in the list too. If there are two, unplug the board and run it again. The port that is gone is the right one. |
| Copy the command for your board and run it. | It writes a line every few seconds. After about one minute, the last line says `13 of 13 checks passed.` |

No wire is connected yet, so the voltages in the output can be anything from 0 to 5 V.

Do not unplug the board while the script runs. If you end it early, restart the board.

If the script says that SD logging is on, it has changed nothing. Add `--allow-sd-off` to the end of the command if logging may stay off.

## Part 2: the page

Run `npm start` and open `http://localhost:4173` in Chrome.

**The pins for steps 3 and 4.** Look at the board from above, with the power button at the top right. There is no 3.3 V pin.

| Count | Left side, from the top | Right side, from the bottom |
| --- | --- | --- |
| 1 | +5 V | +5 V |
| 2 | Ground | Ground |
| 3 | `AI0`, also written `AIN 0` | `DIO0` |

**Never connect +5 V to ground.** They are next to each other.

| | Do | See |
| --- | --- | --- |
| 1 | Select **Connect a board** and choose the Nyquist. | `Nyquist 1` and `Firmware 3.10.0` at the top |
| 2 | Choose only `AI0` and `DIO0`. Choose 1,000 Hz. Select **Start**. | Two strips that move |
| 3 | Connect `AI0` to +5 V on the left side. Then take the wire out. | About 5 V while the wire is in |
| 4 | Connect `DIO0` to +5 V on the right side. Take the wire out of +5 V, and then put it in ground. | `High`, and then `Low` |
| 5 | Select **Stop**. | `Lost` says `None`, or `0 missing` and a few `discarded at the stop`. The board throws away what still waits in its queue when it stops. |
| 6 | Select **Save CSV**, choose a folder and open the file. | The last time in the file is the `Length` on the page, in seconds. `65.512000` is `1:05`. |
| 7 | Select **Start**, wait ten seconds, and pull the USB cable. | The recording ends and stays on the screen. The page says that the board was unplugged. `Lost` says `0 missing · no count from the board`, because the board cannot tell any more. |
| 8 | Plug the cable in and wait ten seconds. Select **Connect again** and choose the board. | `Nyquist 1` at the top again, the old recording, and the same inputs |
| 9 | Select **Disconnect**, and then **Disconnect and discard**. | The start page, and that the board is disconnected |
| 10 | Connect with the DAQiFi app. | It works as before. |

On a laptop, try one more thing. Connect, start a recording at 1,000 Hz, close the lid for one minute and open it. One of these must happen:

- the strip goes on after a gap, and `Lost` has about 60 seconds
- the page says that the board was unplugged
- the page says `No samples since` and a time

The page must never show a line without a cut.

## Windows and Chromebook

The script of part 1 runs only on a Mac or on Linux. Part 2 needs only the page, and the page is one file.

1. On a computer with Node.js 24, run `npm ci` and `npm run build`.
2. Copy `dist/index.html` to the Windows computer or the Chromebook.
3. Open the file in Chrome or Edge.
4. Do the steps of [part 2](#part-2-the-page), but do not run `npm start`. If the computer is a laptop, try the lid too.
5. Write down the computer, the version of its system, the browser and its version, and the firmware of the board.

This does not test a computer that a school or a company manages. Its browser setting names `https://live.daqifi.com`, so that test has to wait until the page is there.

## Chromium on Ubuntu

Ubuntu installs Chromium as a snap, which has no access to USB at first. The list of the browser then says "No compatible devices found.", also when the board is plugged in.

1. Open a terminal and run `snap connections chromium`. If the line with `raw-usb` has a slot, Chromium has the access already.
2. If not, run `sudo snap connect chromium:raw-usb`.
3. Close all windows of Chromium and start it again.
4. Select **Connect a board**.

The access is for all USB devices, and not only for the board. If you gave it for this test only, run `sudo snap disconnect chromium:raw-usb` afterwards.

## If the board falls silent

The page says `No samples since` and a time, after a few seconds. The samples up to then are safe. Select **Stop**, wait until **Save CSV** is black, and save. Then disconnect and restart the board. The page can name settings that the board did not confirm. The restart brings them back.

The script gives up after about 20 seconds. Then it says `STOP` and what to do.

## If something is different

Do not go on. Send these:

- the part and the step, and what you saw
- all text of the script, from the terminal
- the two files of this run in `bench/results/`, if they are there
- a picture of the page. Cut off the top line, because it shows the end of the serial number.

If all went well, send the text and the files of the script too. They become [evidence](evidence.md) and a test for later changes. The files hold no serial number.

## What changes on the board

| Change | When | How it comes back |
| --- | --- | --- |
| Which inputs are on, the digital port, the stream format, the echo of commands, and the board's own voltage and temperature checks | Part 1, and steps 1 to 8 | The script does it at its end, and the page at **Disconnect**. Both read the settings back. |
| A board in standby is switched on. | Part 1, step 1 and step 8 | In the same way |
| SD logging goes off, if it was on. The script asks first. The page does it at step 1 and says so at step 9. | Part 1, step 1 | It stays off. Otherwise the next stream over USB would write over the last recording on the card. The DAQiFi app turns it on when you record to the card. It is also off each time the board gets power. |
| The stream target goes to USB, if it was WiFi or the SD card. | Part 1, and part 2 step 1 | It stays on USB. That means "the connection that the start comes from", so a program on WiFi still gets its samples. The DAQiFi app sets the SD card again when you record to it. |
| The rate of the last stream | Each start | It stays. Each program gives its own rate when it starts a stream. |
| The list of old errors in the board is emptied. | Part 1, step 1 and step 8 | It stays empty. Nothing depends on it. |

**If anything goes wrong, restart the board.** The firmware keeps none of these settings without power, so it then has the ones that it always starts with.

Not changed: the files on the SD card, the WiFi settings, the calibration, the name of the board and the firmware.

The part about the battery, the button and the start settings comes from the source of firmware 3.10.0. Nobody has tried it for this page.
