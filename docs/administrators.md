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
- Recordings stay in the page until the person saves them as a CSV file on the computer. The page sends no sample, serial number or file to a server.
- It counts visits with [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/). A script of Cloudflare sends the address of the page, how fast it loaded and reacted, and facts about the browser. A content security policy lets the page contact only the counter of Cloudflare and no other server. To stop the count, block `static.cloudflareinsights.com`. The page works without it.
- It stores nothing in the browser. Cloudflare says that the count uses no cookies and no local storage, and does not identify persons.

Nobody has tested the page or the setting on a Chromebook yet.
