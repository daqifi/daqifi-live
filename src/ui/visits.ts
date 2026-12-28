/** The site daqifi.com in Cloudflare Web Analytics. Not a secret: it is in each page that Cloudflare measures. */
const SITE = 'bc7d593748ac4a8e99fadb278cc8199e';

/**
 * Lets Cloudflare count the visit, and says so on the start page. Only the public page does this, not a copy on a computer.
 * build.mjs lets the browser load this one script. The page itself gives it nothing: no sample, no serial number, no file.
 */
export function countVisit(notice: HTMLElement): void {
  if (location.origin !== 'https://live.daqifi.com') return;
  notice.hidden = false;
  const script = document.createElement('script');
  script.type = 'module';
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  script.dataset.cfBeacon = JSON.stringify({ token: SITE });
  document.body.append(script);
}
