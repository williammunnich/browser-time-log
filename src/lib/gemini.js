/**
 * gemini.js - hands an export to the "Ask Gemini" box of a web page.
 *
 * Used by the "Open in Gemini" button on the export page. Three parts:
 *   - buildGeminiPrompt: the text to hand over (the request, then the
 *     Markdown time log). Pure function, tested in Node.
 *   - fillAskBox: runs INSIDE the Gemini page. It finds the element labelled
 *     "Ask Gemini" and puts the text in it.
 *   - openInGemini: opens the page in a new tab, waits for it to load and
 *     runs fillAskBox there.
 *
 * It never sends the prompt. Nothing here presses Enter or clicks a send
 * button: the user reads the text and sends it.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

/** The accessibility label of the box to fill, as it appears on the page. */
export const ASK_BOX_LABEL = 'Ask Gemini';

/** How long fillAskBox keeps looking for the box before giving up, in ms. */
export const FIND_TIMEOUT_MS = 30000;

/** How long openInGemini waits for the new tab to finish loading, in ms. */
export const LOAD_TIMEOUT_MS = 60000;

/**
 * Build the text for the Ask Gemini box.
 * @param {object} input
 * @param {string} input.instructions - the request to Gemini; "{from}" and
 *   "{to}" in it are replaced by the range's first and last day
 * @param {string} input.from - first day key of the range, "YYYY-MM-DD"
 * @param {string} input.to - last day key of the range, "YYYY-MM-DD"
 * @param {string} input.markdown - the Markdown export for that range
 * @returns {string} the request, a separator line, then the time log
 */
export function buildGeminiPrompt({ instructions, from, to, markdown }) {
  const request = String(instructions || '')
    .replaceAll('{from}', from)
    .replaceAll('{to}', to)
    .trim();
  return `${request}\n\n----- BROWSER TIME LOG -----\n\n${markdown.trim()}\n`;
}

/**
 * Turn a page address into the permission pattern Chrome needs to run a
 * script on that site.
 * @param {string} url - the page address, for example "https://drive.google.com/drive/ai"
 * @returns {string} for example "https://drive.google.com/*"
 * @throws {Error} if the address is not an http or https address
 */
export function originPattern(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Not a web address: ${url}`);
  }
  return `${parsed.origin}/*`;
}

/**
 * Runs inside the Gemini page: find the box labelled `label` and put `text`
 * in it. Does not send it.
 *
 * Must be self-contained: Chrome copies only this function's text into the
 * page, so it cannot use anything else from this file.
 *
 * The page builds itself after loading, so the box may not exist yet; this
 * looks again every 300 ms until `timeoutMs` has passed. The labelled
 * element can be the text box itself, a wrapper around it, or a button that
 * opens it. All three are handled.
 *
 * @param {string} text - the text to put in the box
 * @param {string} label - the box's aria-label
 * @param {number} timeoutMs - how long to keep looking
 * @returns {Promise<string>} "filled", or "not-found" if no box appeared in time
 */
export async function fillAskBox(text, label, timeoutMs) {
  /**
   * @param {Element|null} element - any element
   * @returns {boolean} whether text can be typed into it
   */
  const isEditable = (element) => Boolean(element) && (
    element.tagName === 'TEXTAREA'
    || (element.tagName === 'INPUT' && !['button', 'submit', 'checkbox', 'radio'].includes(element.type))
    || element.isContentEditable
  );

  /**
   * Find the element to type into, starting from the labelled elements.
   * @returns {Element|null} the text box, or null if there is none yet
   */
  const findBox = () => {
    const labelled = [...document.querySelectorAll(`[aria-label="${label}"]`)];
    for (const element of labelled) {
      if (isEditable(element)) return element;
    }
    for (const element of labelled) {
      const inner = element.querySelector('textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable=""]');
      if (isEditable(inner)) return inner;
    }
    return null;
  };

  const deadline = Date.now() + timeoutMs;
  let clickedOpener = false;
  let box = findBox();
  while (!box && Date.now() < deadline) {
    // A labelled element that is not a text box is probably the button that
    // opens the box. Click it once; clicking again could close it.
    const opener = document.querySelector(`[aria-label="${label}"]`);
    if (opener && !clickedOpener) {
      opener.click();
      clickedOpener = true;
    }
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    box = findBox();
    // After the click, the page may have put the cursor in a box that has no label of its own.
    if (!box && clickedOpener && isEditable(document.activeElement)) box = document.activeElement;
  }
  if (!box) return 'not-found';

  box.focus();
  if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
    // Pages built with React ignore a plain `box.value = ...`; going through
    // the browser's own setter and then sending an "input" event is what
    // makes the page notice the new text.
    const prototype = box.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    // For a rich text box, insertText acts like typing or pasting, so the
    // page's own editor sees it. Old command, but still the one that works.
    const inserted = document.execCommand('insertText', false, text);
    if (!inserted || !box.textContent) {
      box.textContent = text;
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }
  return 'filled';
}

/**
 * Wait until a tab has finished loading.
 * @param {object} chrome - the chrome API object
 * @param {number} tabId - the tab to wait for
 * @param {number} timeoutMs - give up after this long
 * @returns {Promise<void>} resolves when loaded, or when the time is up
 *   (fillAskBox then does its own waiting)
 */
function waitForTabLoad(chrome, tabId, timeoutMs) {
  return new Promise((resolve) => {
    /**
     * Stop listening and finish.
     * @returns {void}
     */
    function done() {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    }
    /**
     * @param {number} updatedTabId - the tab that changed
     * @param {object} changeInfo - what changed
     * @returns {void}
     */
    function onUpdated(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') done();
    }
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    // The tab may already have finished before the listener was added.
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') done(); }, done);
  });
}

/**
 * Open the Gemini page in a new tab and put the text in its Ask Gemini box.
 * The caller must already hold permission for the site (see originPattern).
 * @param {object} chrome - the chrome API object
 * @param {string} url - the page to open
 * @param {string} text - the text to put in the box
 * @returns {Promise<string>} "filled"; "not-found" if the box never appeared;
 *   "blocked" if Chrome refused to run the script (for example the page
 *   redirected to a sign-in page on another site)
 */
export async function openInGemini(chrome, url, text) {
  const tab = await chrome.tabs.create({ url });
  await waitForTabLoad(chrome, tab.id, LOAD_TIMEOUT_MS);
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillAskBox,
      args: [text, ASK_BOX_LABEL, FIND_TIMEOUT_MS],
    });
    return (results && results[0] && results[0].result) || 'not-found';
  } catch (error) {
    return 'blocked';
  }
}
