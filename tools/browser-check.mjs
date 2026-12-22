/**
 * browser-check.mjs - loads the extension into a real Chrome and checks that
 * it counts time, exports it, fills an "Ask Gemini" box without sending,
 * and stops counting when Chrome is not in front.
 *
 * The unit tests (npm test) use a fake Chrome. This script is the check
 * against the real one. It starts the Chrome installed on this computer
 * with a fresh temporary profile (your own Chrome profile is not touched)
 * and drives it with the puppeteer-core library.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 *
 * @usage
 *   npm install --no-save puppeteer-core     (once; not a dependency of the extension)
 *   node tools/browser-check.mjs             headless checks, about 10 seconds
 *   node tools/browser-check.mjs --focus     also opens a visible Chrome window and
 *                                            brings Finder to the front for a few
 *                                            seconds (macOS only), to check that
 *                                            background time is not counted
 * @env CHROME_PATH - path of the Chrome program, if it is not in the usual macOS place
 * @exit 0 when every check passes, 1 otherwise
 */

import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import puppeteer from 'puppeteer-core';

import { fillAskBox } from '../src/lib/gemini.js';

/** Folder of the extension: the parent of this tools/ folder. */
const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The Chrome program to start. */
const CHROME_PATH = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/**
 * Wait.
 * @param {number} ms - milliseconds to wait
 * @returns {Promise<void>}
 */
function wait(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/**
 * Start Chrome with the extension loaded.
 * @param {boolean} headless - true for no visible window
 * @returns {Promise<{browser: object, worker: object, extensionId: string}>}
 *   the browser, the extension's background script, and the extension's id
 */
async function launch(headless) {
  const browser = await puppeteer.launch({
    headless,
    executablePath: CHROME_PATH,
    // Branded Chrome no longer accepts --load-extension; this option loads
    // the folder through the debugging connection instead, which needs pipe.
    enableExtensions: [EXTENSION_DIR],
    pipe: true,
    args: ['--window-size=600,500'],
  });
  const target = await browser.waitForTarget((candidate) => candidate.type() === 'service_worker', { timeout: 15000 });
  return { browser, worker: await target.worker(), extensionId: new URL(target.url()).host };
}

/**
 * Read today's total from the extension's storage.
 * @param {object} worker - the extension's background script
 * @returns {Promise<number>} active milliseconds over all stored days
 */
function storedTotal(worker) {
  return worker.evaluate(async () => {
    const everything = await chrome.storage.local.get(null);
    return Object.entries(everything)
      .filter(([key]) => key.startsWith('day:'))
      .reduce((sum, [, record]) => sum + record.totalMs, 0);
  });
}

/**
 * Headless checks: a page is counted, the export shows it without the
 * ?query part, and the popup and export page run without errors.
 * @param {number} port - port of the local test web server
 * @returns {Promise<void>}
 * @throws {AssertionError} when a check fails
 */
async function checkCountingAndExport(port) {
  const { browser, worker, extensionId } = await launch(true);
  const errors = [];
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/doc/1?secret=9`);
    await wait(6500); // longer than the 5-second minimum row length

    const report = await browser.newPage();
    report.on('pageerror', (error) => errors.push(`export page: ${error.message}`));
    await report.goto(`chrome-extension://${extensionId}/src/report.html`);
    await wait(1000);
    await report.click('[data-preset="today"]');
    await wait(500);
    const markdown = await report.$eval('#preview', (element) => element.value);
    assert.match(markdown, /Quarterly plan \\\| Test Docs/, 'export lists the test page by title');
    assert.match(markdown, /http:\/\/localhost:\d+\/doc\/1 \|/, 'export shows the address');
    assert.doesNotMatch(markdown, /secret=9/, 'export leaves out the ?query part by default');
    assert.match(markdown, /### Timeline/, 'export has a timeline');

    const popup = await browser.newPage();
    popup.on('pageerror', (error) => errors.push(`popup: ${error.message}`));
    await popup.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await wait(800);
    assert.notEqual(await popup.$eval('#total', (element) => element.textContent), '0s', 'popup shows a total');

    assert.ok((await storedTotal(worker)) >= 6000, 'at least 6 seconds were counted');
    assert.deepEqual(errors, [], 'no script errors on the extension pages');
    console.log('ok  counting, export and popup');
  } finally {
    await browser.close();
  }
}

/**
 * Visible-window check (macOS): time stops within a few seconds of another
 * app coming to the front.
 * @param {number} port - port of the local test web server
 * @returns {Promise<void>}
 * @throws {AssertionError} when a check fails
 */
async function checkBackgroundNotCounted(port) {
  const { browser, worker } = await launch(false);
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/`);
    await wait(3000);
    execSync('open -a Finder'); // Chrome is now in the background
    await wait(7000); // the extension notices within 5 seconds
    const atNotice = await storedTotal(worker);
    await wait(6000);
    const later = await storedTotal(worker);
    const why = await worker.evaluate(async () => (await chrome.storage.local.get('state')).state.why);
    assert.equal(why, 'background', 'tracker knows Chrome is in the background');
    assert.equal(later, atNotice, 'no time is added while Chrome is in the background');
    assert.ok(atNotice < 9000, 'time stopped within about 5 seconds of leaving Chrome');
    console.log('ok  background time is not counted');
  } finally {
    await browser.close();
  }
}

/**
 * Three stand-ins for a page with an "Ask Gemini" box, one per shape the
 * real box could have. Each counts form submits and Enter key presses in
 * window.sent, which must stay 0: the extension must never send.
 */
const ASK_PAGES = {
  // A plain text area.
  textarea: '<form><textarea aria-label="Ask Gemini"></textarea><button>Send</button></form>',
  // A rich text box inside a labelled wrapper, added one second after load.
  rich: '<form id="f"></form><script>setTimeout(() => { document.getElementById("f").innerHTML = \'<div aria-label="Ask Gemini"><div contenteditable="true"></div></div>\'; }, 1000);</script>',
  // A labelled button that opens an unlabelled box and puts the cursor in it.
  opener: '<form><button type="button" aria-label="Ask Gemini" onclick="if (!window.box) { window.box = document.createElement(\'textarea\'); this.after(window.box); window.box.focus(); }">Ask</button></form>',
};

/** Script added to every stand-in page to count anything that would send the text. */
const SEND_COUNTER = '<script>window.sent = 0; addEventListener("submit", (e) => { e.preventDefault(); window.sent += 1; }, true); addEventListener("keydown", (e) => { if (e.key === "Enter") window.sent += 1; }, true);</script>';

/**
 * Check, in a real Chrome page, that fillAskBox fills each shape of box,
 * keeps line breaks, sends nothing, and reports a page without a box.
 * @param {number} port - port of the local test web server
 * @returns {Promise<void>}
 * @throws {AssertionError} when a check fails
 */
async function checkAskBoxFilling(port) {
  const browser = await puppeteer.launch({ headless: true, executablePath: CHROME_PATH });
  const text = 'Make a sheet for 2026-12-07 to 2026-12-20.\n\n| Start | End |\n| 09:00 | 09:45 |';
  try {
    for (const name of Object.keys(ASK_PAGES)) {
      const page = await browser.newPage();
      await page.goto(`http://localhost:${port}/ask/${name}`);
      assert.equal(await page.evaluate(fillAskBox, text, 'Ask Gemini', 5000), 'filled', `${name}: reports filled`);
      const shown = await page.evaluate(() => {
        const box = document.querySelector('textarea, [contenteditable]');
        return (box.value ?? box.innerText).replace(/\n+/g, '\n');
      });
      assert.equal(shown.trim(), text.replace(/\n+/g, '\n'), `${name}: the box holds the text`);
      assert.equal(await page.evaluate(() => window.sent), 0, `${name}: nothing was sent`);
    }
    const empty = await browser.newPage();
    await empty.goto(`http://localhost:${port}/`);
    assert.equal(await empty.evaluate(fillAskBox, text, 'Ask Gemini', 1000), 'not-found', 'a page without the box is reported');
    console.log('ok  Ask Gemini box is filled and nothing is sent');
  } finally {
    await browser.close();
  }
}

const server = http.createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  const askPage = ASK_PAGES[request.url.replace('/ask/', '')];
  if (askPage) response.end(`<title>Ask page</title>${SEND_COUNTER}${askPage}`);
  else response.end('<title>Quarterly plan | Test Docs</title><h1>Plan</h1>');
}).listen(0);

try {
  const { port } = server.address();
  await checkCountingAndExport(port);
  await checkAskBoxFilling(port);
  if (process.argv.includes('--focus')) await checkBackgroundNotCounted(port);
  console.log('All browser checks passed.');
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  server.close();
}
