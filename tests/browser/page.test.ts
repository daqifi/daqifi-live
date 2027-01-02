import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import { build } from 'esbuild';
import * as playwright from 'playwright-core';
import type { SimulatedBoard } from '../../src/sim/board.ts';

// Runs the built page in a real browser: Chrome, or the one that BROWSER names (firefox or webkit).
const url = new URL('../../dist/index.html', import.meta.url).href;
const engine = (process.env.BROWSER ?? 'chrome') as 'chrome' | 'firefox' | 'webkit';
let browser: playwright.Browser;
let fakeSerial = '';

before(async () => {
  const { outputFiles } = await build({ entryPoints: ['tests/browser/fake-serial.ts'], bundle: true, write: false, format: 'iife' });
  fakeSerial = outputFiles[0].text;
  browser = engine === 'chrome' ? await playwright.chromium.launch({ channel: 'chrome' }) : await playwright[engine].launch();
});
after(() => browser.close());

type Page = playwright.Page;

/** Safari on a Mac steps over buttons with Tab, unless a setting says otherwise. Option-Tab reaches them there. */
async function keyToNextControl(): Promise<'Tab' | 'Alt+Tab'> {
  const page = await browser.newPage();
  try {
    for (const key of ['Tab', 'Alt+Tab'] as const) {
      await page.setContent('<input id="first"><button id="second">A button</button>');
      await page.locator('#first').focus();
      await page.keyboard.press(key);
      if (await page.evaluate(() => document.activeElement?.id) === 'second') return key;
    }
  } finally {
    await page.close();
  }
  return assert.fail('No key reaches a button in this browser.');
}
/** The page area of a browser window on a screen of 1366 x 768. */
const LAPTOP = { width: 1366, height: 657 };

async function open(t: TestContext, { init = '', query = '', viewport = LAPTOP, allowed = /^$/, system = '', touch = false } = {}): Promise<Page> {
  const userAgent = system ? `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36` : undefined;
  const context = await browser.newContext({ viewport, userAgent, hasTouch: touch, acceptDownloads: true });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && !allowed.test(message.text()) && errors.push(message.text()));
  t.after(() => assert.deepEqual(errors, []));
  // A test cannot answer the save dialog of the system. Without it the page downloads the file.
  await page.addInitScript(`delete window.showSaveFilePicker; ${init}`);
  // Playwright does not report each error of the page in each browser.
  await page.addInitScript(() => addEventListener('error', ({ message }) => console.error(message)));
  await page.goto(url + query);
  return page;
}

async function openDemo(t: TestContext, options?: Parameters<typeof open>[1]): Promise<Page> {
  const page = await open(t, options);
  await page.click('#demo');
  await page.waitForSelector('#plot:visible');
  return page;
}

/** The page in a browser with Web Serial and a board that is plugged in. */
const openWithBoard = (t: TestContext, setup: object = {}, options: Parameters<typeof open>[1] = {}): Promise<Page> =>
  open(t, { ...options, init: `window.serialSetup = ${JSON.stringify(setup)}; ${fakeSerial}` });
async function connect(page: Page): Promise<void> {
  await page.click('#connect');
  await page.waitForSelector('#run:visible');
  await highestRate(page, /Hz/);
}
type Port = { board: SimulatedBoard; isOpen: boolean; stuck: boolean; unplug(): void };
const onBoard = <T>(page: Page, read: (port: Port) => T): Promise<T> =>
  page.evaluate(`(${read.toString()})(window.port)`) as Promise<T>;
const dialog = async (page: Page): Promise<{ title: string; answers: string[] }> => {
  await page.waitForSelector('#dialog[open]');
  return { title: await page.locator('#dialog-title').innerText(), answers: await page.locator('#dialog-answers button').allInnerTexts() };
};
const answer = (page: Page, name: string): Promise<void> => page.click(`#dialog-answers button:text-is("${name}")`);

const facts = async (page: Page): Promise<Record<string, string>> => Object.fromEntries(
  await page.locator('#facts div').evaluateAll((items) => items.map((item) => [...item.children].map((part) => part.textContent!))));
const samples = async (page: Page): Promise<number> => Number((await facts(page)).Samples?.replaceAll(',', '') ?? 0);
const recorded = (page: Page, count: number): Promise<unknown> => page.waitForFunction((least) => {
  const item = [...document.querySelectorAll('#facts div')].find((one) => one.firstElementChild!.textContent === 'Samples');
  return Number(item?.lastElementChild!.textContent!.replaceAll(',', '') ?? 0) >= least;
}, count);
/** Waits for a recording with this many inputs, and not the one before it. */
const strips = (page: Page, count: number): Promise<unknown> =>
  page.waitForFunction((want) => document.querySelectorAll('#gutter b').length === want, count);
async function stop(page: Page): Promise<void> {
  await page.click('#run');
  await page.waitForSelector('#save:enabled');
}
const checked = (page: Page, bank: string): Promise<number> => page.locator(`#${bank} input:checked`).count();
const note = (page: Page): Promise<string> => page.locator('#note').innerText();
/** Waits until the board has given the highest rate for the chosen inputs. */
const highestRate = (page: Page, text: string | RegExp): Promise<unknown> =>
  page.locator('#rate option').last().filter({ hasText: text }).waitFor({ state: 'attached' });

// In Firefox a page that opens can take the keyboard focus from another one.
const concurrency = engine === 'firefox' ? 1 : process.env.CI ? 2 : 4;
test('the page', { concurrency }, async (suite) => {
  // The limit on the command line is for all of them together. One after the other, they take minutes.
  const t = {
    test: (name: string, run: (t: TestContext) => Promise<void>, skip: string | false = false) => suite.test(name, { timeout: 90_000, skip }, run),
  };
  void t.test('INV-087, INV-088, INV-091, INV-093, INV-095, INV-096: a student takes a lesson without a board', async (t) => {
    const page = await open(t, { init: 'delete Navigator.prototype.serial;', query: '?lesson=divider' });
    const requests: string[] = [];
    page.on('request', (request) => request.url().startsWith('blob:') || requests.push(request.url()));
    assert.deepEqual(await dialog(page), { title: 'Voltage divider', answers: ['Close', 'Use the simulated board'] });
    await answer(page, 'Use the simulated board');
    const text = (id: string): Promise<string> => page.locator(`#lesson-${id}`).innerText();
    await page.waitForSelector('#lesson:visible');
    await highestRate(page, /Hz/);
    assert.deepEqual([await checked(page, 'analog'), await checked(page, 'digital')], [2, 0]);
    assert.equal(await text('missing'), 'Select Start.');
    assert.equal((await facts(page)).Samples, undefined);

    await page.click('#run');
    await page.fill('#lesson-answer', '4');
    await page.keyboard.press('Enter');
    assert.match(await text('feedback'), /^Not yet\. Read the number/);
    await page.fill('#lesson-answer', '2.46');
    await page.keyboard.press('Enter');
    assert.match(await text('feedback'), /^Right\. This recording gives 2\.4\d? V\./);

    await page.click('#lesson-next');
    await page.click('#lesson-next'); // without an answer
    assert.equal(await text('count'), 'Step 3 of 4');
    assert.equal(await text('missing'), 'Select Swap R2 for 470 Ω.');
    await page.click('#lesson-swap');
    await page.waitForFunction(() => document.querySelectorAll('#gutter output')[1]!.textContent!.startsWith('1.5'));
    await page.fill('#lesson-answer', '3');
    await page.click('#lesson-check');
    await page.click('#lesson-show');
    assert.match(await text('feedback'), /^The answer is 1\.5\d V\./);

    await page.click('#lesson-close');
    assert.equal(await page.locator('#lesson').isVisible(), false);
    assert.equal(await page.locator('#run').innerText(), 'Stop'); // the recording goes on
    assert.deepEqual(requests, []);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  });
  void t.test('INV-087, INV-089, INV-090: a lesson with a real board starts with the circuit to build', async (t) => {
    const page = await openWithBoard(t);
    await page.click('#lessons button:text-is("Noise")');
    assert.deepEqual((await dialog(page)).answers, ['Close', 'Use my own board', 'Use the simulated board']);
    await answer(page, 'Use my own board');
    await page.waitForSelector('#lesson:visible');
    assert.match(await page.locator('#lesson-setup').innerText(), /^You need an AA battery/);
    assert.equal(await page.locator('#simulated').isVisible(), false);
    assert.equal(await page.locator('#board-name').innerText(), 'Nyquist 1');
    await page.click('#leave');
    await page.waitForSelector('#lessons:visible');
    assert.equal(await page.locator('#lesson').isVisible(), false);
  });
  void t.test('INV-091: a lesson fits on a phone', async (t) => {
    for (const viewport of [{ width: 360, height: 640 }, { width: 640, height: 300 }]) {
      const page = await open(t, { viewport, query: '?lesson=noise', touch: true });
      await answer(page, 'Use the simulated board');
      await page.waitForSelector('#lesson:visible');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways');
      await page.click('#run');
      await page.waitForSelector('#lesson-answer:enabled', { timeout: 20_000 });
      await page.fill('#lesson-answer', '0.68');
      await page.click('#lesson-check');
      await page.waitForFunction(() => document.querySelector('#lesson-feedback')!.textContent!.startsWith('Right'));
    }
  });
  void t.test('INV-001, INV-002, INV-003, INV-004, INV-040, INV-041: the demo needs no board, no Web Serial and no network', async (t) => {
    const page = await open(t, { init: 'delete Navigator.prototype.serial;' });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.context().setOffline(true);
    assert.equal(await page.evaluate(() => 'serial' in navigator), false);
    await page.click('#demo');
    await recorded(page, 1500);
    assert.equal(await page.locator('#board-name').innerText(), 'Demo board');
    assert.equal(await page.locator('#board-detail').innerText(), 'Firmware 3.10.0');
    assert.equal(await page.locator('#simulated').innerText(), 'Simulated signals');
    assert.deepEqual([await checked(page, 'analog'), await checked(page, 'digital')], [4, 1]);
    await stop(page);
    const { Samples, Lost, Requested, Measured, Saved } = await facts(page);
    assert.deepEqual({ Lost, Requested, Measured, Saved }, { Lost: 'None', Requested: '1,000 Hz', Measured: '1,000 Hz', Saved: 'No' });

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.match(download.suggestedFilename(), /^daqifi-simulated-.*-1000Hz-fw3\.10\.0-missing0\.csv$/);
    const lines = (await readFile((await download.path())!, 'utf8')).trimEnd().split('\r\n');
    assert.equal(lines[0], 'time_s simulated,AI0 Heartbeat simulated (V),AI1 Pendulum simulated (V),AI2 Bouncing ball simulated (V),'
      + 'AI3 Guitar string simulated (V),DIO0 Light gate simulated');
    assert.equal(lines.length - 1, Number(Samples.replaceAll(',', '')));
    assert.match(lines[2], /^0\.001000(,\d\.\d{4}){4},[01]$/);
    await page.waitForSelector('#toast:visible');
    assert.equal(await page.locator('#toast').innerText(), 'The download started.');
    assert.equal((await facts(page)).Saved, 'Download started');
    assert.deepEqual(requests.filter((request) => !/^(blob|data):/.test(request)), []);
  });

  void t.test('INV-040: the browser itself refuses to send anything from the page', async (t) => {
    const page = await openDemo(t, { allowed: /Content.Security.Policy/i });
    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    assert.match(policy!, /default-src 'none'/);
    const refused = await page.evaluate(() => new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (event) => resolve(event.effectiveDirective));
      new Image().src = 'https://example.invalid/';
    }));
    assert.equal(refused, 'img-src');
  });

  void t.test('INV-040: only the public page counts the visit, and the script that counts can send nothing elsewhere', async (t) => {
    const page = await open(t, { allowed: /Content.Security.Policy|example\.invalid/i });
    assert.equal(await page.locator('#visits').isVisible(), false);
    assert.equal(await page.locator('script[src]').count(), 0);

    // The real script is not in this test. This one sends what it has to the counter, and to another address.
    const counter = `
      const post = (url) => fetch(url, { method: 'POST', body: document.querySelector('script[data-cf-beacon]').dataset.cfBeacon }).then(() => 'sent', () => 'refused');
      window.outcome = Promise.all(['https://cloudflareinsights.com/cdn-cgi/rum', 'https://cloudflareinsights.com/', 'https://example.invalid/'].map(post));`;
    const requests: string[] = [];
    const headers = { 'access-control-allow-origin': '*' };
    const lines = (await readFile(new URL('_headers', url), 'utf8')).split('\n').slice(1).filter((line) => line !== '');
    const body = await readFile(new URL(url), 'utf8');
    await page.context().route(/^https:/, (route) => {
      const address = route.request().url();
      requests.push(address);
      if (address === 'https://live.daqifi.com/') return route.fulfill({ contentType: 'text/html', headers: Object.fromEntries(lines.map((line) => line.trim().split(/: (.*)/))), body });
      return route.fulfill(address.endsWith('.js') ? { contentType: 'text/javascript', headers, body: counter } : { status: 204, headers });
    });
    await page.goto('https://live.daqifi.com/');
    await page.waitForFunction(() => 'outcome' in window);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { outcome: Promise<string[]> }).outcome), ['sent', 'refused', 'refused']);
    assert.deepEqual(requests, ['https://live.daqifi.com/', 'https://static.cloudflareinsights.com/beacon.min.js', 'https://cloudflareinsights.com/cdn-cgi/rum']);
    assert.match(await page.locator('#visits').innerText(), /^Cloudflare counts the visits to this page\./);
  });

  void t.test('INV-014, INV-062: quick clicks all count, and the rates belong to the last choice', async (t) => {
    const page = await openDemo(t);
    await stop(page);
    await page.evaluate(() => {
      for (const input of document.querySelectorAll<HTMLInputElement>('#analog input:not(:checked), #digital input:not(:checked)')) input.click();
    });
    assert.deepEqual([await checked(page, 'analog'), await checked(page, 'digital')], [16, 16]);
    await highestRate(page, '4,921 Hz (maximum)');
    await page.click('[aria-label="No analog inputs"]');
    await highestRate(page, '16,000 Hz (maximum)');
    await page.click('[aria-label="No digital inputs"]');
    await page.waitForSelector('#run:disabled');
    assert.equal(await note(page), 'Choose at least one input.');
    await page.locator('#digital .pin').nth(3).click();
    await page.waitForSelector('#run:enabled');
    await page.click('#run');
    await strips(page, 1); // the recording before had five
    await recorded(page, 500);
    assert.deepEqual(await page.locator('#gutter b').allInnerTexts(), ['DIO3']);
    await stop(page);
    assert.equal((await facts(page)).Lost, 'None');
  });

  void t.test('INV-016, INV-018, INV-063: the page says what a choice costs, and locks it while it records', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 100);
    assert.match(await note(page), /Stop to change the inputs or the rate/);
    assert.ok(await page.locator('#rate').isDisabled());
    assert.equal(await page.locator('#terminals input:enabled').count(), 0);
    await stop(page);
    assert.match(await note(page), /pulse on a digital line can be missed if it is shorter than 1 ms/);
    const highest = await page.locator('#rate option').last().getAttribute('value');
    await page.selectOption('#rate', highest!);
    assert.match(await note(page), /the board pauses its own voltage and temperature checks/);
    await page.click('#run');
    await page.waitForFunction(() => document.querySelector('#note')!.textContent!.includes('The board paused'));
    await stop(page);
    const { Lost, Requested } = await facts(page);
    assert.deepEqual([Lost, Requested], ['None', `${Number(highest).toLocaleString('en-US')} Hz`]);
  });

  void t.test('INV-031: 16 analog inputs fit on a laptop, and digital lines stay together below them', async (t) => {
    const page = await openDemo(t);
    await stop(page);
    await page.click('[aria-label="All analog inputs"]');
    await page.click('[aria-label="No digital inputs"]');
    await highestRate(page, '4,921 Hz (maximum)');
    await page.click('#run');
    await strips(page, 16);
    const hidden = (selector: string): Promise<number> =>
      page.locator(selector).evaluate((element) => element.scrollHeight - element.clientHeight);
    assert.equal(await page.locator('.lane').count(), 16);
    assert.equal(await hidden('#strips'), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0);
    await stop(page);
    await page.click('[aria-label="All digital inputs"]');
    await page.click('#run');
    await page.waitForFunction(() => document.querySelectorAll('.lines .line').length === 16);
    assert.ok(await hidden('#strips') > 0);
    // The strips scroll. The controls, the time axis and the state of the recording do not.
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0);
    await page.mouse.move(800, 300);
    await page.mouse.wheel(0, 2000);
    await page.waitForFunction(() => {
      const last = document.querySelector('.line:last-child')!.getBoundingClientRect();
      return last.bottom <= document.querySelector('#axis')!.getBoundingClientRect().top + 1;
    });
    // Each name stands beside its strip: both parts of the page have the same height.
    assert.equal(await page.evaluate(() => document.querySelector('#plot')!.clientHeight - document.querySelector('#gutter')!.clientHeight), 0);
  });

  void t.test('the reading line gives the time and each value, with the pointer and with the keys', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 2000);
    await stop(page);
    const box = (await page.locator('#plot').boundingBox())!;
    await page.mouse.move(box.x + box.width - 200, box.y + 40);
    const values = (): Promise<string[]> => page.locator('#gutter output').allInnerTexts();
    await page.waitForFunction(() => /^\d\.\d{3}$/.test(document.querySelector('#gutter output')!.textContent!));
    const [heartbeat, , , , gate] = await values();
    assert.match(heartbeat, /^\d\.\d{3}$/);
    assert.match(gate, /^(High|Low)$/);
    await page.mouse.move(5, 5);
    await page.focus('#plot');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('#reading')!.textContent !== '');
    await page.dispatchEvent('#plot', 'pointerleave'); // a browser can send it late
    await page.waitForFunction(() => /^\d\.\d{3}$/.test(document.querySelector('#gutter output')!.textContent!));
    assert.match(await page.locator('#reading').innerText(), /^\d\.\d{3} seconds\. AI0 \d\.\d{3} volts, .*AI3 \d\.\d{3} volts(, from \d\.\d{3} to \d\.\d{3})?, DIO0 (High|Low)\.$/);
  });

  void t.test('INV-082: the reading line shows the lowest and the highest volts of its pixel', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 2000);
    await stop(page);
    const texts = (): Promise<string[]> => page.locator('#gutter .range').allInnerTexts();
    assert.deepEqual(await texts(), ['', '', '', '']); // the reading line is not there, and the digital line has none
    const box = (await page.locator('#plot').boundingBox())!;
    await page.click('#span label:last-of-type');
    await page.mouse.move(box.x + box.width - 25, box.y + 40);
    await page.waitForFunction(() => document.querySelector('#gutter .range')!.textContent !== '');
    const volts = (await page.locator('#gutter output').allInnerTexts()).map(Number);
    for (const [i, text] of (await texts()).entries()) {
      const [, low, high] = /^(-?\d\.\d{3}) to (-?\d\.\d{3})$/.exec(text) ?? assert.fail(text);
      assert.ok(Number(low) <= volts[i] && volts[i] <= Number(high), `${text}: ${volts[i]}`);
    }
    // A screen reader gets the same.
    await page.focus('#plot');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => /AI0 \d\.\d{3} volts, from \d\.\d{3} to \d\.\d{3}, AI1/.test(document.querySelector('#reading')!.textContent!));
    await page.mouse.move(5, 5);
    await page.locator('#plot').blur();
    await page.waitForFunction(() => document.querySelector('#gutter .range')!.textContent === '');
  });

  void t.test('INV-082: the lowest and the highest volts fit beside each strip and move nothing', async (t) => {
    for (const [width, inputs] of [[1366, 4], [1366, 16], [740, 4], [740, 16]]) {
      const page = await openDemo(t, { viewport: { width, height: 900 } });
      if (inputs === 16) {
        await page.click('#run');
        if (width <= 760) await page.click('#inputs');
        await page.click('#analog button >> nth=0');
        await highestRate(page, /Hz/);
        await page.click('#run');
        await strips(page, 17);
      }
      await recorded(page, 1000);
      await stop(page);
      await page.click('#span label:last-of-type');
      const lanes = () => page.locator('.lane').evaluateAll((all) => all.map((lane) => {
        const inside = [...lane.children].filter((part) => part.getClientRects().length > 0).map((part) => part.getBoundingClientRect());
        const { top, bottom, right } = lane.getBoundingClientRect();
        const apart = inside.every((a, i) => inside.slice(i + 1).every((b) =>
          a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 1.5 || b.bottom <= a.top + 1.5));
        const fits = inside.every((part) => part.top >= top - 1.5 && part.bottom <= bottom + 1.5 && part.right <= right);
        return { apart, fits, value: Math.round(lane.querySelector('output')!.getBoundingClientRect().top) };
      }));
      const before = await lanes();
      await page.locator('#plot').scrollIntoViewIfNeeded();
      const moved = (await lanes())[0].value - before[0].value;
      const box = (await page.locator('#plot').boundingBox())!;
      await page.mouse.move(box.x + box.width - 20, box.y + 40);
      await page.waitForFunction(() => document.querySelector('#gutter .range')!.textContent !== '');
      for (const [i, { apart, fits, value }] of (await lanes()).entries()) {
        const what = `${width} px, AI${i} of ${inputs}`;
        assert.deepEqual([apart, fits], [true, true], what);
        if (width > 760) assert.ok(Math.abs(value - moved - before[i].value) <= 1, `${what}: ${before[i].value} to ${value}`);
      }
    }
  });

  void t.test('INV-030, INV-032: a gap has no values, and a silent board shows no old ones as new', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.click('#run');
    await recorded(page, 100);
    const noValue = (): Promise<unknown> => page.waitForFunction(() => document.querySelector('#gutter output')!.textContent === '–');
    await onBoard(page, ({ board }) => { // for 4 seconds, nothing of the board arrives
      const read = board.read.bind(board);
      board.read = (most) => { read(most); return new Uint8Array(); };
      setTimeout(() => (board.read = read), 4000);
    });
    await page.waitForFunction(() => document.querySelector('#note')!.textContent!.startsWith('No samples since 0:0'));
    await noValue();
    await page.waitForFunction(() => !document.querySelector('#note')!.textContent!.includes('No samples'));
    await page.waitForTimeout(500);
    await stop(page);
    assert.match((await facts(page)).Lost, /^\d+ missing/);
    const box = (await page.locator('#plot').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 40);
    await noValue();
    assert.equal(await page.locator('#gutter .range').first().innerText(), '');
    await page.mouse.move(box.x + box.width - 30, box.y + 40);
    await page.waitForFunction(() => /^\d\.\d{3}$/.test(document.querySelector('#gutter output')!.textContent!));
  });

  void t.test('a drag to the past holds the view while the recording runs on', async (t) => {
    const page = await openDemo(t);
    await page.click('#span label:first-of-type');
    await recorded(page, 2500);
    const box = (await page.locator('#plot').boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 700, box.y + 40, { steps: 4 });
    await page.mouse.up();
    await page.waitForSelector('#live:visible');
    await page.mouse.move(5, 5);
    const axis = (): Promise<string> => page.locator('#axis').evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
    await page.waitForTimeout(300);
    const [before, held] = [await samples(page), await axis()];
    await recorded(page, before + 500);
    assert.equal(await axis(), held);
    await page.click('#live');
    await page.waitForSelector('#live', { state: 'hidden' });
    await page.waitForTimeout(300);
    assert.notEqual(await axis(), held);
    // A longer window than the recording up to there shows the recording from its start, and no empty strips before it.
    await stop(page);
    await page.locator('#plot').focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+ArrowLeft');
    await page.click('#span label:nth-of-type(2)');
    await page.locator('#plot').focus();
    await page.keyboard.press('ArrowRight'); // the reading line is on the axis too
    await page.waitForTimeout(100);
    const wide = await axis();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.waitForTimeout(100);
    assert.equal(await axis(), wide, 'the window was at the start already');
  });

  void t.test('INV-026: a page that cannot draw, and one that is blocked for some seconds, lose nothing', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 200);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      const end = performance.now() + 3000;
      while (performance.now() < end);
    });
    await page.waitForTimeout(1500);
    await stop(page);
    const { Lost } = await facts(page);
    assert.equal(Lost, 'None');
    assert.ok(await samples(page) > 4500);
  });

  void t.test('INV-048, INV-049, INV-058: a full memory stops the recording, and the page says why', async (t) => {
    const page = await openDemo(t, { query: '?memoryMB=0.1' });
    await page.waitForSelector('#ended:visible');
    assert.match(await page.locator('#ended').innerText(), /^The recording stopped because memory was full\. It is complete up to that moment\./);
    await page.waitForSelector('#save:enabled');
    const { Lost, Saved } = await facts(page);
    assert.deepEqual([Lost, Saved], ['None', 'No']);
    assert.equal(await page.locator('#run').innerText(), 'Start');
  });

  void t.test('INV-050: a stop by the person while a full memory stops the recording is the same stop', async (t) => {
    const page = await openWithBoard(t, {}, { query: '?memoryMB=0.1' });
    await connect(page);
    await page.locator('#rate').selectOption('5000');
    // The person clicks as soon as the recording stops by itself.
    await page.evaluate(() => new MutationObserver((_, observer) => {
      if (document.querySelector('#ended')!.textContent === '') return;
      observer.disconnect();
      document.querySelector<HTMLElement>('#run')!.click();
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }));
    await page.click('#run');
    await page.waitForSelector('#save:enabled');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#dialog').isVisible(), false);
    assert.equal((await facts(page)).Saved, 'No');
  });

  void t.test('a double click on Start starts, and does not stop', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.dblclick('#run', { delay: 60 });
    await recorded(page, 200);
    await page.dblclick('#run', { delay: 60 });
    await page.waitForSelector('#save:enabled');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#dialog').isVisible(), false);
  });

  void t.test('a click counts, also when the page is drawn again before the button comes up', async (t) => {
    const page = await openDemo(t);
    const clickWhileDrawing = async (id: string): Promise<void> => {
      await page.hover(`${id}:enabled`);
      await page.mouse.down();
      await page.evaluate(() => document.querySelector('#rate')!.dispatchEvent(new Event('change')));
      await page.mouse.up();
    };
    await clickWhileDrawing('#run');
    await page.waitForSelector('#save:enabled');
    await clickWhileDrawing('#leave');
    await page.waitForSelector('#welcome:visible');
  });

  void t.test('INV-051: a stop by the person needs no reason', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 300);
    await stop(page);
    assert.ok(await page.locator('#ended').isHidden());
  });

  void t.test('INV-038, INV-041: only a finished file counts as saved', async (t) => {
    // Stands in for the save dialog of Chrome and Edge. `answer` is what the person or the disk does.
    const page = await openDemo(t, { init: `
      window.answer = 'cancel';
      window.written = '';
      window.aborted = 0;
      window.showSaveFilePicker = async ({ suggestedName }) => {
        window.suggested = suggestedName;
        if (answer === 'cancel') throw new DOMException('closed', 'AbortError');
        return { createWritable: async () => ({
          async write(part) {
            if (answer === 'full' && written.length > 0) throw new DOMException('full', 'QuotaExceededError');
            written += part;
          },
          async close() { window.finished = true; },
          async abort() { aborted++; },
        }) };
      };` });
    await recorded(page, 6000);
    await stop(page);
    const saved = async (): Promise<string> => (await facts(page)).Saved;

    await page.click('#save');
    await page.waitForFunction(() => 'suggested' in window);
    await page.waitForSelector('#save:enabled');
    assert.equal(await saved(), 'No');
    assert.ok(await page.locator('#toast').isHidden());

    await page.evaluate(`answer = 'full'`);
    await page.click('#save');
    await page.waitForSelector('#toast:visible');
    assert.match(await page.locator('#toast').innerText(), /The disk is full.*not saved, and it is still here/);
    assert.equal(await saved(), 'No');
    assert.equal(await page.evaluate('aborted'), 1);

    await page.evaluate(`answer = 'ok'; written = ''`);
    await page.click('#save');
    await page.waitForFunction(() => 'finished' in window);
    await page.waitForSelector('#save:enabled');
    assert.equal(await saved(), 'Yes');
    assert.equal((await page.evaluate<string>('written')).trimEnd().split('\r\n').length - 1, await samples(page));
  });

  void t.test('INV-041: a download that the browser has no space for did not start', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 500);
    await stop(page);
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    // Chrome makes a blob that is too large, and refuses only to read it.
    await page.evaluate(() => {
      const { arrayBuffer } = Blob.prototype;
      Blob.prototype.arrayBuffer = () => {
        Blob.prototype.arrayBuffer = arrayBuffer;
        return Promise.reject(new DOMException('no space', 'NotReadableError'));
      };
    });
    await page.click('#save');
    await page.waitForSelector('#toast:visible');
    assert.match(await page.locator('#toast').innerText(), /no space.*not saved, and it is still here/);
    assert.equal((await facts(page)).Saved, 'No');
    assert.deepEqual(downloads, []);

    const download = page.waitForEvent('download');
    await page.click('#save');
    await download;
    await page.waitForSelector('#save:enabled');
    assert.equal((await facts(page)).Saved, 'Download started');
  });

  void t.test('INV-039: a tab behind another one saves as fast as the tab in front', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 6000);
    await stop(page);
    // No test can hide a tab. A browser lets the timers of a hidden one wait for up to a minute.
    await page.evaluate(() => {
      const start = window.setTimeout;
      window.setTimeout = ((run: () => void, ms = 0) => start(run, Math.max(ms, 60_000))) as typeof setTimeout;
      let now = performance.now();
      performance.now = () => (now += 20); // the file takes long enough for a pause after each part
    });
    const download = page.waitForEvent('download', { timeout: 10_000 });
    await page.click('#save');
    await download;
  });

  void t.test('the person leaves the demo and starts it again', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 300);
    await page.click('#leave');
    await page.waitForSelector('#demo:visible');
    assert.ok(await page.locator('#board').isHidden());
    await page.click('#demo');
    await recorded(page, 300);
  });

  void t.test('the strips on the start page move as one piece, and do not change their shape', async (t) => {
    const page = await open(t, { init: 'window.waiting = []; window.requestAnimationFrame = (draw) => waiting.push(draw);' });
    const changed = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('#backdrop')!;
      const { width, height } = canvas.getBoundingClientRect();
      // A tenth of a second apart, the strips are 17 pixels apart.
      const [before, after] = [1000, 1100].map((now) => {
        const { waiting } = window as unknown as { waiting: FrameRequestCallback[] };
        for (const draw of waiting.splice(0)) draw(now);
        return canvas.getContext('2d')!.getImageData(0, 0, Math.round(width), Math.round(height));
      });
      let [ink, different] = [0, 0];
      for (let y = 0; y < before.height; y++) {
        for (let x = 40; x < before.width - 40; x++) {
          const one = before.data[(y * before.width + x) * 4 + 3];
          const other = after.data[(y * before.width + x - 17) * 4 + 3];
          ink += Math.max(one, other);
          different += Math.abs(one - other);
        }
      }
      return different / ink;
    });
    assert.ok(changed < 0.02, `${Math.round(changed * 100)}% of the lines changed`);
  });

  void t.test('a phone shows the page without a sideways scroll, with nothing on top of something else', async (t) => {
    const page = await openDemo(t, { viewport: { width: 360, height: 740 } });
    await recorded(page, 300);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await page.setViewportSize({ width: 320, height: 640 });
    // Each text has its own place. The labels of the inputs are the closest to each other.
    const onTop = await page.evaluate(() => {
      const texts = [...document.querySelectorAll('#simulated, .bar-end button, .pin span, .bank-all button')].map((one) => [one.textContent, one.getBoundingClientRect()] as const);
      return texts.flatMap(([name, a], i) => texts.slice(i + 1)
        .filter(([, b]) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(([other]) => `${name} on ${other}`));
    });
    assert.deepEqual(onTop, []);
  });

  void t.test('INV-084: a phone shows the strips or the inputs, and the buttons stay in view', async (t) => {
    for (const [width, height] of [[360, 780], [393, 659], [320, 568], [734, 343], [844, 340], [320, 480], [540, 320], [748, 241]]) { // the last one is a Galaxy A16 on its side
      const page = await openDemo(t, { viewport: { width, height }, touch: true });
      const what = `${width} x ${height}`;
      /** The controls that a person cannot reach without scrolling, or that lie on each other. */
      const hidden = (): Promise<string[]> => page.evaluate(() => {
        const parts = [...document.querySelectorAll('.stage, #facts, #run, #rate, #inputs, #save, #leave, #simulated, .segments label')]
          .filter((one) => one.getClientRects().length > 0).map((one) => [one.id || one.textContent || one.className, one.getBoundingClientRect()] as const);
        return [
          ...parts.filter(([, box]) => box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight).map(([name]) => `${name} is outside`),
          ...parts.flatMap(([name, a], i) => parts.slice(i + 1)
            .filter(([, b]) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5).map(([other]) => `${name} on ${other}`)),
        ];
      });
      const lastStrip = (): Promise<boolean> => page.evaluate(() =>
        document.querySelector('.line')!.getBoundingClientRect().bottom <= document.querySelector('#strips')!.getBoundingClientRect().bottom + 1);
      await recorded(page, 300);
      assert.deepEqual([await hidden(), height === 480 || await lastStrip(), await page.isVisible('#terminals')], [[], true, false], what); // on the lowest one, the strips scroll
      assert.equal(await page.innerText('#inputs'), 'Inputs (5)');
      await page.tap('#inputs');
      assert.deepEqual([await hidden(), await page.isVisible('#plot'), await page.getAttribute('#inputs', 'aria-expanded')], [[], false, 'true'], what);
      const before = await samples(page);
      await recorded(page, before + 300); // it goes on behind the inputs
      await page.tap('#run');
      await page.waitForSelector('#save:enabled');
      const smallest = await page.locator('.pin').evaluateAll((pins) => Math.min(...pins.map((pin) => pin.getBoundingClientRect().height)));
      assert.ok(smallest >= 40, `${what}: ${smallest}`);
      await page.tap('#digital .pin >> nth=15');
      await page.waitForFunction(() => document.querySelector('#inputs')!.textContent === 'Show signals');
      await highestRate(page, /Hz/);
      await page.tap('#run');
      await strips(page, 6);
      assert.deepEqual([await page.isVisible('#plot'), await page.isVisible('#terminals')], [true, false], what);
    }
  });

  void t.test('INV-084: a phone that lost its board has room for the button to connect again', async (t) => {
    const page = await openWithBoard(t, {}, { viewport: { width: 320, height: 568 }, touch: true });
    await connect(page);
    await page.tap('#run');
    await recorded(page, 100);
    await onBoard(page, (port) => port.unplug());
    await page.waitForSelector('#again:visible');
    const [again, inputs] = [(await page.locator('#again').boundingBox())!, (await page.locator('#inputs').boundingBox())!];
    assert.ok(again.x >= 0 && again.x + again.width <= inputs.x && inputs.y + inputs.height <= 568, JSON.stringify([again, inputs]));
    assert.equal(await page.isVisible('#rate'), false);
  });

  void t.test('INV-085: a tap puts the reading line there, a second one removes it', async (t) => {
    const page = await openDemo(t, { viewport: { width: 360, height: 780 }, touch: true });
    await recorded(page, 1500);
    await stop(page);
    const box = (await page.locator('#plot').boundingBox())!;
    const range = (text: RegExp): Promise<unknown> => page.locator('#gutter .range').first().filter({ hasText: text }).waitFor({ state: 'attached' });
    await page.touchscreen.tap(box.x + box.width - 40, box.y + 60);
    await range(/^\d\.\d{3} to \d\.\d{3}$/);
    await page.waitForFunction(() => / seconds\. AI0 /.test(document.querySelector('#reading')!.textContent!));
    await page.touchscreen.tap(box.x + box.width - 45, box.y + 200);
    await range(/^$/);
    await page.waitForFunction(() => document.querySelector('#reading')!.textContent === '');
  });

  void t.test('INV-085: a second finger neither moves the window nor the reading line', async (t) => {
    const page = await openDemo(t, { viewport: { width: 360, height: 780 }, touch: true });
    await recorded(page, 7000);
    const box = (await page.locator('#plot').boundingBox())!;
    const fingers = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: number[]): Promise<unknown> => fingers.send(
      'Input.dispatchTouchEvent', { type, touchPoints: at.map((x, id) => ({ id, x: box.x + x, y: box.y + 60 })) },
    );
    await touch('touchStart', 200);
    await touch('touchStart', 200, 20);
    await touch('touchMove', 201, 20);
    await touch('touchMove', 202, 60);
    assert.equal(await page.isVisible('#live'), false);
    // The second finger leaves. The first one still drags, from where it began.
    await touch('touchMove', 250);
    await page.waitForSelector('#live:visible');
    await touch('touchEnd');
    assert.equal(await page.locator('#gutter .range').first().textContent(), '');
  }, engine !== 'chrome' && 'Playwright moves two fingers only through the tools of Chrome');

  void t.test('INV-084: the way back to live and a message cover no control and no signal', async (t) => {
    for (const viewport of [{ width: 384, height: 636 }, { width: 748, height: 241 }]) {
      const page = await openDemo(t, { viewport, touch: true });
      await page.click('#span label:first-of-type'); // a window of one second, so that there is something to go back to
      await recorded(page, 2500);
      const box = (await page.locator('#plot').boundingBox())!;
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 120, box.y + 40, { steps: 3 });
      await page.mouse.up();
      await page.waitForSelector('#live:visible');
      const live = (await page.locator('#live').boundingBox())!;
      const strips = (await page.locator('#strips').boundingBox())!;
      assert.ok(live.y >= strips.y + strips.height - 1, JSON.stringify([live, strips]));
      await page.tap('#live');
      await page.waitForSelector('#live', { state: 'hidden' });
      await stop(page);
      await Promise.all([page.waitForEvent('download'), page.tap('#save')]);
      const toast = (await page.locator('#toast:visible').boundingBox())!;
      const controls = (await page.locator('#save').boundingBox())!;
      assert.ok(toast.y >= controls.y + controls.height && toast.x >= 0 && toast.x + toast.width <= viewport.width, JSON.stringify(toast));
      await page.tap('#leave');
      await page.waitForSelector('#welcome:visible');
      assert.equal(await page.isVisible('#toast'), false);
    }
  });

  void t.test('INV-086: Android gets the demo first, and says where a board works', async (t) => {
    const page = await openWithBoard(t, {}, { system: 'Linux; Android 10; K', viewport: { width: 360, height: 740 } });
    assert.deepEqual(await page.locator('.choices button').allInnerTexts(), ['Start the demo', 'Connect a board']);
    assert.match(await page.innerText('#hint'), /^Most Android phones do not show USB boards to the browser\./);
    assert.equal(await page.locator('.primary:visible').innerText(), 'Start the demo');
    await connect(page); // a phone that has the board in its list can use it
    assert.equal(await page.isVisible('#terminals'), true);
  });

  void t.test('the high-contrast colours of the system still show the trace and what is chosen', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 1500);
    await page.emulateMedia({ forcedColors: 'active' });
    await page.waitForFunction(() => { // three colours at least: the paper, the labels and the trace
      const plot = document.querySelector<HTMLCanvasElement>('#plot')!;
      const { data } = plot.getContext('2d')!.getImageData(plot.width / 2, 0, plot.width / 2, plot.height);
      const counts = new Map<number, number>();
      for (let i = 0; i < data.length; i += 4) {
        const colour = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        counts.set(colour, (counts.get(colour) ?? 0) + 1);
      }
      return [...counts.values()].filter((count) => count > 300).length >= 3;
    });
    const fill = (selector: string): Promise<string> => page.locator(selector).first().evaluate((one) => getComputedStyle(one).backgroundColor);
    assert.notEqual(await fill('.pin:has(:checked) i'), await fill('.pin:not(:has(:checked)) i'));
    assert.notEqual(await fill('.segments :checked + span'), await fill('.segments :not(:checked) + span'));
  });

  // --- a board on USB ---
  void t.test('INV-004, INV-005, INV-043: connect a board, record, save and disconnect', async (t) => {
    const page = await openWithBoard(t, { mask: 0b101, digitalPort: true });
    const before = await onBoard(page, (port) => port.board.settings);
    await connect(page);
    assert.equal(await page.locator('#board').innerText().then((text) => text.replace(/\s+/g, ' ')), 'Nyquist 1 On USB · Firmware 3.10.0 · 000001');
    assert.deepEqual([await checked(page, 'analog'), await checked(page, 'digital')], [2, 0]);
    await page.selectOption('#rate', '1000');
    await page.click('#run');
    await recorded(page, 500);
    await stop(page);
    assert.equal((await facts(page)).Lost, 'None');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.match(download.suggestedFilename(), /^daqifi-(?!simulated)/);
    const text = await readFile((await download.path())!, 'utf8');
    assert.match(text, /^time_s,AI0 \(V\),AI2 \(V\)\r\n/);
    // The browser does not say if a download was completed, so the page asks.
    await page.click('#leave');
    assert.equal((await dialog(page)).title, 'Is the file complete?');
    await answer(page, 'Disconnect and discard');
    await page.waitForSelector('#welcome:visible');
    assert.equal(await page.locator('#board').isVisible(), false);
    assert.deepEqual(await onBoard(page, (port) => port.board.settings), before);
    assert.equal(await onBoard(page, (port) => port.isOpen), false);
  });

  void t.test('INV-021, INV-042: an unsaved recording is lost only with permission', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.click('#run');
    await recorded(page, 50);
    // While it runs, too.
    await page.click('#leave');
    assert.deepEqual((await dialog(page)).answers, ['Go back', 'Disconnect and discard']);
    assert.match(await page.locator('#dialog-text').innerText(), /go back and select Stop, and then Save CSV\.$/);
    await page.keyboard.press('Escape');
    const count = await samples(page);
    await recorded(page, count + 50);
    await stop(page);
    const kept = await samples(page);
    await page.click('#run');
    assert.deepEqual((await dialog(page)).answers, ['Go back', 'Replace the recording']);
    await answer(page, 'Go back');
    assert.equal(await samples(page), kept);
    const asked = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    const question = await asked;
    assert.equal(question.type(), 'beforeunload');
    await question.dismiss();
    await page.click('#run');
    await answer(page, 'Replace the recording');
    await page.waitForSelector('#run.running');
    await page.waitForFunction((old) => {
      const item = [...document.querySelectorAll('#facts div')].find((one) => one.firstElementChild!.textContent === 'Samples');
      return Number(item!.lastElementChild!.textContent!.replaceAll(',', '')) < old;
    }, kept);
  });

  void t.test('INV-009, INV-012: a recording to the SD card stops only with permission', async (t) => {
    const page = await openWithBoard(t, { stream: 'sd', sdLogging: true });
    await page.click('#connect');
    assert.deepEqual(await dialog(page), {
      title: 'This board is recording to its SD card', answers: ['Leave it alone', 'Stop the recording and connect'],
    });
    await answer(page, 'Leave it alone');
    await page.waitForSelector('#connect:enabled');
    assert.deepEqual(await onBoard(page, (port) => [port.board.streaming, port.isOpen]), [true, false]);
    await page.click('#connect');
    await dialog(page);
    await answer(page, 'Stop the recording and connect');
    await page.waitForSelector('#run:visible');
    assert.equal(await onBoard(page, (port) => port.board.streaming), false);
    // INV-054
    await page.click('#leave');
    await page.waitForSelector('#dialog[open]');
    assert.match(await page.locator('#dialog-text').innerText(), /SD card was on before\. It is off now/);
    await answer(page, 'Close');
  });

  void t.test('INV-045, INV-046, INV-047: the cable comes loose', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.click('#analog .pin:nth-child(3)');
    await page.click('#digital .pin:nth-child(2)');
    await highestRate(page, /Hz/);
    const chosen = [await checked(page, 'analog'), await checked(page, 'digital')];
    assert.deepEqual(chosen, [2, 1]);
    await page.click('#run');
    await recorded(page, 50);
    await onBoard(page, (port) => port.unplug());
    await page.waitForSelector('#again:visible');
    const kept = await samples(page);
    assert.ok(kept >= 50);
    assert.equal(await page.locator('#board-name').innerText(), 'No board connected');
    assert.equal(await note(page), 'Plug the board in, then select Connect again.');
    assert.equal(await page.locator('body').innerText().then((text) => text.split('unplugged').length - 1), 1);
    assert.match((await facts(page)).Lost, /no count from the board/);
    assert.equal(await page.locator('#save').isEnabled(), true);
    await page.click('#again');
    await page.waitForSelector('#run:visible');
    assert.equal(await samples(page), kept, 'the old recording stays until the next one');
    await highestRate(page, /Hz/);
    assert.deepEqual([await checked(page, 'analog'), await checked(page, 'digital')], chosen, 'the inputs are the ones from before');
    assert.equal(await page.locator('#board-name').innerText(), 'Nyquist 1');
    await highestRate(page, /Hz/);
    await page.click('#run');
    await answer(page, 'Go back');
    assert.equal(await samples(page), kept);
    // Nothing of it is left after the person lets it go.
    await page.click('#leave');
    await answer(page, 'Disconnect and discard');
    await connect(page);
    assert.deepEqual([await page.locator('#ended').isVisible(), await page.locator('#facts div').count()], [false, 0]);
    assert.deepEqual([await page.locator('#plot').isVisible(), await page.locator('#gutter').isVisible()], [false, false]);
    assert.equal(await page.locator('#empty').innerText(), 'Choose the inputs and a rate, then press Start.');
  });

  void t.test('INV-034, INV-044: a board that hangs at the stop leaves a recording to save, and a port that is free', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.click('#run');
    await recorded(page, 50);
    await onBoard(page, (port) => { port.stuck = true; });
    await stop(page);
    assert.match(await note(page), /can still be streaming/);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.ok(await download.path());
    await page.click('#leave');
    await answer(page, 'Disconnect and discard');
    await page.waitForFunction(() => /earlier settings/.test(document.querySelector('#dialog-text')!.textContent!));
    assert.equal(await onBoard(page, (port) => port.isOpen), false);
  });

  void t.test('INV-044, INV-054: a connection that fails half way says what is different on the board', async (t) => {
    const page = await openWithBoard(t, { sdLogging: true });
    await onBoard(page, (port) => {
      const receive = port.board.receive.bind(port.board);
      port.board.receive = (data) => { if (!new TextDecoder().decode(data).includes('FORmat 0')) receive(data); else port.board.receive(new TextEncoder().encode('BAD\r\n')); };
    });
    await page.click('#connect');
    await dialog(page);
    assert.match(await page.locator('#dialog-text').innerText(), /SD card was on before\. It is off now/);
    assert.match(await page.locator('#toast').innerText(), /refused SYSTem:STReam:FORmat 0/);
    await answer(page, 'Close');
    await page.waitForSelector('#connect:enabled');
  });

  void t.test('INV-012: a stream that does not stop is not asked about for ever', async (t) => {
    const page = await openWithBoard(t, { stream: 'wifi' });
    await onBoard(page, ({ board }) => {
      const receive = board.receive.bind(board);
      board.receive = (bytes) => void (new TextDecoder().decode(bytes).includes('StopStreamData') || receive(bytes));
    });
    await page.click('#connect');
    await answer(page, 'Stop the stream and connect');
    await page.waitForSelector('#toast:visible', { timeout: 30_000 });
    assert.match(await page.locator('#toast').innerText(), /did not stop its stream\. Unplug it/);
    assert.equal(await page.locator('#dialog[open]').count(), 0);
  });

  void t.test('INV-009, INV-012: a stream over WiFi stops only with permission', async (t) => {
    const page = await openWithBoard(t, { stream: 'wifi' });
    await page.click('#connect');
    assert.deepEqual(await dialog(page), { title: 'This board is streaming over WiFi', answers: ['Leave it alone', 'Stop the stream and connect'] });
    await page.keyboard.press('Escape'); // the same as the first answer
    await page.waitForSelector('#connect:enabled');
    assert.deepEqual(await onBoard(page, (port) => [port.board.streaming, port.isOpen]), [true, false]);
    await page.click('#connect');
    await dialog(page);
    await answer(page, 'Stop the stream and connect');
    await page.waitForSelector('#run:visible');
    assert.equal(await onBoard(page, (port) => port.board.streaming), false);
  });

  void t.test('INV-017, INV-022, INV-059: a new choice lowers the rate, and leaves the recording on the screen as it is', async (t) => {
    const page = await openWithBoard(t, { outputs: 1 << 3, owned: 1 << 7 });
    await connect(page);
    assert.equal(await page.locator('#demo').isVisible(), false);
    assert.deepEqual(await page.locator('#digital input:disabled').count(), 2);
    assert.equal(await page.locator('#digital input').nth(3).isDisabled(), true);
    assert.deepEqual(await page.locator('#reasons li').allInnerTexts(), ['DIO3: set as an output', 'DIO7: in use on the board']);
    const fastest = (await page.locator('#rate option').last().getAttribute('value'))!;
    await page.selectOption('#rate', fastest);
    await page.click('#run');
    await recorded(page, 500);
    await stop(page);
    const [names, before] = [await page.locator('#gutter b').allInnerTexts(), await facts(page)];
    await page.click('[aria-label="All analog inputs"]');
    await highestRate(page, '4,921 Hz (maximum)');
    assert.deepEqual([Number(fastest) > 4921, await page.locator('#rate').inputValue()], [true, '4921']);
    assert.deepEqual([await page.locator('#gutter b').allInnerTexts(), await facts(page)], [names, before]);
  });

  void t.test('INV-046, INV-047: a board that is unplugged after a refused start can be connected again, and the recording stays', async (t) => {
    const page = await openWithBoard(t);
    await connect(page);
    await page.click('#run');
    await recorded(page, 100);
    await stop(page);
    const before = await facts(page);
    await onBoard(page, (port) => {
      const receive = port.board.receive.bind(port.board);
      let refused = false;
      // The last question gets no answer. The board goes at the first command after that.
      port.board.receive = (data) => {
        const text = new TextDecoder().decode(data);
        if (refused) port.unplug();
        else if (/StreamData\?.*DC\?/.test(text)) refused = true;
        else receive(data);
      };
    });
    await page.click('#run');
    await dialog(page);
    await page.locator('#dialog-answers button').last().click();
    await page.waitForSelector('#again:visible:enabled');
    assert.equal(await page.locator('#run').isVisible(), false);
    assert.match(await note(page), /unplugged.*Connect again/s);
    assert.deepEqual(await facts(page), before);
  });

  void t.test('a person who uses only the keyboard connects, records, reads values, saves and disconnects', async (t) => {
    const next = await keyToNextControl();
    if (engine !== 'webkit') assert.equal(next, 'Tab');
    const page = await openWithBoard(t);
    /** Goes on with that key until the control with this name has the focus. */
    const tabTo = async (name: string): Promise<void> => {
      for (let i = 0; i < 60; i++) {
        const now = await page.evaluate(() => {
          const { activeElement: active } = document;
          return active?.getAttribute('aria-label') ?? (active?.closest('label') ?? active)?.textContent ?? '';
        });
        if (now.startsWith(name)) return;
        await page.keyboard.press(next);
      }
      assert.fail(`${next} does not reach ${name}`);
    };
    const focus = (): Promise<string> => page.evaluate(() => document.activeElement!.id);
    await tabTo('Connect a board');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#run:visible');
    await page.waitForFunction(() => document.activeElement?.id === 'run'); // and not the top of the page
    await highestRate(page, /Hz/);
    await tabTo('AI1');
    await page.keyboard.press('Space');
    await tabTo('DIO0');
    await page.keyboard.press('Space');
    await highestRate(page, /Hz/);
    await page.keyboard.press(next === 'Tab' ? 'Shift+Tab' : 'Alt+Shift+Tab');
    await page.locator('#run').focus();
    await page.keyboard.press('Enter');
    await recorded(page, 500);
    assert.equal(await focus(), 'run');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#save:enabled');
    assert.equal(await focus(), 'run');
    await tabTo('Signals.');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => /^[\d.]+ seconds\. AI0 [\d.]+ volts, AI1 [\d.]+ volts, DIO0 (High|Low)\.$/.test(document.querySelector('#reading')!.textContent!));
    await tabTo('Save CSV');
    const download = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    await download;
    await page.waitForSelector('#save:enabled');
    await page.waitForFunction(() => document.activeElement?.id === 'save');
    await tabTo('Disconnect');
    await page.keyboard.press('Enter');
    await dialog(page); // the browser does not say what became of the download
    await page.keyboard.press(next);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#connect:enabled');
    await page.waitForFunction(() => document.activeElement?.id === 'connect');
  });

  void t.test('a screen reader gets a name for each control, and is not flooded by the values', async (t) => {
    const page = await openDemo(t);
    await recorded(page, 100);
    for (const [role, name] of [
      ['button', 'Stop'], ['button', 'Save CSV'], ['button', 'Leave demo'], ['combobox', 'Rate'], ['radiogroup', 'Time shown'], ['radiogroup', 'Volts'],
      ['radio', '10 s'], ['radio', 'Fit'], ['checkbox', 'AI0'], ['checkbox', 'DIO15'], ['button', 'All analog inputs'], ['button', 'No digital inputs'],
      ['group', 'Inputs'], ['toolbar', 'Recording'], ['application', /^Signals\. The left and right arrow keys/],
    ] as const) assert.equal(await page.getByRole(role, { name, exact: true }).count(), 1, `${role} ${name}`);
    assert.equal(await page.locator('output:not([aria-live="off"])').count(), 0);
    // These speak by themselves, so nothing in them may change while a recording runs.
    await page.evaluate(() => {
      const spoken = document.querySelectorAll('[role="status"], [role="alert"], [aria-live="polite"]');
      Object.assign(window, { changes: 0 });
      const observer = new MutationObserver((found) => void ((window as unknown as { changes: number }).changes += found.length));
      for (const one of spoken) observer.observe(one, { childList: true, characterData: true, subtree: true });
    });
    await recorded(page, 2500);
    assert.equal(await page.evaluate('changes'), 0);
    await stop(page);
    assert.ok(await page.evaluate<number>('changes') > 0); // the notes come back
  });

  void t.test('a window of 320 pixels, as with a zoom of 400 %, shows everything without a sideways scroll', async (t) => {
    const page = await openWithBoard(t, { outputs: 1 << 3 }, { viewport: { width: 320, height: 256 } });
    const tooWide = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((one) => one.getClientRects().length > 0 && !one.closest('.hidden, svg') && one.getBoundingClientRect().right > innerWidth + 1)
      .map((one) => `${one.tagName}#${one.id}.${one.className} ${Math.round(one.getBoundingClientRect().right)}`));
    assert.deepEqual([await tooWide(), await page.evaluate(() => document.documentElement.scrollWidth)], [[], 320]);
    // The button that gets the focus is in view, also when the person had to scroll to the one before.
    await page.locator('#connect').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => {
      const { top, bottom } = document.activeElement!.getBoundingClientRect();
      return document.activeElement!.id === 'run' && top >= 0 && bottom <= innerHeight;
    });
    await highestRate(page, /Hz/);
    await page.click('#run');
    await recorded(page, 100);
    assert.deepEqual([await tooWide(), await page.evaluate(() => document.documentElement.scrollWidth)], [[], 320]);
    await stop(page);
    await page.click('#leave');
    await dialog(page);
    assert.deepEqual(await tooWide(), []);
  });

  void t.test('INV-012, INV-013: each refusal has its own text, and a closed prompt has none', async (t) => {
    for (const [setup, title, link] of [
      [{ prompt: 'blocked' }, 'A setting of this browser blocks USB devices', /^https:\/\/chromeenterprise\.google\//],
      [{ heldByAnotherProgram: true }, 'Another program uses this board', null],
      [{ model: 'Nq3' }, 'This board is a Nyquist 3', /^https:\/\/daqifi\.com\//],
      [{ firmware: '3.4.4', reportsRates: false }, 'The firmware of this board is too old', /^https:\/\/daqifi\.com\//],
    ] as const) {
      const page = await openWithBoard(t, setup);
      await page.click('#connect');
      assert.equal((await dialog(page)).title, title);
      if (link) assert.match((await page.locator('#dialog-link').getAttribute('href'))!, link);
      else assert.equal(await page.locator('#dialog-link').isVisible(), false);
      await answer(page, 'Close');
      await page.waitForSelector('#connect:enabled');
    }
    const page = await openWithBoard(t, { prompt: 'cancel' });
    await page.click('#connect');
    await page.waitForSelector('#connect:disabled');
    await page.waitForSelector('#connect:enabled');
    assert.deepEqual([await page.locator('#dialog').isVisible(), await page.locator('#toast').isVisible()], [false, false]);
  });

  void t.test('INV-083: on Linux, a closed prompt changes the hint to the access that Chromium needs, and nothing else', async (t) => {
    const LINUX = 'X11; Linux x86_64';
    const HINT = 'No board here? The demo runs a simulated one on this page.';
    const HELP = 'No board in the list? If Chromium is a snap, run sudo snap connect chromium:raw-usb and start it again. This gives Chromium access to all USB devices.';
    const hint = (page: Page): Promise<string | null> => page.locator('#hint').textContent();
    const closePrompt = async (page: Page, button: string): Promise<void> => {
      await page.click(button);
      await page.waitForSelector(`${button}:disabled`);
      await page.waitForSelector(`${button}:enabled`);
      assert.deepEqual([await page.locator('#dialog').isVisible(), await page.locator('#toast').isVisible()], [false, false]);
    };
    for (const [system, after] of [
      [LINUX, HELP], ['Macintosh; Intel Mac OS X 10_15_7', HINT], ['Windows NT 10.0; Win64; x64', HINT], ['X11; CrOS x86_64 14541.0.0', HINT],
    ] as const) {
      const page = await openWithBoard(t, { prompt: 'cancel' }, { system });
      assert.equal(await hint(page), HINT);
      await closePrompt(page, '#connect');
      assert.equal(await hint(page), after, system);
    }

    const blocked = await openWithBoard(t, { prompt: 'blocked' }, { system: LINUX });
    await blocked.click('#connect');
    assert.equal((await dialog(blocked)).title, 'A setting of this browser blocks USB devices');
    await answer(blocked, 'Close');
    assert.equal(await hint(blocked), HINT);

    // The prompt that closes can also be the one of Connect again, with a recording that is not saved.
    const page = await openWithBoard(t, {}, { system: LINUX });
    await connect(page);
    await page.click('#run');
    await recorded(page, 100);
    await onBoard(page, (port) => port.unplug());
    await page.waitForSelector('#again:visible');
    const kept = await samples(page);
    await page.evaluate(() => {
      (navigator as unknown as { serial: { requestPort(): Promise<never> } }).serial.requestPort = async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        throw new DOMException('No port selected by the user.', 'NotFoundError');
      };
    });
    await closePrompt(page, '#again');
    assert.deepEqual([await samples(page), (await facts(page)).Saved, await page.locator('#save').isEnabled()], [kept, 'No', true]);
    assert.equal(await note(page), 'Plug the board in, then select Connect again.');
  });

  void t.test('INV-040: the page works behind the headers of the host, and no other page can show it', async (t) => {
    const server = spawn(process.execPath, ['serve.mjs'], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => server.kill());
    const own = String((await once(server.stdout, 'data'))[0]).trim();
    const page = await openWithBoard(t, {}, { allowed: /frame-ancestors/i });
    await page.goto(own);
    await connect(page);
    await page.click('#run');
    await recorded(page, 100);
    await stop(page);
    page.once('dialog', (question) => void question.accept()); // the recording is not saved
    await page.goto(own);
    await page.click('#demo'); // its simulated board runs in a worker
    await recorded(page, 100);
    // Another address that shows a frame: without our header the page would be in it.
    const other = createServer((request, response) => {
      const inner = request.url === '/own';
      response.writeHead(200, { 'content-type': 'text/html' }).end(inner ? '<p id="own">' : `<iframe src="/own"></iframe><iframe src="${own}"></iframe>`);
    }).listen(0, '127.0.0.1');
    await once(other, 'listening');
    t.after(() => other.close());
    page.once('dialog', (question) => void question.accept());
    await page.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
    await page.frameLocator('iframe').first().locator('#own').waitFor({ state: 'attached' });
    // Firefox gives no answer at all from a frame that it blocks.
    await assert.rejects(page.frameLocator('iframe').last().locator('#demo').waitFor({ state: 'attached', timeout: 2000 }), /Timeout/);
  });

  void t.test('INV-042: a recording that is discarded leaves the memory', async (t) => {
    const page = await openDemo(t);
    const devtools = await page.context().newCDPSession(page);
    const kept = async (): Promise<number> => {
      await devtools.send('HeapProfiler.collectGarbage');
      const { backingStorageSize } = await devtools.send('Runtime.getHeapUsage') as unknown as { backingStorageSize: number };
      return backingStorageSize / 2 ** 20;
    };
    await stop(page);
    await page.click('[aria-label="All analog inputs"]');
    await page.waitForFunction(() => document.querySelector<HTMLOptionElement>('#rate option:last-child')?.value === '4921');
    await page.selectOption('#rate', '4921');
    await page.click('#run');
    await recorded(page, 15_000);
    await stop(page);
    assert.ok(await kept() > 0.6, 'the samples are there');
    await page.click('#leave');
    await page.waitForSelector('#welcome:visible');
    assert.ok(await kept() < 0.3, `${await kept()} MB`);
  }, engine !== 'chrome' && 'only Chrome tells its memory');

  void t.test('INV-013: without Web Serial, or without a secure address, the start page says what to do', async (t) => {
    const missing = await open(t, { init: 'delete Navigator.prototype.serial;' });
    assert.equal(await missing.locator('#connect').isVisible(), false);
    assert.match(await missing.locator('#hint').innerText(), /Chrome or Edge on a computer/);
    assert.equal(await missing.locator('#demo').isEnabled(), true);
    const insecure = await open(t);
    const body = await readFile(new URL(url), 'utf8');
    await insecure.route('http://plain.example/', (route) => route.fulfill({ contentType: 'text/html', body }));
    await insecure.goto('http://plain.example/');
    assert.match(await insecure.locator('#hint').innerText(), /secure address/);
    assert.equal(await insecure.locator('#hint a').getAttribute('href'), 'https://live.daqifi.com');
  });
});
