// Measures the built page in the Chrome of this computer, with the simulated board behind it.
//   npm run measure              frame rate, main thread and losses, also with a slowed-down processor (about 90 s)
//   npm run measure -- soak 30   losses and memory over 30 minutes, or until the memory is full, and then the save
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';

const url = new URL('../dist/index.html', import.meta.url).href;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a recording of 16 analog inputs, and of 16 digital lines too, at the highest rate. */
async function record({ digital = true, span = 10, slowdown = 1 }) {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1366, height: 657 } });
  await page.goto(url);
  await page.click('#demo');
  await page.waitForSelector('#plot:visible');
  await page.click('#run');
  await page.waitForSelector('#save:enabled');
  await page.click('[aria-label="All analog inputs"]');
  await page.click(`[aria-label="${digital ? 'All' : 'No'} digital inputs"]`);
  await page.waitForFunction(() => document.querySelector('#rate option:last-child')?.value === '4921');
  await page.selectOption('#rate', '4921');
  await page.locator('#span label', { hasText: `${span} s` }).first().click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  if (slowdown !== 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await page.click('#run');
  return { browser, page, cdp };
}

const facts = (page) => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll('#facts div')].map((item) => [...item.children].map((part) => part.textContent))));

async function stop({ browser, page }) {
  await page.click('#run');
  await page.waitForSelector('#save:enabled');
  const { Samples: samples, Lost: lost, Measured: measured } = await facts(page);
  await browser.close();
  return { samples, lost, measured };
}

async function load() {
  for (const options of [
    { digital: false }, { digital: true }, { digital: true, slowdown: 4 }, { digital: true, slowdown: 4, span: 1 }, { digital: true, slowdown: 6 },
  ]) { // one at a time, so that they do not slow each other down
    const run = await record(options);
    await sleep((options.span ?? 10) * 1000 + 1000); // until the window is full
    const busy = async () => (await run.cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value;
    const [before, from] = [await busy(), performance.now()];
    const gaps = await run.page.evaluate((ms) => new Promise((resolve) => {
      const found = [];
      let last = performance.now();
      const end = last + ms;
      requestAnimationFrame(function next(now) {
        found.push(now - last);
        last = now;
        if (now < end) requestAnimationFrame(next);
        else resolve(found.slice(1).sort((a, b) => a - b));
      });
    }), 10_000);
    const mainThread = (await busy() - before) / ((performance.now() - from) / 1000);
    console.log(JSON.stringify({
      ...options, framesPerSecond: Math.round(gaps.length / (gaps.reduce((sum, gap) => sum + gap, 0) / 1000)),
      slowestHundredthMs: Math.round(gaps[Math.floor(gaps.length * 0.99)]), mainThreadPercent: Math.round(mainThread * 100), ...(await stop(run)),
    }));
  }
}

/** The footprint of macOS has the compressed memory in it. The resident size does not. */
async function pageMb({ browser }) {
  const system = await browser.newBrowserCDPSession();
  const { processInfo } = await system.send('SystemInfo.getProcessInfo');
  const sizes = processInfo.filter(({ type }) => type === 'renderer').map(({ id }) =>
    Number(/Footprint: (\d+) B/i.exec(execFileSync('footprint', ['-p', String(id), '-f', 'bytes']).toString())[1]) / 2 ** 20);
  return Math.round(Math.max(...sizes));
}

/** Saves with a download, because a script cannot answer the dialog of the system. */
async function save({ page }) {
  const { Samples: samples } = await facts(page);
  await page.evaluate(() => {
    delete window.showSaveFilePicker;
    window.pauses = [];
    let last = performance.now();
    requestAnimationFrame(function next(now) {
      pauses.push(now - last);
      last = now;
      requestAnimationFrame(next);
    });
  });
  const from = performance.now();
  const started = page.waitForEvent('download', { timeout: 300_000 });
  await page.click('#save');
  const download = await started;
  const [seconds, longestPauseMs] = [(performance.now() - from) / 1000, await page.evaluate('Math.max(...pauses)')];
  let [rows, bytes, last] = [-1, 0, ''];
  for await (const row of createInterface({ input: createReadStream(await download.path()) })) {
    rows++;
    bytes += row.length + 2;
    last = row;
  }
  console.log(JSON.stringify({
    samples, rows, megabytes: Math.round(bytes / 1e6), seconds: Math.round(seconds), longestPauseMs: Math.round(longestPauseMs), lastTime: last.split(',')[0],
  }));
}

async function soak(minutes) {
  const run = await record({});
  for (let minute = 0; minute <= minutes; minute += 5) {
    if (minute > 0) await sleep(300_000);
    console.log(JSON.stringify({ minute, pageMb: await pageMb(run), ...(await facts(run.page)) }));
    if (await run.page.locator('#ended').isVisible()) break;
  }
  console.log(await run.page.locator('#ended').innerText());
  if (!(await run.page.locator('#save').isEnabled())) await run.page.click('#run');
  await run.page.waitForSelector('#save:enabled');
  await save(run);
  await run.browser.close();
}

const [mode = 'load', minutes = '30'] = process.argv.slice(2);
await (mode === 'soak' ? soak(Number(minutes)) : load());
