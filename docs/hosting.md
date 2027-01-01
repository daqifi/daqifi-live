# Host the page

**Status: online since 2026-12-28.** The first release was commit 0daf451, on Cloudflare Workers, at `https://live.daqifi.com`. The owner does each release by hand.

The page is one HTML file of about 175 KB. It needs a host that sends files over HTTPS with a few headers. It needs no server, no database and no account for visitors.

## Recommendation

Use Cloudflare Workers with static assets, at `https://live.daqifi.com`.

- The name servers of `daqifi.com` are already at Cloudflare. The host can then make the DNS record and the certificate for `live.daqifi.com` by itself.
- [Requests for static files are free and have no limit](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
- It [sends our own headers](https://developers.cloudflare.com/workers/static-assets/headers/), and we need them. See below.
- An earlier version comes back with [one command](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/).

| Other choice | Why not |
| --- | --- |
| GitHub Pages | It cannot send our headers. Without them, another website can show the page in a frame. |
| A folder of the website of DAQiFi | A permission for a board belongs to the whole address. Each page and each script of the website would then have it too. |
| Cloudflare Pages | It works too, and has the same headers. Cloudflare adds new features to Workers and has a guide to move there, so start there. |

## What the headers do

The build writes them to `dist/_headers`. `npm start` sends the same ones, so that a fault shows before a release.

| Header | Reason |
| --- | --- |
| `Content-Security-Policy` | The browser runs only our script and the one that counts visits. It sends data only to the counter of Cloudflare. The page has the same policy in itself. Only the header can stop other websites from showing the page in a frame. |
| `Permissions-Policy: serial=(self)` | Only this address can ask for a board. |
| `Referrer-Policy: no-referrer` | A link to `daqifi.com` does not say where the visitor came from. |
| `Cache-Control` with `no-transform` | Cloudflare adds no script of its own to the page. See below. The other parts let the browser ask for a new version at each visit. |
| `X-Content-Type-Options`, `Cross-Origin-Opener-Policy` | Files keep their type, and other windows cannot reach into the page. |

## What the host can see

Cloudflare sees the internet address and the browser of each visitor, as each web host does. It never sees a sample, a serial number or a file, because the page does not send them (INV-040).

### The count of visits

The public page loads the script of [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/). A copy on a computer or on `localhost` does not. The count is in the Cloudflare dashboard, under **Web Analytics**, in the site `daqifi.com`. Filter it by the host `live.daqifi.com`.

`src/ui/visits.ts` has the number of that site. It is the number that Cloudflare itself put in the page at the first release. If the site is deleted and made again in the dashboard, the number changes, and the page needs the new one. It is not a secret.

The policy allows this script and its counter by their full addresses. The script runs in the page, so it could read what the page shows, and we trust Cloudflare not to. We trust Cloudflare in the same way as the host, because it sends the whole page.

On 2026-12-28 the real script, version 2026.10.1, ran in the page in Chromium, with a counter that we simulated. It sent the address without the part after `?`, times, the sizes of the page and of the memory, the browser, and the names of parts of the page, such as `#demo`. It set no cookie and stored nothing. Cloudflare can change the script at any time.

To stop the count, take the script out of `src/ui/visits.ts` and `build.mjs`.

### Scripts that Cloudflare adds

Cloudflare can add its own scripts to a page. In the first release it added two: one looks for bots, and one is for Web Analytics. The policy of the page blocked both, so they did not run and sent nothing. The rest of the page was the one that was built, byte for byte.

The page now has the script that counts, so a second one would count each visit twice. The header `Cache-Control: no-transform` tells Cloudflare to add nothing, for the [bot script](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/) and for [Web Analytics](https://developers.cloudflare.com/web-analytics/faq/). The second release, commit 79bb8d6, showed that this works: the page came back byte for byte as it was built, and a visit in Chromium sent one message to the counter when it loaded. It counts for this address only, so the settings of the rest of `daqifi.com` stay as they are. Cloudflare then also [does not compress](https://developers.cloudflare.com/speed/optimization/content/compression/) the page: a visit loads about 180 KB, and not 100 KB. `npm run check-host` finds a page that was changed on its way.

## Before the first release

These are questions for the owner. The [list of the first tests](try-a-board.md) comes first.

- [x] The code of the page has run with a real board, on 2026-12-24. The [evidence](evidence.md#the-page-with-a-real-board-in-a-browser) has the details.
- [x] Google Chrome on a Mac and Edge on Windows, in a virtual machine, have connected a board. The [evidence](evidence.md#the-page-with-a-real-board-on-windows) has the details. Chromium on Linux [has too](evidence.md#the-page-with-a-real-board-on-linux). A Chromebook is not tested. The owner decided on 2026-12-26 not to wait for one.
- [x] The slices are marked as implemented.
- [ ] The text on the start page says what was tested.
- [ ] The owner has read the page for administrators in [For administrators](administrators.md).
- [ ] The support team knows that the page exists.

## What the owner does

1. Choose the Cloudflare account that has `daqifi.com`. Make no new one.
2. Check out the commit to release, with a clean folder. Run `npm ci`, `npm run check`, `npm test` and `npm run test:browser`.
3. Run `npm run build`, then `npx wrangler@4 deploy --dry-run`. It must say `Read 3 files`, and it changes nothing. Ignore the advice to install `cf`.
4. Run `npx wrangler@4 deploy`. It asks you to sign in. If you have more than one account, set `CLOUDFLARE_ACCOUNT_ID` to the one that has `daqifi.com`. **This step makes the page public**, because `wrangler.jsonc` has the address `live.daqifi.com`.
5. Run `npm run check-host -- https://live.daqifi.com/`. Each line must say `PASS`.
6. Open the address in Chrome, start the demo, and connect a board.

Tag the commit as `v0.1.0`, so that each release has a name.

## A later release

Do steps 2 to 6. A page that is already open keeps its version until the visitor loads it again, so a release never ends a recording.

Do this by hand at first. A release from GitHub needs a Cloudflare token in this repository. Add it when releases are frequent, with an approval by a person before each one.

## A visit each day

[A workflow](../.github/workflows/visit.yml) opens the public page in Chrome once a day and runs the demo. It fails when the page does not answer, when it has a script that we did not build, or when the demo gives no samples. It tries three times in five minutes first. GitHub then sends a mail to the person who last changed its schedule. The visit is not in the count of the visitors.

It can only see the page. A board and a cable are not part of it. GitHub stops the schedule when nothing changed in this repository for 60 days, and sends a mail then too. Run it by hand with `npm run visit-page`.

## If a release is bad

Run `npx wrangler@4 rollback`. Check out the older commit, run `npm ci` and `npm run build`, and do step 5. The check compares with the build on your computer. To take the page off the internet, remove the custom domain in the dashboard.
