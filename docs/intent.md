# See live signals from a board in a web page

A person with a Nyquist 1 must install an app before they see a signal. On a school computer, an administrator often has to do that.
A person without a board cannot try the software with a signal at all.

A web page can remove both steps. The person opens an address, chooses the board and sees its signals. A demo shows the same page with a simulated board.

## Scope

Start with the analog inputs of the Nyquist 1 over USB, in Chrome and Edge on a computer. Offer the demo in every current browser.
Record in the memory of the page and save as CSV. Serve static files over HTTPS. Use no account, no server for data and no tracking of recordings.

Keep the page small. Use the DAQiFi app for WiFi, SD cards, digital channels, analog output, calibration and firmware updates.

## Address

The page will live at `https://live.daqifi.com`. The owner chose this address on 2026-12-23. Nothing is there yet.
Browsers and school policies tie the permission for a board to the address. Do not move the page later, because a move asks everyone again.
Keep other content off this address, because a permission for a board applies to every page on it.

## How we will check the result

- A new visitor sees moving signals within ten seconds of opening the page, without a board.
- A person with a board sees its signals within one minute, with nothing to install.
- The page reports every sample that is missing or damaged. A full memory stops the recording and removes nothing. A reader can tell simulated signals from real ones, also in the saved file.
- A cable that comes loose does not cost the person the recording up to that moment.
- The board works with other programs afterwards, with the settings that it had before.
- Connecting never ends a recording that someone else started, unless the person allows it.

## Before we call board support ready

Test a real Chromebook, one that a school manages, a Windows computer and a small laptop. Compare the voltages with a known source.
Write one page for administrators about the Chrome policy `SerialAllowUsbDevicesForUrls`. It must allow `https://live.daqifi.com` to use USB vendor 1240 and product 63380.

Keep the decoder in step with Daqifi.Core. The page has its own decoder in TypeScript, because the one from Core adds about 5 MB.

The first release excludes WiFi, phones, Safari with a board, and recordings larger than the memory limit. Track scope and release decisions in [GitHub Issues](https://github.com/daqifi/daqifi-live/issues).
