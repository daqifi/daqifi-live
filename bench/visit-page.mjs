// Visits the public page like a customer, and runs the demo. It needs no build, so it does not matter which commit is online.
//   npm run visit-page -- https://live.daqifi.com/
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import playwright from 'playwright-core';

const address = process.argv[2] ?? 'https://live.daqifi.com/';
const COUNTER = 'https://static.cloudflareinsights.com/';

/** Everything that is wrong with the page now. */
async function visit() {
  const wrong = [];
  const response = await fetch(address, { redirect: 'manual' });
  if (response.status !== 200) return [`The page answers with status ${response.status}.`];
  const html = await response.text();
  const policy = response.headers.get('content-security-policy') ?? '';
  if (!policy.includes("default-src 'none'")) wrong.push('The policy of the page is gone.');
  const scripts = [...html.matchAll(/<script\b[^>]*>([^]*?)<\/script[^>]*>/gi)].map(([, text]) => text);
  // The policy has the hash of our script. So a page that somebody changed on its way, or a script that the host added, shows.
  const ours = scripts.filter((text) => policy.includes(`'sha256-${createHash('sha256').update(text).digest('base64')}'`));
  if (ours.length !== 1 || scripts.length !== 1) wrong.push(`The page has ${scripts.length} scripts, and the policy allows ${ours.length} of them.`);

  const browser = await playwright.chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => wrong.push(`An error in the page: ${error}`));
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.location().url.startsWith(COUNTER)) wrong.push(`The browser says: ${message.text()}`);
    });
    await page.route(`${COUNTER}**`, (route) => route.abort()); // This is not a visitor to count.
    await page.goto(address);
    await page.click('#demo');
    await page.waitForFunction(() => {
      const samples = [...document.querySelectorAll('#facts div')].find((one) => one.firstElementChild.textContent === 'Samples');
      return Number(samples?.lastElementChild.textContent.replaceAll(',', '') ?? 0) >= 1500;
    });
  } catch (error) {
    wrong.push(`The demo does not run: ${error.message}`);
  } finally {
    await browser.close();
  }
  return wrong;
}

// A short fault of the network is no news. One that is there for some minutes is.
const PAUSES_S = [60, 240];
for (let attempt = 0; ; attempt++) {
  const wrong = await visit().catch((error) => [`The page cannot be reached: ${error.cause?.message ?? error.message}`]);
  if (wrong.length === 0) {
    console.log(`PASS  ${address} is the page that was built, and its demo runs.`);
    break;
  }
  for (const one of wrong) console.log(`FAIL  ${one}`);
  if (attempt === PAUSES_S.length) {
    process.exitCode = 1;
    break;
  }
  console.log(`Trying again in ${PAUSES_S[attempt]} s.`);
  await sleep(PAUSES_S[attempt] * 1000);
}
