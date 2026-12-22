/**
 * fake-chrome.js - a small stand-in for Chrome's extension API, for the tests.
 *
 * It implements only the calls lib/store.js and lib/tracker.js make:
 * storage.local, idle.queryState, windows.getLastFocused and the badge
 * calls. Tests change `fake.world` to describe what the "user" is doing.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

/**
 * Make a fake chrome object.
 * @returns {object} an object shaped like `chrome`, plus:
 *   - world: { idle: "active"|"idle"|"locked", window: object|null }
 *     where window is what getLastFocused returns (null makes it throw,
 *     like Chrome does with no window open)
 *   - data: the Map behind storage.local
 *   - badge: { text, color } as last set
 */
export function makeFakeChrome() {
  const data = new Map();
  const fake = {
    world: { idle: 'active', window: null },
    data,
    badge: { text: '', color: '' },
    storage: {
      local: {
        /**
         * @param {string|string[]|null} keys - key, keys, or null for everything
         * @returns {Promise<object>} the stored values, deep-copied like Chrome does
         */
        async get(keys) {
          const wanted = keys === null ? [...data.keys()] : [].concat(keys);
          const result = {};
          for (const key of wanted) {
            if (data.has(key)) result[key] = structuredClone(data.get(key));
          }
          return result;
        },
        /**
         * @param {object} items - values to store by key
         * @returns {Promise<void>}
         */
        async set(items) {
          for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value));
        },
        /**
         * @param {string|string[]} keys - key or keys to delete
         * @returns {Promise<void>}
         */
        async remove(keys) {
          for (const key of [].concat(keys)) data.delete(key);
        },
      },
    },
    idle: {
      /** @returns {Promise<string>} the idle state set in world.idle */
      async queryState() {
        return fake.world.idle;
      },
    },
    windows: {
      /**
       * @returns {Promise<object>} world.window
       * @throws {Error} when world.window is null
       */
      async getLastFocused() {
        if (!fake.world.window) throw new Error('No last-focused window');
        return fake.world.window;
      },
    },
    action: {
      /** @param {{text: string}} details - badge text */
      async setBadgeText(details) { fake.badge.text = details.text; },
      /** @param {{color: string}} details - badge colour */
      async setBadgeBackgroundColor(details) { fake.badge.color = details.color; },
    },
  };
  return fake;
}

/**
 * Describe a browser window for world.window.
 * @param {boolean} focused - whether it is the focused window of the computer
 * @param {string} url - address of its active tab
 * @param {string} title - title of its active tab
 * @param {boolean} [audible] - whether that tab is playing sound
 * @returns {object} a window object like chrome.windows.getLastFocused returns
 */
export function makeWindow(focused, url, title, audible = false) {
  return {
    focused,
    tabs: [
      { id: 1, active: false, url: 'https://background-tab.example/', title: 'Background tab' },
      { id: 2, active: true, url, title, audible },
    ],
  };
}
