# Recap Export

Recap Export is a Chrome extension (Manifest V3) that exports Microsoft Teams meeting
transcripts. All processing is local. The extension has no server and sends no data, except
when you turn on **Ask Claude**: then your questions go to the Claude API with your own key.

"Recap Export" is a working name. The product has no affiliation with Microsoft.

## Status

Version 0.4.0. Read this before you use it.

- **Tested:** 123 unit and DOM tests, and a browser test that loads the built extension in
  Chrome for Testing 158 with a mock Teams page and a mock Claude API.
- **Not tested against the real Claude API:** Ask Claude passes with a mock API that sends
  the documented stream events. Test it with your key first: **Options > Ask Claude > Test
  key**, then ask a question about a saved meeting.
- **Tested on a live page:** the live caption recorder ran on a real Teams meeting on
  teams.cloud.microsoft (December 2026). The caption selectors come from that page.
- **Not tested on a live page (version 0.3.0):** the call-control selectors that detect a
  meeting and its end, the **Turn on captions** button, and the desktop alerts. They pass in
  the mock meeting only. If the call controls are not found, the extension treats 2 minutes
  with no captions as the end of the meeting, and the captions-off warning does not show.
- **Not tested:** a live meeting recap transcript. The selectors of the built-in Stream
  adapter come from public reports and are not verified. The heuristic adapter and the
  custom selectors are the fallback.
- **Your first task:** do the check in [First test on a real Teams page](#first-test-on-a-real-teams-page).

## Features

| Area | Feature |
| --- | --- |
| Capture | Scrolls the transcript panel and reads each line one time. Three adapters in sequence: custom selectors, Stream selectors, timestamp heuristic. |
| Capture | Completeness check: row count, missing list positions, timestamp sequence. A warning shows when lines are missing. |
| Capture | Live captions: records the captions of a meeting while it runs, for meetings with no recording or transcription. |
| Control | Live conversation view in the side panel: time, speaker, and text of each line as people speak, with search and a speaker filter. |
| Control | Bookmarks, action items, and your own notes with the time. They go into the export as sections before the transcript. |
| Library | **Saved meetings**: each caption recording is saved on this computer as the meeting goes, and listed in the side panel. Old meetings are deleted after a number of days that you choose. |
| Meeting | At the end of a meeting, the recording is saved, and (optional) downloaded in the default format. |
| Meeting | A warning when the live captions are off in a meeting, with a button that turns them on. |
| Alerts | An alert when someone says your name or a keyword: on the page, in the side panel, and (optional) on the desktop. |
| Projects | Put saved meetings in projects, for example one for each client, with a background text for Ask Claude. New meetings go to the active project. |
| Ask Claude | Optional, off by default. Ask about a meeting with your own Claude API key: quick questions (summary, action items, decisions, what did I miss), and a click on a line for **What are they talking about?**, **Cite this**, **Research this**, **Verify this**, or your own question. Answers cite the lines they use; a click goes to the line. |
| Capture | Optional network capture (experimental, off by default). Reads the transcript payload that the page loads. |
| Formats | Plain text, Markdown, compact AI text, chunked AI text, WebVTT, SRT, JSON, CSV, Word (DOCX). |
| Control | Time range, speaker selection, text search, speaker rename, anonymous speaker names. |
| Privacy | Removal of email addresses, phone numbers, and custom patterns. An access notice before the first export. |
| Import | Opens a `.vtt` or `.json` transcript file, so all formats and filters also work on a file that Teams gave you. |
| Admin | Managed policy for enterprise browsers. See [docs/ADMIN.md](docs/ADMIN.md). |
| Sites | teams.microsoft.com and teams.cloud.microsoft. GCC High, DoD, and SharePoint frames are optional. |
| Support | A diagnostics report with no transcript text and no names. |

## Build and install

You need Node.js 20 or later.

```bash
scripts/build.sh          # install, type check, test, build into dist/
```

Then load the extension:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and select the `dist` folder.

## First test on a real Teams page

1. Open Teams in Chrome. Open a meeting recap and select **Transcript**.
2. Look at the toolbar icon. A badge with the text **ON** shows that an adapter found the panel.
   A small control with **Copy**, **Download**, and **Preview** shows at the bottom right of the page.
3. Select **Preview**. The side panel opens and shows the transcript.
4. Compare the line count with the transcript in Teams. Read the warnings, if there are any.

If no badge shows:

1. Select the toolbar icon, then **Open the side panel**, then **Capture transcript**.
2. If the capture fails, select **Search this page**. This search does not require a
   "transcript" marker in the page.
3. If the search also fails, the transcript panel is possibly in a SharePoint frame.
   Open the options, grant access to **SharePoint frames**, and load the Teams tab again.
4. If it still fails, write custom selectors. Open DevTools, inspect one transcript line,
   and find a CSS selector for the line, the speaker name, the timestamp, and the text.
   Put them in **Options > Advanced: custom selectors**. You do not need a new build.
5. Open **Diagnostics** in the side panel and select **Copy diagnostics**. The report tells
   you which adapter ran and why the capture is not complete.

## Live captions

Use this when the meeting has no recording or transcription, but you can turn on live captions.

1. Join the meeting in Chrome (not the Teams desktop app).
2. Turn on live captions: **More > Language and speech > Show live captions**, or `Alt+Shift+C`
   in Teams.
3. The page control shows **Recording captions** and the line count. The extension keeps each
   line, also after Teams removes it from the caption list.
4. To read along, select **Preview** or the toolbar icon, then **Open the side panel**. The
   **Conversation** section shows each line with its time and speaker as people speak, and
   follows the newest line. Scroll up to read; **go to the newest** brings you back.
5. During or after the meeting, select **Copy**, **Download**, or **Preview**. With **Saved
   meetings** on (the default), the recording is also saved on this computer every 15 seconds,
   so closing the tab or the browser loses nothing.

If you forget step 2, the page control warns **Live captions are off, so nothing is recorded**
about 5 seconds after you join. Select **Turn on captions**. It tries the Teams shortcut, then
the Teams menu; if both fail, it tells you where the menu item is. **Not now** hides the
warning until the next meeting. Turn the warning off in **Options > Live captions**.

When you leave the call, the extension saves the recording as a finished meeting. With
**Options > Saved meetings > Download the transcript when a meeting ends**, it also downloads
the file in your default format.

### Bookmarks and notes

In the **Conversation** section of the side panel, each line has two buttons (they show when
the pointer is on the line):

- **★ Bookmark** marks an important line.
- **✓ Action item** marks a task.

Type in **Add a note** and press Enter to add your own note. In a live meeting the note gets
the current time and shows between the lines; in a finished meeting it goes at the end.
**Only bookmarks, action items, and notes** hides the other lines. The export has the
sections **Notes and bookmarks** and **Action items** before the transcript (in text,
Markdown, the AI formats, and Word). The names in them follow your speaker renames, and the
redaction rules apply to them.

### Saved meetings

The **Saved meetings** section of the side panel lists the meetings on this computer, newest
first. Each meeting is its own entry: when you leave a call and join the next one in the same
tab, the new captions start a new recording. **Open** shows a meeting with its bookmarks and notes; **Back to this tab** returns to
the live tab. **Delete** asks for a second click. Set the retention in **Options > Saved
meetings** (30 days by default; 0 keeps the meetings). A recap transcript or an imported file
can be saved with **Save to library**. If you delete a meeting that the tab is still
recording, the extension does not save it again in this browser session.

### Projects

Add projects in **Options > Projects**, for example one for each client. A project has a name
and an optional background text: who the client is, the people and their roles, terms and
abbreviations. Ask Claude gets the background with each question about a meeting of the
project.

New meetings go to the project in **New meetings go to** (in the options and at the top of
**Saved meetings**). Move a saved meeting to another project with its project menu, and show
the meetings of one project with **Show**. Deleting a project keeps its meetings, with no
project.

Each Chrome profile has its own projects, saved meetings, settings, and API key. To keep
clients apart, use one Chrome profile for each client.

### Ask Claude

Ask Claude is off until you turn it on in **Options > Ask Claude**. It uses your own Claude
API key from the Claude Console (platform.claude.com > API keys), and Anthropic bills the use
to that key.

1. Paste the key in **Options > Ask Claude** and select **Save key**. Chrome asks for direct
   access to api.anthropic.com. Ask Claude works without it, but the connection is more
   reliable with it. **Test key** checks the key with a free request.
2. In the side panel, open a meeting (live, saved, or imported). The **Ask Claude** section
   has quick questions and a box for your own question.
3. In the conversation, select the time or the text of a line. A menu opens under the line:
   **What are they talking about?**, **Cite this**, **Research this**, **Verify this**, a box
   for your own question about the line, and **Copy quote** (no network). Select part of a
   line first to ask about only that part.
4. The first question shows a notice about what goes to Anthropic. **Send** accepts it.

The answer streams into the chat. A small button after a statement is its source: a line of
the meeting (select it to go to the line) or a web page (opens in a new tab). **Research**,
**Verify**, and **Cite** use web search when it is on in the options. Each answer shows an
estimate of its cost. Each meeting keeps its own chat on this computer; **New chat** deletes
it, and deleting the meeting deletes it too.

What goes to Anthropic with each question: the lines of the meeting so far, after your
privacy settings (hidden names, removed email addresses and phone numbers, your redaction
patterns, your speaker names); your bookmarks, action items, and notes; the project
background; the earlier questions and answers of the chat; and the question. The default
model is Claude Opus 5.5 at low effort, which answers fast enough to use in a meeting. Select
another model or effort in the options.

### Alerts

Add words or names in **Options > Alerts**, one on each line, for example your name. When a
new caption line has one (whole words, any letter case), the line is marked in the side panel
and the page control says who said it. Select **Turn on desktop alerts** to also get a
notification; selecting it brings the meeting tab to the front. Lines that were already on
the screen when the recording started do not start an alert.

Limits:

- It saves only what the captions show while the tab is open. Lines from before you turned
  on captions, or from while the tab was closed, are not in the export.
- The captions show no timestamps. Each time in the export is when the line first appeared,
  counted from the first line.
- The caption text is what Teams recognized. If you use translated captions, the export has
  the language that you see.
- Lines that were already on the screen when the recording started have no time.
- **Pause** stops the recording. Lines from the pause are not recorded, also after you resume.
  **Clear** deletes the recorded lines; the lines on the screen at that moment are not recorded again.
- If captions come back after more than 10 minutes with none, the extension treats it as a new
  meeting. The earlier lines show as **Earlier meeting** in the page control until you
  **Save** or **Delete** them, so two meetings never go into one file.
- Turn the feature off in **Options > Live captions**. An admin can disable it with the
  `captionCaptureDisabled` policy, and the library with `libraryDisabled`.
- **Clear** and **Delete** in the page control also delete the library copy of that recording.

Tell the other participants that you keep the captions. The rules of your organization and
the law where you are can require their consent.

## Use

- **On the page:** Copy and Download use the default format.
- **Side panel:** all formats, filters, speaker names, redaction, preview, and file import.
- **Keyboard:** `Alt+Shift+Y` copies and `Alt+Shift+D` downloads. (Version 0.1.0 used
  `Alt+Shift+C`, which Teams uses to turn live captions on and off.) Change the keys in
  `chrome://extensions/shortcuts`.

JSON export makes the transcript usable in a notebook:

```python
import json
import pandas as pd

model = json.load(open("Design_review_2026-12-01.json"))
segments = pd.DataFrame(model["segments"])
talk_ms = (segments["endMs"] - segments["startMs"]).groupby(segments["speaker"]).sum()
```

## Privacy and security

- The extension makes no network requests, except Ask Claude when you turn it on. The
  manifest sets `connect-src https://api.anthropic.com` for the extension pages, so a
  reviewer can verify that no other host is possible. Only the side panel and the options
  page call the Claude API; the content script on the Teams page has no access to the key.
- **Ask Claude** (off by default) sends the meeting text, your notes, the project background,
  and your question to Anthropic only when you ask. The privacy settings apply first. The
  API key is in `chrome.storage.local` of this profile, or, with **Keep the key after the
  browser closes** off, in `chrome.storage.session` until the browser closes. Anthropic
  handles the data under the terms of your Claude Console account. Make sure the people in
  the meeting and your organization permit this. An admin can turn it off with the
  `aiDisabled` policy.
- Settings stay in `chrome.storage.local`. They do not sync to an account.
- The last capture of each tab, and the recorded live captions of each tab, stay in
  `chrome.storage.session`. Chrome deletes them when the browser closes, and the extension
  deletes them when the tab closes.
- **Saved meetings** (on by default) keeps each caption recording, with your bookmarks and
  notes, in `chrome.storage.local` of this browser profile until the retention period ends or
  you delete it. It is not encrypted beyond what the operating system gives the profile, and
  it does not sync. Turn it off in the options if other people use this profile.
- The optional host permission for `https://api.anthropic.com/*` lets Chrome skip the CORS
  check for the Claude API. Chrome asks for it when you save or test a key.
- Desktop alerts use the optional `notifications` permission. Chrome asks for it only when you
  select **Turn on desktop alerts**.
- The extension does not read, store, or send access tokens or cookies.
- Network capture adds one script (`src/injected/observer.ts`, less than 100 lines) to the
  page. It reads only the body of responses whose URL looks like a transcript request.
- The UI code uses no `innerHTML`. Page text cannot become markup.
- CSV export puts an apostrophe before a cell that starts with `=`, `+`, `-`, or `@`, so a
  spreadsheet does not run the cell as a formula.

A saved file is outside Microsoft Teams. Retention, data loss prevention, and eDiscovery
rules of the tenant do not apply to the file. The extension shows a notice before the first
export. An admin can restrict or disable export with a managed policy.

## Development

```text
src/
  core/         model, time, transforms, exporters, parsers, settings (no DOM, no chrome.*)
  content/      content script: adapters, capture loop, page control
  injected/     MAIN-world network observer (optional)
  background/   service worker
  sidepanel/    conversation, Ask Claude chat, saved meetings, preview, export, import
  popup/        toolbar popup
  options/      options page
  shared/       messages, storage, clipboard and download actions
tests/
  unit/         Vitest tests of core/
  dom/          jsdom tests of the adapters and the capture loop
  e2e/          browser test with the built extension and a mock Teams page
  fixtures/     the mock page. All content is synthetic.
scripts/        build.sh, release.sh, make-icons.py
```

```bash
npm test                  # unit and DOM tests
npm run build             # build into dist/
npm run e2e               # browser test; set CHROME to Chrome for Testing or Chromium
scripts/release.sh --e2e  # all checks, then release/recap-export-<version>.zip and a checksum
```

When Teams changes its page: save a synthetic fixture of the new structure, add an adapter
in `src/content/adapters/`, and add it to the chain in `adapters/index.ts`. Do not commit
real transcripts.

## Known limits

- The Stream adapter is not verified on a live page. See [Status](#status).
- The recap notes and follow-up tasks (AI notes) of Teams are not captured. The model fields
  `notes` and `tasks` hold your own bookmarks, notes, and action items.
- The request pattern of network capture is not verified on all Teams versions.
- A download from the page control can fail in a sandboxed frame. Use the side panel.
- A timestamp such as `14:32` is read as 14 minutes 32 seconds, not as a 24-hour clock time.
- The page shows only start times. The extension calculates the end times for WebVTT and SRT.
- Live captions: the caption selectors are from one live page (December 2026). If Teams
  renames `data-tid="closed-caption-text"` or `data-tid="author"`, the recorder finds nothing.
- The meeting-end detection and the captions-off warning look for the Teams call controls
  (`#hangup-button` and similar). They are not verified on a live meeting yet.
- **Turn on captions** sends the Teams shortcut to the page. If a Teams version ignores it,
  the button uses the menu; menu labels in other languages than English are not matched.
- Ask Claude sends the whole meeting so far with each question. A long meeting costs more for
  each question; the prompt cache lowers the cost of questions that come close together when
  no new lines arrived.
- During a live meeting, a cited line that the captions changed later can show different
  text than the answer quotes.
- These plan items are not built: Microsoft Graph mode, Edge Add-ons release.
- The project uses the [MIT License](LICENSE).
