# Browser Time Log

A Chrome extension that records how long each page is actually in front of
you, and exports it by day or by pay period in a form you can hand to an AI
assistant (or a spreadsheet) to turn into a coded timesheet.

- **Starts with Chrome.** Nothing to switch on each day.
- **Counts only real looking time.** A page counts while its Chrome window is
  the focused window of the computer and you have used the mouse or keyboard
  recently. Chrome sitting behind another app counts nothing. With several
  windows open, only the tab in front of the focused window counts.
- **Exports by pay period.** One click for "this pay period so far" (the
  period's first day up to today), "last pay period", today, yesterday, or
  any two dates.
- **Private.** Everything is stored in the browser on your computer. The
  extension makes no network requests. Data leaves only when you press
  Download or Copy.

License: MIT (see `LICENSE`).

## Install

1. Download this repository (green **Code** button, **Download ZIP**, then
   unzip) or `git clone` it. Keep the folder somewhere permanent: Chrome
   loads the extension from it every time it starts.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that contains
   `manifest.json`.
5. Click the puzzle-piece icon in the toolbar and pin **Browser Time Log**.

To update later: replace the folder's contents (or `git pull`), then press
the reload arrow on the extension's card in `chrome://extensions`. Recorded
time is kept.

A managed work computer may block step 3 or 4. In that case ask your IT
administrator; do not work around the block.

## First-time setup

Click the toolbar icon, then **Export and settings**.

1. **Pay period**: choose the schedule. For weekly or two-weekly pay, enter
   the first day of any one pay period. The page shows the current period
   so you can check it.
2. **Coding instructions** (optional): write how your time should be coded,
   in your own words. This text is put at the top of every Markdown export,
   so the assistant gets the data and the rules in one file.

## Daily use

- The number on the toolbar icon is today's active time as `hours:minutes`.
  It is green while time is being counted and grey when it is not.
- Click the icon to see today's total, why counting is on or off, today's
  top pages, and a **Pause** button.

## Export

On the **Export and settings** page:

1. Pick a range: **Today**, **Yesterday**, **This pay period so far**,
   **Last pay period**, or set **From** and **To** yourself.
2. Pick a format:
   - **Markdown**: best for an AI assistant. Contains your coding
     instructions, a totals table (one row per day, with decimal hours),
     and for each day a table of pages (time, site, title, visits, details,
     address) and a timeline (start, end, time, site, title).
   - **CSV**: one row per timeline stretch, for a spreadsheet.
   - **JSON**: the same data for programs.
3. **Download file** or **Copy to clipboard**, then give it to the assistant.

### Open in Gemini

The **Open in Gemini** button does the hand-over for you:

1. It builds one text: your request to Gemini, then the Markdown time log
   (with timeline) for the dates chosen on the page.
2. It copies that text to the clipboard, as a fallback.
3. It opens `https://drive.google.com/drive/ai` in a new tab, finds the
   element labelled `Ask Gemini` and puts the text in it.
4. It stops there. **It never sends the prompt**: read it, then press send
   yourself.

The first time, Chrome asks for permission to "read and change" that one
site; without it the page is only opened and you paste the text yourself.
The page must already be signed in.

The request is a setting (**Open in Gemini** section) and you can rewrite
it. By default it asks Gemini to: look in the company shared drive for the
rules on how time is coded; make a spreadsheet for the period with the
columns Date, Start, Stop, Total (hours), Description, Code, Notes (sites
and time spent); cross-check Google Calendar for in-person work that a
browser log cannot show; add totals; and not invent time. `{from}` and
`{to}` in the request become the first and last day. The page address is a
setting too.

If the box stays empty (the page changed, or it is not signed in), click
the box and paste. A whole pay period is a long text; if Gemini refuses it,
use **Download file** and attach the file instead.

### Before you share an export

Page titles and addresses can contain names and other private information
(a record's title, a search, an email subject). The export goes wherever you
put it, so:

- Give exports only to tools your organisation has approved for that kind
  of information.
- Leave **Address detail** on "Site and path". It drops the `?query` and
  `#fragment` parts, which often hold record ids and search words.
- Read the preview before sending it.

## What counts as active time

| Situation | Counted? |
| --- | --- |
| Chrome window in front, you are using mouse or keyboard | Yes, for the tab in front |
| Chrome behind another app, or minimised | No |
| Second Chrome window that is not the focused one | No |
| No mouse or keyboard for 3 minutes (changeable) | No |
| Idle, but the tab in front is playing sound (call, video) | Yes |
| Screen locked, computer asleep, Chrome closed | No |
| Paused with the Pause button | No |
| Incognito windows | No, unless you allow the extension in Incognito |

Accuracy: a change is noticed within 5 seconds, so each switch away from
Chrome can add up to 5 seconds.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Pay schedule | every two weeks | weekly, two-weekly, twice a month (1st to 15th, 16th to end), or monthly |
| Stop counting after idle | 180 s | seconds without input before time stops |
| Leave out short timeline rows | 5 s | hides quick tab flicks from the timeline; totals still include them |
| Address detail | site and path | full address, site and path, or site only |
| Timeline in Markdown | on | include each day's timeline |
| Brief page details | off | also save each page's description tag or first heading (200 characters). Chrome asks for permission to read all sites |
| Keep history | 120 days | older days are deleted; 0 keeps everything |

## Permissions

| Permission | Why |
| --- | --- |
| `tabs` | read the address and title of the tab in front (Chrome words this as "Read your browsing history") |
| `idle` | know when you stopped using the computer or locked it |
| `alarms` | a 30-second timer that keeps counting going |
| `storage`, `unlimitedStorage` | keep the log on this computer |
| `scripting` + optional site access | asked only when needed: one site (`drive.google.com`) for **Open in Gemini**; all sites for **Brief page details**, only after you switch that on |

## How the code fits together

```
manifest.json            what Chrome loads; lists permissions and entry points
src/
  background.js          always-on script: wires Chrome's events, a 5-second
                         check and a 30-second alarm to the tracker
  lib/tracker.js         the counting rules (what counts, crediting time)
  lib/store.js           storage layout and default settings
  lib/payperiod.js       dates and pay period arithmetic
  lib/report.js          summaries and the Markdown / CSV / JSON text
  lib/gemini.js          "Open in Gemini": builds the prompt, opens the page,
                         fills the Ask Gemini box (never sends)
  popup.html, popup.js   the toolbar popup
  report.html, report-page.js   the Export and settings page
  style.css              look of both pages
test/                    unit tests (Node's built-in test runner, fake Chrome)
tools/browser-check.mjs  check against a real Chrome
```

The idea in one paragraph: the tracker keeps no running timer. Whenever
something changes (tab switch, focus change, idle, the 5-second check, the
30-second alarm) it runs one **tick**: first it credits the time since the
previous tick to the page that was in front then, then it looks at what is
in front now and saves that for the next tick. All of it is in
`chrome.storage.local`, so it survives Chrome restarting the background
script. A gap of more than two minutes between ticks (sleep, Chrome closed)
is thrown away. The top of each file explains its part in more detail.

Stored data, per day, under the key `day:YYYY-MM-DD`:

```json
{
  "totalMs": 5400000,
  "segments": [{ "s": 1797966000000, "e": 1797967800000, "url": "https://…", "title": "…" }],
  "details": { "https://…": "short description" }
}
```

## Develop and test

Needs Node.js 20 or newer for the tests. The extension itself has no
dependencies and no build step: Chrome runs the files as they are.

```sh
npm test                                  # unit tests, under a second

npm install --no-save puppeteer-core      # once, for the real-browser check
node tools/browser-check.mjs              # headless: counting, export, popup,
                                          # filling an "Ask Gemini" box
node tools/browser-check.mjs --focus      # macOS: also opens a Chrome window and
                                          # switches to Finder to check that
                                          # background time is not counted
```

The browser check starts the installed Chrome with a temporary profile; it
does not touch your own Chrome profile. Leave the computer alone while
`--focus` runs (about 20 seconds): clicking in another window during it
makes that check fail.

After changing code, press the reload arrow on the extension's card in
`chrome://extensions`. Errors of the background script show under
**Service worker** on that card.

## Release

There is no store listing. A release is a commit on `main`; users update as
described under Install. If you change `version` in `manifest.json`, change
it in `package.json` too.

## Known limits

- Time in other browsers or other apps is not seen.
- Chrome does not always report that another app came to the front (seen on
  macOS, Chrome 159), which is why the 5-second check exists; see `poll()`
  in `src/background.js`.
- A stretch that crosses midnight is credited to the day it started on (at
  most 2 minutes).
- **Open in Gemini** was checked against stand-in pages with an element
  labelled "Ask Gemini" (a text area, a rich text box, and a button that
  opens a box), not against the real Google page, and the permission
  question was not part of the check. If Google renames the label, the box
  will not be found and the clipboard fallback applies; the label is
  `ASK_BOX_LABEL` in `src/lib/gemini.js`.
- The **Brief page details** option was not run in the real-browser check,
  because granting its permission needs a person to click Chrome's prompt.
