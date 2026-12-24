# For administrators

DAQiFi Live is a web page that shows the signals of a DAQiFi Nyquist 1 on USB. It needs Chrome or Edge on a computer. It installs nothing and needs no account.

**The page is not published yet.** The address below is the planned one.

## Allow it

A person can choose a board in the browser unless a policy stops that. If one does, this setting allows only DAQiFi boards, and only on this page:

```json
[
  {
    "devices": [{ "vendor_id": 1240, "product_id": 63380 }],
    "urls": ["https://live.daqifi.com"]
  }
]
```

- Chrome: [`SerialAllowUsbDevicesForUrls`](https://chromeenterprise.google/policies/serial-allow-usb-devices-for-urls/), from version 94, on Windows, macOS, Linux and ChromeOS. On ChromeOS it applies only to affiliated users.
- Edge: [`SerialAllowUsbDevicesForUrls`](https://learn.microsoft.com/deployedge/microsoft-edge-policies/serialallowusbdevicesforurls), on Windows and macOS.

It has priority over `DefaultSerialGuardSetting` and `SerialBlockedForUrls`. The person then sees no question from the browser. As an alternative, put the address in `SerialAskForUrls`. The person then chooses the board in the browser.

## What it does

- It reads the analog inputs and digital lines of the board. It drives no output and never writes to the SD card.
- It sends nothing to a server. Recordings stay in the page until the person saves them as a CSV file on the computer. The browser enforces this with a content security policy.
- It stores nothing in the browser, and has no cookies and no statistics.

Nobody has tested the setting on a managed Chromebook yet.
