# What we know, and from where

## The demo in this repository, with the simulated board only

These runs are from 2026-12-24, in Chrome on an Apple silicon Mac. Each recording had 16 analog inputs at 4,921 Hz. Repeat them with `npm run measure`.

| Digital lines | Time shown | Processor slowed down | Frames per second | Main thread | Lost |
| --- | --- | --- | --- | --- | --- |
| 0 | 10 s | no | 60 | 8% | 0 |
| 16 | 10 s | no | 60 | 8% | 0 |
| 16 | 10 s | 4 times | 60 | 35% | 0 |
| 16 | 1 s | 4 times | 60 | 42% | 0 |
| 16 | 10 s | 6 times | 60 | 59% | 0 |

- One recording of 16 inputs and 16 lines ran until memory was full, on 2026-12-24. It stopped by itself after 19 minutes and 6 seconds, with 5,640,192 samples and no loss. The samples took 256 MB. The whole page took 55 MB at the start, 483 MB after 15 minutes and 560 MB after the end.
- A second run took that memory apart. The page kept 256 MB of samples and nothing else that grows without an end. The rest was 295 MB at its peak, after 18 minutes: about 50 MB is the page before a recording, about 90 MB stays with the browser, and about 150 MB was used once and waited to be cleaned up. Chrome gave back about 80 MB by itself after the end. A forced clean-up left 397 MB. The simulated board runs in the same process and is a part of these numbers, so a real board should need less.
- The page takes no more samples at 256 MB, so its memory does not grow with a longer recording. After **Disconnect and discard**, the samples leave the memory.
- That recording was saved as a file of 880 MB in 10 seconds, with 5,640,192 rows. The page stopped for up to 0.07 seconds during the save. Repeat the run with `npm run measure -- soak 30`.
- Other programs used a part of the computer during these runs. The load was between 9 and 12, on 12 processor cores.
- The browser tests pass in Chrome, Firefox and WebKit, the engine of Safari.
- A person can do a whole visit with the keyboard. A test does that, from the connection to the saved file and the release.
- Text has a contrast of at least 4.5 to 1 and marks have at least 3 to 1, in the light and the dark colours. A test calculates it from the style.
- The page works at 320 pixels, as with a zoom of 400 % on a laptop, and in the high-contrast colours of the system.
- No person has used the page with a screen reader yet. The tests check names, roles and what speaks by itself.
- A slowed-down processor is a hint about a small laptop, and not a measurement of one.

## The page on a phone, with the simulated board only

On 2026-12-27, the demo ran on a Galaxy A16 with Android 16 and Chrome 159.0.8154.112.

- All five signals, the losses and the controls were in view without scrolling the page. That was so upright, with 384 x 636 pixels for the page, and on its side, with 748 x 241.
- A tap set the reading line, and a second one removed it. The way back to live and the message after a save covered no signal and no control.
- With 16 analog inputs and 1 digital line at 1,000 Hz, the page drew 90 frames per second. The slowest frame took 22 ms.
- The file of a recording had 117,848 rows with an even step of 1 ms.
- With nothing plugged in, **Connect a board** opened the empty list of Chrome: "No compatible devices found".
- Not tried: a board on a phone, an iPhone, and larger letters. The page got a few small corrections of its layout after this test.

## The code of the page with a real board, without a browser

These runs are from 2026-12-24, with one Nyquist 1 with firmware 3.10.0 on a Mac. `npm run try-board` uses the session, the decoder and the recording of the page from Node.js. **Chrome and Web Serial were not a part of it.** No wire was connected. Each recording took ten seconds.

| Inputs | Requested | Measured | Samples | Missing | Discarded at the stop |
| --- | --- | --- | --- | --- | --- |
| 4 analog, 1 digital | 1,000 Hz | 1,000.0 Hz | 10,007 | 0 | 1 |
| 16 analog | 4,921 Hz | 4,920.3 Hz | 49,319 | 0 | 0 |
| 16 analog, 16 digital | 4,921 Hz | 4,920.3 Hz | 49,280 | 0 | 0 |
| 16 digital | 16,000 Hz | 15,981.7 Hz | 159,868 | 0 | 148 |

- All 13 checks passed. The board was asked for its settings before and after, and they were the same.
- The board answers the question about its stream between the samples, also at the highest rate. The page asks it before each stop.
- A first run passed 11 of 13 checks. The board had discarded 1 sample in one recording and 25 in another at the stop. The page counted them right, and the script took them for a loss. At a stop, the board throws away what still waits in its queue. The most was 148 samples, or 9 ms.
- After these runs, the page got a last question right before each start, and it now reads back each change of the monitoring. The script ran again with that code on the same day, right after a restart of the board. All 13 checks passed, and the board answered the question before each start. No sample was missing in 10,008, 49,280, 49,275 and 159,870 samples.
- Not a part of these runs: a wire on an input, a pulled cable, and a computer that sleeps. The next section has the first two.

## The page with a real board, in a browser

The owner of the board did part 2 of [Try a real board](try-a-board.md) on 2026-12-24, with one Nyquist 1 with firmware 3.10.0 on a Mac. The browser was Dia 1.63, which is built on Chromium. Google Chrome itself was not used that day. It [has passed since](#the-page-with-a-real-board-in-google-chrome-on-a-mac). The rate was 1,000 Hz, with `AI0` and `DIO0`.

| Step | Result |
| --- | --- |
| Connect a board | The port picker of the browser opened the board. The page showed its type and firmware. |
| +5 V on `AI0` | 4.98 V while the wire was in, and 0.01 V before and after |
| +5 V and then ground on `DIO0` | High for 3.8 seconds, and then low |
| Stop | 19,131 samples, 0 missing, 1 discarded at the stop |
| Save CSV | 19,131 rows with 1 ms between all of them, and no empty cell. The last time is `19.130000`. |
| Pull the cable while it records | The recording ended and stayed on the page, with 10,674 samples and 0 missing. The page said that the board was unplugged. |
| Connect again | The board was connected, with the same inputs. The old recording was still there, and the page asked before it replaced it. |
| Disconnect during a recording | The page asked first. Then it showed the start page. Nine settings, read by a separate program, were the same as before the try. |
| The DAQiFi app after that | It connected over USB in 1.8 seconds and recorded `AI0` at 100 Hz: 522 samples, all saved. |

- The app was the code of version 4.0.2 with some later changes. A test program ran it without a window and used the commands behind its buttons. It did not write to the SD card.
- The +5 V came from the board itself. Nobody measured it with another instrument, so this says nothing about the accuracy.
- Not tried: the step with the lid of a laptop.

## The page with a real board, on Windows

On 2026-12-26, part 2 of [Try a real board](try-a-board.md) ran in Edge 159.0.4402.78 on Windows 11 Pro ARM64, version 10.0.26300. Windows ran in a virtual machine on a Mac. The board was one Nyquist 1 with firmware 3.10.0. The page was commit c2c1ed2, opened as a file from the disk.

| Step | Result |
| --- | --- |
| Connect a board | The port picker showed `Nyquist (COM5)`. The page connected. |
| Record at 1,000 Hz, then stop | 27 seconds, with 27,162 samples, 0 missing and 1 discarded at the stop |
| Save CSV | 27,162 rows. The last time is `27.161`, as on the page. |
| Take the board away while it records | The recording ended and stayed on the page, with 12,056 samples. The page said that the board was unplugged or restarted, and `0 missing · no count from the board`. |
| Connect again, and disconnect | Both worked as described. |

- **Nobody pulled the cable.** The virtual machine let go of the board, so the board kept its power.
- Not tried: a wire on an input, the DAQiFi app after the release, the lid of a laptop, Chrome on Windows, and a computer that runs Windows without a virtual machine.

## The page with a real board, in Google Chrome on a Mac

On 2026-12-26, part 2 of [Try a real board](try-a-board.md) ran in Google Chrome 159.0.8154.113 on macOS 26.5, with one Nyquist 1 with firmware 3.10.0. The page was commit c2c1ed2, opened as a file from the disk. The rate was 1,000 Hz.

| Step | Result |
| --- | --- |
| Connect a board | A person chose the board in the list of Chrome. The page connected. |
| Record, stop and save | 19,860 samples, 0 missing and 1 discarded at the stop. The CSV has 19,860 rows. |
| Disconnect | It worked as described. |
| Pull the cable after 1:58:56 of another recording | The recording ended and stayed on the page, with 7,136,041 samples. The page said that the board was unplugged or restarted, and `0 missing · no count from the board`. |
| Connect again | A person had to choose the board in the list again in this run. The old recording was still there, with the same inputs. It was saved as a CSV file of 156 MB. |
| A wire from `DIO0` to `AI0`, in a recording of its own | `AI0` showed 4.999 V with `DIO0` at `High`. The CSV has 25,393 samples, 0 missing and 1.0 ms between all of them. |

- **The step with the wire was not the one in the document.** Nothing touched the +5 V pin. A script made `DIO0` an output over WiFi, and switched it low and high five times while the page recorded over USB. This was a test on purpose. Otherwise, [no other program may use the board](#another-program-between-the-check-and-the-start).
- All 10 edges are in both columns of the CSV: 9 in the same sample, and 1 with one sample between the columns.
- The recording with the wire used the permission for the port that the person had given before.
- The board ran on its battery after the cable came out, and it went on streaming.
- Not tried: the DAQiFi app after the release, and the lid of a laptop.
- The voltage came from the board, so this says nothing about the accuracy.

## The page with a real board, on Linux

On 2026-12-26, the page ran in Chromium 159 on Ubuntu 24.04 ARM64, in a virtual machine. The board was one Nyquist 1 with firmware 3.10.0. The page was commit c2c1ed2.

**At first, Chromium did not find the board.** Ubuntu installs Chromium as a snap, and a snap has no access to USB. The list of the browser said "No compatible devices found." with the board plugged in. The page gave no hint after that. It worked after `sudo snap connect chromium:raw-usb` and a restart of Chromium.

| Step | Result |
| --- | --- |
| Record `AI0`, `AI3` and `DIO0` at 100 Hz | 17 seconds, with 1,701 samples and none lost. The CSV has the same number of rows. |
| Record at the highest rate, 11,282 Hz requested | 2:10, with 1,469,469 samples and none lost. Measured: 11,278.2 Hz. |
| Leave a recording that is not saved | The page asked first. |
| Disconnect | It worked as described. |
| Take the board away while it records | The 1,199 samples stayed on the page. The virtual machine let go of the board, and nobody pulled the cable. |

- One time, the page said that a setting of the browser blocks USB devices, although there was no such setting. The page says that when the prompt ends within 200 ms. It happened right after the snap got its access while Chromium was running, and it did not happen again.
- At the highest rate, `AI0` and `AI3` read 0.012 to 0.016 V lower than at 100 Hz. The cause is not known yet.
- On 2026-12-27, the help line for Linux (INV-083) worked in the snap of Chromium 159.0.8154.112, with commit 9935402. The list was empty, and the hint named the command after the list was closed. After the command and a full restart of Chromium, the same board connected. A stream of `AI0` at 100 Hz had 382 samples, and none was lost.
- Not tried: Google Chrome from its own package, and a Linux computer without a virtual machine.

## Connecting a board, with the simulated board only

These checks are from 2026-12-23. The tests put a simulated board behind a stand-in for Web Serial. The simulator follows the source of firmware 3.10.0.

- The page asks four questions on one line: `SYSTem:StreamData?;:SYSTem:STReam:INTerface?;:SYSTem:STORage:SD:ENAble?;:SYSTem:ECHO?`. The answers come back on one line, such as `1;0;0;1`. The page can find that line between the samples of a stream. The firmware source supports this, and a real board has answered it since. The slices [Connect a board](../model/slices/connect-board.md) and [Show available inputs](../model/slices/show-available-inputs.md) still say that their queries were not tried on a board. That was true when they were approved.
- The page leaves a stream to the SD card or to WiFi alone until the person allows the stop. It stops a stream that goes to USB only.
- After a release, the simulated board had its earlier inputs, digital port, monitoring, stream format, power state and echo. Its stream target was USB.
- The page cannot put back the rate of the last stream. The board only takes a rate together with a start.
- A blocked browser setting looks almost like a prompt that the person closed. In Chrome on a Mac, with the setting for serial ports on "block", the prompt failed with the same error after 8 ms. The page takes a failure within 200 ms for a blocked setting. This was not tried with a policy or on a Chromebook.
- The source of Chromium decides which setting helps an administrator, read on 2026-12-24. The prompt checks `SerialAskForUrls`, `SerialBlockedForUrls` and `DefaultSerialGuardSetting`. `SerialAllowUsbDevicesForUrls` counts only for a page that opens a device without a prompt. This page named that setting before, and it would not have helped.
- When the page does not read for some minutes, the board keeps old samples in its buffers and drops new ones. After that, the page took the length of the pause from the wrong sample. A pause of 120 seconds made the recording 102 seconds too short. Now a test has pauses from 10 seconds to 2 hours, and each length is right.

## Replies of a real board in the tests

- `tests/fixtures/replies-3.10.0.json` has nine replies that one Nyquist 1 with firmware 3.10.0 sent over USB on 2026-12-23. The simulated board sends the same bytes.
- `tests/fixtures/capabilities-3.7.2.json` is the capability report of a Nyquist 1 with firmware 3.7.2. It comes from the tests of Daqifi.Core. The serial number is replaced by zeros.
- The samples in the tests are made by this repository. The script in [Try a real board](try-a-board.md) has kept the bytes of real streams on the computer that ran it. They are not a part of the tests yet.

## The simulated board against the firmware source

On 2026-12-24, every command that the page sends was compared with the source of firmware 3.10.0. The simulated board now does these things too:

- With an input that shares an ADC, the board sends nothing at the first tick. The first sample comes after two periods. At 1 Hz that is two seconds.
- A board in standby accepts the command to switch on at once. It needs about 1.2 seconds, and up to 5 seconds more if the charger is not ready.
- The board refuses to turn SD logging off while it still closes a file. The firmware source mentions waits of more than 100 seconds. The page tries for 10 seconds.
- Firmware before 3.8.0 reads its counter for each sample, so its time stamps are not exact. How far they are off was not measured. The tests use up to 10 microseconds, and the page accepts about 25.

A board whose last stream went over WiFi can answer that its target is WiFi although nobody chose that, and gives no sign that tells the two cases apart. The page leaves the target on USB, which means "the connection that the start comes from". A program on WiFi can then still start a stream over WiFi.

## Another program between the check and the start

Right before each start, the page asks in one line if the board streams, and for its target, SD logging, format, monitoring and inputs. It starts nothing if an answer is missing or not the expected one. Before that, it asks again for each chosen digital line.

**A gap of some milliseconds stays.** Firmware 3.10.0 runs the commands from USB and from WiFi in two tasks, and it has no command that checks and starts in one step. A program that sends a command over WiFi exactly between the last answer and the start can still do this:

- Turn SD logging on. The stream then writes over the last recording on the card.
- Choose other inputs. Their values then get the names of the inputs on the page.
- Take a digital line for a counter, or make it an output. The recording then has `0` for it.

The page cannot see this. So no other program may use the board while the page does.

## Visits with random faults, with the simulated board only

On 2026-12-24, a program made visits to simulated boards with random settings, firmware and delays. Up to 30% of the commands were lost, bytes were lost, boards got stuck, and boards were unplugged. In each visit, every step must end, the port must be released, each setting must be back or named, and "nothing lost" must be true.

- It found one error of the page. Bytes that are lost before the first sample or after the last one leave no gap, and the page said that nothing was lost. The board counts the samples that it took and the ones that it discarded at the stop, so the page now compares them. In the firmware source, the difference is the number of samples that a computer must have.
- After that, 1,000 of 1,000 visits were right. In 409 of them the board did not connect, mostly because its replies were lost.
- Firmware before 3.10.0 does not count the discarded samples. The page cannot compare then, and says that the end is not checked.
- Repeat it with `npm run faults`.

## The saved file

On 2026-12-24, a test made samples, sent them as bytes through the decoder, and worked back from each cell of the file to what was sent. `npm test` does that for 36 seconds at the highest rate. `npm run prove-csv` does it for 18 minutes.

- 5,281,739 rows with 16 inputs and 16 lines had no wrong cell. The file had 824 MB.
- 32,225 samples were missing. Each one has no row, and the times after it are right.
- 1,548 samples lacked a value. Those cells are empty.
- Two days at one sample per second were right too. There a gap is longer than the counter of the board can count.
- Volts have four decimals. All 4,096 readings of an input stay different, and each one leads back to its reading.

The samples were made by the test. This says nothing about the accuracy of a board.

On 2027-01-01, the code that saves ran in Chrome on Linux with samples made by a script.

| Recording | Result |
| --- | --- |
| 1 input at 1,000 Hz until 256 MB were full | 25,989,120 samples in 7 hours and 13 minutes. The file had 535 MB and took 11 seconds. |
| 16 inputs and 16 lines at 4,921 Hz until 256 MB were full | 5,640,192 samples. The file had 880 MB and took 14 seconds. The page never stood still for more than 67 ms. |
| The browser allows less space than the file needs | The page says that the disk is full, and keeps the recording. |

Firefox and Safari have no dialog for the file, so the page starts a download there. Chrome without the dialog stood in for them:

- A file of 439 MB arrived. In this Chrome, which kept the whole file in memory, one of 660 MB did not. The page now says so and keeps the recording. Before, it said that the download started.
- In a tab behind another one, a file of 262,144 samples took 57 seconds. It takes 1 second now.

## The proof of concept

A proof of concept ran on 2026-12-23. It is evidence for the [slice specifications](../model/slices/). The demo reuses parts of its code.
Check these numbers again with the code of this repository before you publish any of them.

### With a real board

One Nyquist 1 with firmware 3.10.0, Chrome on an Apple silicon Mac.

| Inputs | Rate | Data | Time | Samples | Lost |
| --- | --- | --- | --- | --- | --- |
| 16 | 1,000 Hz | open inputs | 1 min | 61,071 | 0 |
| 16 | 4,921 Hz | open inputs | 10 min | 2,958,296 | 0 |
| 16 | 4,921 Hz | counter pattern | 10 min | 2,958,390 | 0 |
| 8 | 6,760 Hz | open inputs | 15 s | 109,525 | 0 |
| 1 | 12,941 Hz | open input | 5 min | 3,893,416 | 0 |

- Every value of the counter pattern was compared with the expected value. None was wrong.
- A page that was blocked for eight seconds at 200 KB/s lost nothing.
- Four restarts and three reconnections worked.
- The 10-minute counter run drew 78 frames per second on average. Other runs drew 120. The reason is unknown.

### With the simulated board only

- The page drew 60 frames per second with 16 inputs while Chrome slowed the processor down four and six times. This is a hint about a small laptop and not a measurement of one.
- A page that was blocked for five seconds at 16 inputs and 4,921 Hz lost nothing. After six seconds, 919 samples were lost, and the page and the board counted the same number.
- A page behind another tab for 40 seconds lost nothing.
- In 30 minutes at 16 inputs and 4,921 Hz, no sample was lost on the way. After 21 minutes, the page discarded its oldest samples at the limit of 256 MB.
- A recording of 1.8 million samples became a CSV file of 224 MB in 2.3 seconds.
- The demo also ran in test builds of Firefox 137 and WebKit 18.4.

### Known faults

- It sent a stop command as soon as it connected. That ends an SD card recording without a question. See [Connect a board](../model/slices/connect-board.md).
- It left the command echo off and the inputs on. See [Release the board](../model/slices/release-board.md).
- It discarded the oldest samples when memory was full. The code of this repository stops instead. See [Stop a full recording](../model/slices/stop-full-recording.md).

## Not tested

- A Chromebook. The owner has none, and expects the page to work there if it works in Chrome on other systems. That is an assumption and not a result.
- A Linux or Windows computer without a virtual machine.
- A browser that a school or a company manages.
- A wire on a digital line other than `DIO0`.
- The accuracy of the voltages.
- Firmware versions other than 3.10.0, and more than one board.
- A computer that sleeps during a recording.
- A check by hand in the window of the desktop app after a release. A test program did that check without a window.
- A real board that records to its SD card, or streams over WiFi, while the page connects. The board has answered the queries for this, but only while it was idle or streamed over USB.
- A real SD card recording that the page stops. The text on the page says that the part up to the stop stays on the card. The firmware source closes the file at a stop.
