# For administrators

DAQiFi Live is a web page that shows the signals of a DAQiFi Nyquist 1 on USB. It needs Chrome or Edge on a computer. It installs nothing and needs no account.

The page is online at [live.daqifi.com](https://live.daqifi.com/) since 2026-12-28.

## Allow it

A person chooses the board in a prompt of the browser. If a policy blocks that prompt, add this address to `SerialAskForUrls`:

```json
["https://live.daqifi.com"]
```

- [The setting in Chrome](https://chromeenterprise.google/policies/serial-ask-for-urls/), from version 86, on Windows, macOS, Linux and ChromeOS.
- [The setting in Edge](https://learn.microsoft.com/deployedge/microsoft-edge-policies/serialaskforurls).

Take the address out of `SerialBlockedForUrls` if it is there, because that setting has priority.

The prompt of this page lists only devices with the USB vendor 1240 and the product 63380. The person still chooses one.

**`SerialAllowUsbDevicesForUrls` is not enough.** It gives a page the devices without a prompt, but it does not unblock the prompt, and this page always asks with the prompt.

## What it does

- It reads the analog inputs and digital lines of the board. It drives no output and never writes to the SD card.
- It sends nothing to a server. Recordings stay in the page until the person saves them as a CSV file on the computer. The browser enforces this with a content security policy.
- It stores nothing in the browser, and has no cookies and no statistics.

Nobody has tested the page or the setting on a Chromebook yet.
