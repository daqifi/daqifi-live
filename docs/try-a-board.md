# Try a real board

**The code of this repository has not run with a real board yet.** This is the first try. It takes about 15 minutes.

You need a Nyquist 1 with firmware 3.10.0, a USB cable, a Mac or a Linux computer with Node.js 24, and Chrome.
Use a board that nobody else is using. Close the DAQiFi app and other programs that can hold the port.

The page never writes to the SD card and never deletes from it. It turns SD logging off, because each USB stream would otherwise go to the card, over the last recording. SD logging stays off afterwards.

## 1. Run the script

Open a terminal in the folder of this repository. Find the port, then run the script with it. On Linux the port is like `/dev/ttyACM0`.

```sh
npm ci
ls /dev/cu.usbmodem*
npm run try-board -- /dev/cu.usbmodem1101
```

The script first asks the board if it is busy. If a stream runs or SD logging is on, it stops there and changes nothing. If SD logging is on and may stay off afterwards, add `--allow-sd-off`.
Then it connects with the code of the page, makes four recordings of ten seconds, and puts the settings back.

- Each check starts with `PASS` or `FAIL`. The last line must say `13 of 13 checks passed.`
- A line with `STOP` means that the test did not run to its end. The line says what to do.
- The script prints the average volts of `AI0` to `AI3`. Connect a known voltage to one of them to check the scale.
- The results go to `bench/results/`. That folder is not committed. The files hold no serial number.
- If you end the script early, restart the board. It can still stream, with other settings.

If a check fails, copy the text from the terminal, keep the files and stop here. The next part would fail in the same way.

## 2. Try the page

Run `npm start` and open `http://localhost:4173` in Chrome.

| Step | What must happen |
| --- | --- |
| 1. Select **Connect a board**, then close the prompt. | Nothing changes, and no error shows. |
| 2. Select **Connect a board** and choose the Nyquist. | The top line shows `Nyquist 1`, the firmware version and six characters of the serial number. |
| 3. Choose only `AI0` and `DIO0`, and 1,000 Hz. The board can have other inputs on, so clear them. Select **Start**. | Two strips move within one second. |
| 4. Touch the `AI0` input with a wire that is connected to 3.3 V. | The strip goes to about 3.3 V. |
| 5. Connect `DIO0` to 3.3 V and then to ground. | The line goes to `High` and then to `Low`. Write down what it shows with nothing connected. |
| 6. Select **Stop**. | `Lost` shows `None`. |
| 7. Select **Start** again. | The page asks first. Select **Replace the recording**. |
| 8. Pull the USB cable while the recording runs. | The recording ends and stays on the screen. The page says that the board was unplugged. |
| 9. Select **Save CSV** and open the file. | The first column of the last row is the length in seconds. `65.512000` in the file is `1:05` on the page. |
| 10. Plug the cable in, and wait some seconds. Select **Connect again** and choose the board. | The board connects. The old recording stays until the next start. |
| 11. Choose `AI0` and 1,000 Hz again. Start a recording, close the lid for one minute and open it. | The page shows a lost connection or a gap. It never joins the two parts. |
| 12. If the page shows **Connect again**, connect the board again. Select **Disconnect**, then **Disconnect and discard**. Connect with the DAQiFi app. | The app connects as before. |

Do not try a recording to the SD card as a part of this. It needs a card whose content nobody needs.

## 3. Record the result

Add the date, the firmware version, the computer and the results to the [evidence](evidence.md). Leave out the serial number.
Copy the samples file to `tests/fixtures/` in a pull request, so that later tests read the bytes of a real board.
