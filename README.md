# Recap Export

[![Build](https://github.com/tbols2721/chrome-teams-app/actions/workflows/build.yml/badge.svg)](https://github.com/tbols2721/chrome-teams-app/actions/workflows/build.yml)

Recap Export is a Chrome extension (Manifest V3) for Microsoft Teams in the browser. It:

- **exports meeting transcripts** from the Teams recap to text, Markdown, AI-ready text,
  WebVTT, SRT, JSON, CSV, and Word;
- **records the live captions** of a meeting, for meetings that have no recording or
  transcription, and shows the conversation as people speak;
- **keeps your meetings** on your computer, sorted into **projects** (for example, one for
  each client), with bookmarks, action items, notes, and keyword alerts;
- **answers questions about a meeting** with **Ask AI**: Claude or ChatGPT (optional, with
  your own API key): summaries, action items, "what did I miss", and a click on any line to explain,
  cite, research, or fact-check it.

All processing is local. The extension has no server and sends no data, except when you turn
on **Ask AI**: then your questions go to the API that you select (Claude or ChatGPT) with your
own key.

"Recap Export" is a working name. The project has no affiliation with Microsoft, Anthropic, or OpenAI.

## Contents

- [Status](#status)
- [Install](#install)
- [Quick start](#quick-start)
- [A tour of the extension](#a-tour-of-the-extension)
- [Export a meeting recap transcript](#export-a-meeting-recap-transcript)
- [Record the live captions of a meeting](#record-the-live-captions-of-a-meeting)
- [The Conversation view](#the-conversation-view)
- [Participants](#participants)
- [Screenshots of shared content](#screenshots-of-shared-content)
- [Bookmarks, action items, and notes](#bookmarks-action-items-and-notes)
- [Saved meetings](#saved-meetings)
- [Projects](#projects)
- [Ask AI (Claude or ChatGPT)](#ask-ai-claude-or-chatgpt)
- [Keyword alerts](#keyword-alerts)
- [Export formats and export settings](#export-formats-and-export-settings)
- [Import a transcript file](#import-a-transcript-file)
- [Options reference](#options-reference)
- [Diagnostics](#diagnostics)
- [Use the JSON export in code](#use-the-json-export-in-code)
- [Privacy and security](#privacy-and-security)
- [For admins](#for-admins)
- [Troubleshooting and FAQ](#troubleshooting-and-faq)
- [Development](#development)
- [Known limits](#known-limits)
- [License](#license)

## Status

[Changelog](CHANGELOG.md) · Open **What’s new** in the toolbar popup or Options to see the same installed-version history offline.

Version 0.7.4. Early software: read this before you rely on it.

| Part | State |
| --- | --- |
| Unit and DOM tests | 254 tests pass. |
| Browser test | Passes. It loads the built extension in Chrome for Testing with a mock Teams page and mock Claude and OpenAI APIs, and goes through capture, export (including immediate export after changing format and privacy settings, a WebVTT speaker alias with special characters, reimport, exact times, and redaction), live captions, the participant list, screenshots of a shared screen, saved meetings, **New meeting**, projects, and Ask AI with both providers. |
| Speed test | Passes its budgets. It times the side panel with a 3,000-line meeting (open, import, option changes, Word download, live updates, search across 30 saved meetings) with the same mock pages. The times are from a test machine, not from a live meeting. |
| Live caption recorder | Tested on a real Teams meeting on teams.cloud.microsoft (December 2026). The caption selectors come from that page. |
| Meeting start and end detection, **Turn on captions**, desktop alerts | Pass in the mock meeting only. Not yet tested in a live meeting. If the extension cannot find the Teams call controls, it treats 2 minutes with no captions as the end of the meeting, and the captions-off warning does not show. |
| Participant list (People panel, attendance report) | Passes on mock pages only. Not yet tested on a live Teams meeting or recap. |
| Screenshots of shared content | Pass with a mock share (a video stream) only. Not yet tested on a live Teams meeting. |
| Recap transcript capture | Not tested on a live recap. The selectors of the built-in Stream adapter come from public reports. The heuristic adapter and your own custom selectors are the fallback. |
| Ask AI | Passes against mock APIs that send the documented stream events. Not yet tested against the real Claude API or the real OpenAI API: use **Options > Ask AI > Test key** first. The OpenAI model list was read from the real models endpoint (December 2026). |

Your first task after you install it: the check in
[First test on a real Teams page](#first-test-on-a-real-teams-page).

## Install

The extension is not in the Chrome Web Store. Use the Git checkout for easy updates
or download the ready-made ZIP from a release.

### Install from Git (no build needed)

Once:

```bash
git clone https://github.com/tbols2721/chrome-teams-app.git
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Drag the **checkout folder itself** onto the extensions page, or select **Load unpacked**
   and choose the checkout root (the folder created by `git clone`). The root
   manifest points at the checked-in runtime in `dist/`.
3. Pin **Recap Export** from the puzzle icon.

To update, run `git pull --ff-only` in the same checkout, click the reload arrow
on the existing Recap Export card, and reload any open Teams tabs. No Node.js,
npm, build, unzip, or reinstall is needed.

**Recording boundaries:** Live recording runs only in a Teams frame inside Teams. Optional SharePoint recaps support capture on request from the side panel; visiting a SharePoint site does not start a saved recording. A reload or route change starts a new live buffer. Completed saves remain in **Saved meetings**. Clear in a page control only clears that tab copy. Delete saved meetings in the extension side panel. A recording restored in the same document opens there for copy or download.

Saved meetings accepts up to 500 entries, 4 MiB per transcript and a 128 MiB local storage budget. Reaching a limit does not evict existing meetings. Export and remove old entries to make room.

Already installed from this checkout's `dist/`? Keep that same path and reload.
Both the root and `dist/` are supported. Changing paths changes the extension's ID.
Check **Details > Source** on the extension card. A different folder gives Chrome
a new unpacked extension identity with empty settings and library. Do not remove
your existing extension to migrate. If you use an extracted release instead,
continue updating that same folder or back up your data before switching.

### Install from a release

1. Open the [latest release](https://github.com/tbols2721/chrome-teams-app/releases/latest)
   and download **recap-export-<version>.zip**.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Unzip to a permanent folder and select **Load unpacked**, or drag the ZIP onto the page.
4. Keeping the same extracted folder, replace its files with the next release's
   contents and click Reload. Reload Teams tabs too.

### Build from the source (developers only)

```bash
npm ci
npm run typecheck
npm test
npm run build
```

The generated `dist/` folder and root `manifest.json` are version-controlled. Commit their changes whenever
you change the runtime. The pipeline checks it against a fresh build. When
testing or updating your source build, keep the same loaded folder path.
`scripts/update.sh` is an optional fast-forward-only helper for Git updates.

### One Chrome profile for each client

Each Chrome profile has its own copy of the extension, with its own settings, saved meetings,
projects, and API keys. Nothing is shared between profiles. If you work for more than one
client, the cleanest setup is one Chrome profile for each client: load the extension in each
profile (**Load unpacked** in each one, from the same `dist` folder).

## Quick start

### Export the transcript of a meeting recap

1. In Teams, open the meeting recap and select **Transcript**.
2. A small control shows at the bottom right of the page. Select **Download**.
3. The first time, a notice tells you that the file leaves Teams. Select **I understand**.
4. The transcript downloads in Markdown (the default format). It is also saved in
   **Saved meetings** in the side panel.

For other formats, filters, and speaker names, select **Preview** to open the side panel.

### Record a meeting that has no transcription

1. Join the meeting in Chrome.
2. Turn on live captions in Teams: `Alt+Shift+C`, or **More > Language and speech > Show live
   captions**. (If you forget, the extension warns you and can turn them on.)
3. The page control shows **Recording captions: N lines**.
4. Open the side panel (toolbar icon > **Open the side panel**) to read along, bookmark lines,
   and add notes.
5. When you leave the call, the meeting is saved in **Saved meetings**. Export it any time.

### Ask Claude or ChatGPT about a meeting

1. Get an API key: in the Claude Console (platform.claude.com > **API keys**) for Claude, or on
   the OpenAI Platform (platform.openai.com > **API keys**) for ChatGPT.
2. Open the options (toolbar icon > **Options**). In **Ask AI**, turn on **Turn on Ask AI**,
   select the **Provider**, paste the key, and select **Save key**, then **Test key**.
3. Open a meeting in the side panel. Select a quick question such as **Summarize**, type your
   own question, or select the time of any line and choose **Verify this**.

## A tour of the extension

The extension has five places that you use.

### 1. The page control (on the Teams page)

A small box at the bottom right of Teams pages. It shows when a transcript or live captions are
on the page.

| Control | What it does |
| --- | --- |
| **Copy** | Copies the transcript in your default format. |
| **Download** | Downloads the transcript in your default format. |
| **Preview** | Opens the side panel. |
| **Stop** | Shows while a capture runs. Stops it. |
| **Copy now** | Shows when the browser refused a copy (for example, because the page lost focus). Select it to copy again. |
| **Recording captions: N lines** | The live caption recorder is on, with the line count. **Paused: N lines** when you paused it. |
| **Pause** / **Resume** | Stops and restarts the caption recorder. |
| **Screenshot** | Takes a screenshot of the shared content. See [Screenshots of shared content](#screenshots-of-shared-content). |
| **New meeting** | Ends this recording and saves it, then starts a new one with the next captions. See [Start a new meeting](#start-a-new-meeting). |
| **Clear** | Deletes the recorded caption lines of this tab (and their saved copy). |
| **Earlier meeting: N lines** with **Save** and **Delete** | The lines of an earlier meeting in the same tab. **Save** downloads them; **Delete** removes them. |
| **Live captions are off, so nothing is recorded.** with **Turn on captions** and **Not now** | The captions-off warning. See [Record the live captions](#record-the-live-captions-of-a-meeting). |
| Alert line | Shows who said one of your alert keywords. |
| **×** | Hides the control until you load the page again. |

Turn the control off in **Options > Page**. The keyboard shortcuts and the side panel still work.

### 2. The toolbar popup

Select the Recap Export icon in the toolbar. The popup tells you what it found on the active
tab ("A transcript is available on this tab", or "Live captions recorded on this tab: N lines"),
and has **Copy**, **Download**, **Open the side panel**, and **Options**.

The icon shows a badge with **ON** when the extension found a transcript panel on the tab.

### 3. The side panel

The main workspace. Open it with **Preview** on the page control, or **Open the side panel** in
the popup. It follows the active tab. From top to bottom:

| Section | What it has |
| --- | --- |
| Header | The meeting title, and the line count, speakers, duration, and source ("from the page", "from live captions", "from a file"). |
| **Capture transcript**, **Search this page**, **Import file**, **Screenshot**, **New meeting** | Read the transcript of the tab, open a file, take a screenshot of the shared content, or end the recording of the tab and start empty for the next meeting. |
| Status and warnings | What just happened, and what is missing from a capture. |
| **Screenshots (N)** | The screenshots of shared content, and the switch for automatic screenshots. |
| **Conversation** | Every line with its time and speaker, live during a meeting. Search, filters, bookmarks, notes, and the line menu of Ask AI. |
| **Ask Claude** / **Ask ChatGPT** | Quick questions, the chat, and the sources (the title names the selected provider). |
| **Saved meetings** | The meetings on this computer, sorted by project. |
| **Format** | The export format and its options. |
| **Filter the export** | A time range and a text filter. |
| **Speakers** | Include or leave out a speaker, rename speakers, see the talk time. |
| **Privacy** | Remove email addresses and phone numbers, hide speaker names. |
| **Preview** | The export as it will be saved. |
| **Copy**, **Download**, **Save to library** | Export, or keep the transcript in Saved meetings. **Copy** and **Download** read the transcript of the tab again first, so the file has all the lines, as **Download** on the page control does. |
| **Diagnostics** | A report for problems, and a link to the options. |

### 4. The options page

Toolbar icon > **Options**, or right-click the icon > **Options**. All settings, explained in the
[Options reference](#options-reference). Settings save when you change them.

### 5. Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Alt+Shift+Y` | Copy the transcript of the active tab in the default format. |
| `Alt+Shift+D` | Download the transcript of the active tab in the default format. |
| `Alt+Shift+S` | Take a screenshot of the shared content on the active tab. |

Change them in `chrome://extensions/shortcuts`. (`Alt+Shift+C` is not used: Teams uses it to turn
live captions on and off.)

## Export a meeting recap transcript

Use this for a meeting that was transcribed. Teams shows the transcript in the meeting recap.

### How the capture works

Teams shows a long transcript in a "virtual" list: only the lines on the screen exist in the
page. The extension scrolls the transcript panel from the top to the end and reads each line
one time, then puts the list back. When the page reports a total count larger than the current row window, capture waits for the new window after a scroll, within a fixed time limit. A progress bar shows the count. **Stop** stops it.

It finds the lines with three adapters, in this order:

1. **Custom selectors**, if you set them in the options.
2. **Stream selectors**: the known structure of the Teams/Stream transcript panel.
3. **Heuristic**: looks for repeated rows that have a timestamp, a name, and text.

After the capture, a **completeness check** compares the number of lines with the count that
the page reports, looks for gaps in the list positions, and checks that the times go forward.
If lines are missing or the panel stops scrolling or updating, a warning says so. An interrupted capture is not marked complete or saved automatically.

### Steps

1. Open the meeting recap in Teams, and select **Transcript**.
2. Wait for the **ON** badge on the toolbar icon.
3. Select **Copy** or **Download** on the page control, or select **Preview** and use the side
   panel for more control.

### First test on a real Teams page

1. Open a meeting recap and select **Transcript**.
2. Look at the toolbar icon. The **ON** badge shows that an adapter found the panel, and the page
   control shows at the bottom right.
3. Select **Preview**. The side panel opens and shows the transcript.
4. Compare the line count with the transcript in Teams. Read the warnings, if there are any.

If no badge shows:

1. Select the toolbar icon, then **Open the side panel**, then **Capture transcript**.
2. If the capture fails, select **Search this page**. This search does not need a "transcript"
   marker in the page.
3. If the search also fails, the transcript panel is possibly in a SharePoint frame. Open the
   options, grant access to **SharePoint frames** in **More sites**, and load the Teams tab again.
4. If it still fails, write [custom selectors](#advanced-custom-selectors).
5. Open **Diagnostics** in the side panel and select **Copy diagnostics**. The report tells you
   which adapter ran and why the capture is not complete.

### Network capture (experimental)

**Options > Experimental: network capture** reads the transcript data that Teams downloads,
instead of scrolling the list. It is faster and more exact for long meetings. It adds a small
script to the page that reads only the body of responses whose address looks like a transcript
request; it does not read access tokens. The request pattern is not verified on all Teams
versions. When it finds no data, the extension scrolls the list as usual. Load the Teams tab
again after you change this setting.

## Record the live captions of a meeting

Use this when a meeting has no recording or transcription, but you can turn on live captions.
The extension keeps each caption line, also after Teams removes it from the screen.

### Steps

1. Join the meeting in Chrome, not in the Teams desktop app.
2. Turn on live captions: `Alt+Shift+C`, or **More > Language and speech > Show live captions**.
3. The page control shows **Recording captions: N lines**.
4. To read along, open the side panel. The **Conversation** section shows each line as people
   speak.
5. Export during or after the meeting with **Copy**, **Download**, or the side panel.

With **Saved meetings** on (the default), the recording is also saved on this computer every 15
seconds. Closing the tab or the browser loses nothing.

### The captions-off warning

If you are in a call and the captions are off, the page control shows **Live captions are off,
so nothing is recorded.** after about 5 seconds.

- **Turn on captions** turns them on for you. It tries the Teams shortcut, then the Teams menu.
  If both fail, it tells you where the menu item is.
- **Not now** hides the warning until the next meeting.

Turn the warning off in **Options > Live captions**.

### Pause, resume, and clear

- **Pause** stops the recording. Lines from the pause are never recorded, also after you resume.
  Use it for a part of the meeting that you must not keep.
- **Resume** starts it again.
- **Clear** deletes all recorded lines of this tab, and their saved copy. The lines on the screen
  at that moment are not recorded again.

### When the meeting ends

When you leave the call, the extension:

1. marks the recording as finished and saves it in **Saved meetings** (with the project that is
   active);
2. downloads it in your default format, if you turned on **Options > Saved meetings > Download
   the transcript when a meeting ends**;
3. says so in the page control.

If you join another meeting in the same tab, its captions start a new recording. Two meetings
never go into one file. If captions come back after more than 10 minutes with none, the
extension also treats it as a new meeting: the earlier lines show as **Earlier meeting: N
lines**, with **Save** and **Delete**.

### Start a new meeting

The extension starts a new recording by itself when you leave a call. When you go straight into
the next meeting in the same tab, or when it did not see the end of the call, select **New
meeting**: at the top of the side panel, or in the page control next to **Pause**. It:

1. ends the recording so far and saves it in **Saved meetings**, with its bookmarks, notes, and
   chat (with **Saved meetings** off, it becomes the **Earlier meeting** of the page control,
   so you can still download it with **Save**);
2. downloads it, if you turned on **Download the transcript when a meeting ends**;
3. empties the side panel: the Conversation and the Ask AI chat start empty;
4. starts a new recording with the next captions. The captions on the screen at that moment
   belong to the last meeting and are not recorded again.

Nothing is deleted. To delete the lines instead, use **Clear**.

### What the recording has, and what it does not

- Only what the captions show while the tab is open. Lines from before you turned on the
  captions, or from while the tab was closed, are not in it.
- The captions have no timestamps. The time of each line is when it first appeared on the screen.
  Lines that were already on the screen when the recording started have no time; they show as
  "before 3:05 PM".
- The text is what Teams recognized. With translated captions, it is the language that you see.

Tell the other participants that you keep the captions. Your organization's rules and the law
where you are can require their consent.

## The Conversation view

The **Conversation** section of the side panel shows the open meeting as a conversation: time,
speaker, and text of each line. Each speaker has a color.

- **Live:** during a meeting, new lines show about once a second, and **● Live** shows next to
  the heading. The view follows the newest line. Scroll up to read; the view stays where you
  are, and **New lines: go to the newest** brings you back.
- **Long meetings:** the view shows the newest 300 lines. Select **Show earlier lines** at the
  top to add 300 more. The search, the speaker menu, the count, and a line that an answer cites
  cover the whole meeting.
- **Search the conversation:** shows only the lines that contain the text, with the matches
  marked. The count shows "N of M lines".
- **All speakers:** select a speaker to see only their lines.
- **Clock time** / **Time from start:** show each line at the time of day (3:05:12 PM) or from the
  start of the meeting (12:05).
- **Only bookmarks, action items, and notes:** hides the other lines.
- Lines with an alert keyword have a mark. See [Keyword alerts](#keyword-alerts).
- With Ask AI on, select the time or the text of a line to open the
  [line menu](#ask-about-one-line).

The search and filters here change only the view. To filter the export, use **Filter the
export** and **Speakers** further down.

## Participants

An export starts with the list of everyone on the call, also the people who did not say
anything. Each person has what Teams showed: the name, the email address, the role
(**Organizer**, **Presenter**, **Attendee**), facts such as **Guest** or **External**, and, from an
attendance report, the join time, the leave time, and the time in the meeting. The list also
says who did not speak, and who was invited but did not join. For example:

```text
Participants (4)
- Ana Ruiz <ana.ruiz@example.com> - Organizer - joined 3:00:05 PM, left 3:58:40 PM, in the meeting 58m 35s
- Sam Lee <sam.lee@example.com> - Project manager
- Dana Park - Guest - did not speak
- Lee Chen - invited, did not join
```

### Where the list comes from

Teams does not put the people of a meeting on the page until you open a list of them. The
extension reads two lists:

- **In a meeting: the People panel.** Open **People** in the Teams meeting once while the
  recording runs. The extension adds everyone in the panel, and keeps them after they leave.
  The People panel shows only the people on the screen, so in a large meeting, scroll the panel
  once. The page control shows the count: **Recording captions: 42 lines, 6 people**. Teams
  shows email addresses in the People panel only for some people (for example external
  people), so the list of a live meeting often has names and roles only.
- **After a meeting: the attendance report.** Open the recap of the meeting, select the
  **Attendance** tab, then capture the transcript. The report has the email address, the join
  and leave times, the time in the meeting, and the role of each person.

The side panel shows the list in **Participants (N)**, above the conversation. Without a list,
the extension lists the speakers only, and the side panel tells you how to get the others.

### Turn it off, and privacy

- **Participants** in the side panel's format options (or **Options > Export > Include the
  participant list**) turns the list off in the exports. The JSON export follows it too.
- The privacy settings apply to the list: **Remove email addresses** removes the addresses,
  **Hide speaker names** turns the names into "Speaker N" and "Participant N" and removes the
  addresses and facts, renames apply, and custom redaction patterns apply.
- Ask AI gets the names, roles, and attendance of the list, never the email addresses.
- An admin can turn the list off with the `participantsDisabled` policy: the extension then
  does not read the People panel or the attendance report.

The reader of the People panel and the attendance report goes by the labels and roles that
Teams gives screen readers. It is tested on mock pages; it is not yet tested on a live Teams
meeting or recap.

## Screenshots of shared content

When someone shares a screen, a window, or a presentation in a meeting, the extension can take
a screenshot of **only the shared content**: no Teams controls, no camera tiles, no other
windows. Each screenshot goes into the transcript at its time.

New screenshots have a local capture receipt. Only their recording can display or
export them. Older saved records did not prove which meeting owned an image.
Their images stay in local storage while referenced, but do not appear in the
gallery or in Word and Web page exports. Deleting one meeting does not remove
an image still referenced by another. JSON files do not carry capture receipts.

Imported text fields must also fit the saved-meeting limit (8,192 characters per
line or notes field; names and labels have shorter limits). The extension rejects
an oversized import rather than truncating it or replacing the open meeting.

### Take a screenshot

- **Screenshot** in the side panel, **Screenshot** on the page control, or `Alt+Shift+S`.
- The status says **Screenshot 1 is saved**. The page control counts them:
  **Recording captions: 42 lines, 6 people, 3 screenshots**.
- With no share on the screen, the status says so, and nothing is saved.

### Automatic screenshots

Turn on **Take screenshots automatically when someone shares** in the **Screenshots** section
of the side panel (or in **Options > Export**). It is off at first. The extension then takes
one screenshot when a share starts, and a new one each time the shared content changes (a new
slide, page, or window). It waits until the content is still, so a slide transition or a scroll
is not taken, and takes at most one screenshot every 8 seconds. A recording keeps at most 300
screenshots.

Automatic screenshots take only an area that Teams marks as shared content. A screenshot by hand
also takes the largest video on the screen when Teams does not mark the share.

### See and delete them

**Screenshots (N)** in the side panel shows a card for each one: the time in the meeting, the
clock time, who shared, and whether it was by hand or automatic. Select a picture to see it
larger. **Go to line** shows the line of the conversation at that time. **Delete** (then
**Delete now**) deletes the picture.

### In the exports

| Format | Screenshots |
| --- | --- |
| **Web page (HTML, with screenshots)** | Each picture at its time, with a caption, in one file that opens in any browser and prints to PDF. |
| **Word (DOCX)** | Each picture at its time, page wide, with a caption. |
| Plain text, Markdown, compact and chunked AI text | A line at the place: `[Screenshot at 12:05, shared by Ana Ruiz]`. |
| JSON | The time, size, and person of each screenshot, without the picture. |
| WebVTT, SRT, CSV | Nothing. |

Turn them off in the exports with **Screenshots** in the side panel's format options (or
**Options > Export > Include screenshots of shared content**).

### How it works, and privacy

- Teams shows a share as a video. The extension copies one frame of that video in the page. It
  needs no screen capture permission and no access to other tabs or windows.
- The pictures are JPEG files of at most 1920 pixels on the longest side, in
  `chrome.storage.local` of this profile. They are deleted with their meeting, and pictures that
  no saved meeting uses are deleted after 2 days.
- The privacy settings apply to the name of the person who shared (aliases, **Hide speaker
  names**, redaction patterns). They do not apply to the pictures: a picture shows what the
  share showed. Check the pictures before you send an export.
- Screenshots never go to Ask AI.
- An admin can turn screenshots off with the `screenshotsDisabled` policy.
- Screenshots go with the recording of the live captions. Turn on live captions in the meeting.

Screenshots are tested with a mock share (a video stream) in a mock meeting. They are not yet
tested on a live Teams meeting: Teams can draw a share in a way that the extension cannot copy.
Then the status says **Teams did not give the picture of this share**.

## Bookmarks, action items, and notes

Each line in the **Conversation** has two buttons at the right (they show when the pointer is on
the line):

- **★ (Bookmark)** marks an important line.
- **✓ (Action item)** marks a task.

Select a button again to remove the mark.

To add your own note, type in **Add a note** under the conversation and press Enter (or select
**Add note**). In a live meeting the note gets the current time and shows between the lines. In
a finished meeting it has no time and goes at the end. **×** on a note deletes it.

Your marks and notes:

- are saved with the meeting, and show again when you open it from **Saved meetings**;
- go into the export as the sections **Notes and bookmarks** and **Action items**, before the
  transcript (in plain text, Markdown, the AI formats, and Word). For example:

  ```text
  Notes and bookmarks
  - [1:10] Note: Ask about Q3.

  Action items
  - [2:05] Ana Ruiz: Sam will send the budget by Friday.
  ```

- follow your speaker renames and the redaction rules;
- go to Claude with your questions, so Claude knows what you marked.

## Saved meetings

**Saved meetings** is a library on this computer. Open the **Saved meetings** section in the
side panel to see the list, newest first, with the date, line count, duration, and project.

### What is saved automatically

Every meeting that you record or capture is saved by itself, except a file that you import:

| Transcript | Saved automatically? |
| --- | --- |
| A live meeting recorded from the captions | **Yes.** Every 15 seconds while the captions run, and once more when the meeting ends or you select **New meeting**. The participant list and the screenshots are saved with it. If the tab or the browser closes, you lose at most the last 15 seconds. |
| A recap transcript that you capture after the meeting | **Yes**, when the capture is complete: **Capture transcript** in the side panel, or **Copy** or **Download** on the page control or in the side panel. The status says **Saved in Saved meetings** (on the page control: **Captured 292 lines and saved.**). If you capture the same recap again and it has more lines (Teams had not loaded them all), the new capture replaces the earlier one and keeps its notes, chat, and project. An incomplete capture is not saved: capture again, or select **Save to library**. |
| A file that you import | **No.** Select **Save to library** to keep it. |
| A file that you download | The file goes to your Downloads folder. The download of a recap also saves it, as above. |

A live meeting is recorded only when the live captions are on in Teams. When they are off, the
page control warns you and offers **Turn on captions**. See
[Record the live captions of a meeting](#record-the-live-captions-of-a-meeting).

Automatic saving is on by default. It is off when:

- you turn off **Options > Saved meetings > Save meetings on this computer**;
- you turn off **Options > Live captions > Record the live captions of a meeting**;
- your admin turns off the library (`libraryDisabled`) or export (`exportDisabled`).

### Work with saved meetings

| Action | How |
| --- | --- |
| Open a meeting | **Open**. The side panel shows it with its bookmarks, notes, and chat. "A saved meeting." shows at the top. |
| Go back to the live tab | **Back to this tab**. |
| Export a saved meeting | Open it, then use the Format, Filter, and **Download** sections as usual. |
| Delete one meeting | **Delete**, then **Delete now** (a second click, so that a slip does no harm). Its notes and chat go too. |
| Delete many | **Delete all saved meetings** (or **Delete the meetings shown** when a project filter is on), then select again. |
| Keep an imported file, or an incomplete recap capture | Select **Save to library** next to **Download**. (A complete recap capture is saved by itself.) |
| Move a meeting to a project | The project menu of the meeting. See [Projects](#projects). |

### Search all saved meetings

Type in **Search all saved meetings** at the top of the list. The search runs on this computer
only: nothing is sent anywhere, and it works without Ask AI.

- A line matches when it has all your words, in its text or in its speaker's name. So
  `Sam budget` finds what Sam said about the budget.
- Put a phrase in quotes to find it as a whole: `"send the budget"`.
- The search covers the lines, your notes, and the [meeting notes](#meeting-notes) of Ask AI.
  Upper and lower case do not matter.
- The results show each meeting with its first five matches, the matching words marked.
  Select a match to open the meeting at that line (or at its meeting notes).
- With a project selected in **Show**, the search covers that project only.
- There is no date filter: the results are in the order of the list, newest first.

A meeting that is still being recorded shows "recording". If you delete it while the tab still
records, the extension does not save it again in this browser session.

**Retention:** **Options > Saved meetings > Delete saved meetings after (days)** (30 by
default). 0 keeps the meetings until you delete them. The extension deletes old meetings when
the browser starts and when it saves.

Saved meetings stay in this browser profile only. They are not encrypted beyond what your
operating system gives the profile, and they do not sync. If other people use this profile,
turn saving off.

## Projects

Projects sort your saved meetings, for example one project for each client or each workstream.

### Create a project

1. Open **Options > Projects**.
2. Type a name in **Project or client name** and select **Add project** (or press Enter).
   The first project you add becomes the active project.
3. Optional: write a **background** for the project. Ask AI gets it with every question
   about a meeting of the project. Good things to put there:
   - who the client is and what the engagement is about;
   - the people and their roles ("Casey Moss is their buyer; Dana Wu is their CTO");
   - terms, product names, and abbreviations ("KPI means key performance indicator");
   - how you want answers ("always list owners and dates").
4. Optional: add **Quick questions for** the project: buttons for the questions that you ask
   in every meeting of this client. See [Your own quick questions](#your-own-quick-questions).

Rename a project by changing its name field. **Delete project** (select it twice) deletes the
project; its meetings stay, with no project.

### Put meetings in projects

- **New meetings go to** (in the options, and at the top of **Saved meetings** in the side panel)
  sets the active project. Each new recording, and each transcript you save to the library,
  goes there. Change it before a meeting with another client.
- Each saved meeting has a project menu in **Saved meetings**. Select another project to move
  the meeting, or **No project**.
- A meeting that is already saved keeps its project, also if you change the active project
  during the meeting.

### Show one project

**Show** at the top of **Saved meetings** filters the list: **All meetings**, **No project**, or
one project. (These menus show only after you create a project.)

### Projects and Chrome profiles

Projects, like everything else, belong to the Chrome profile. Use projects to sort the
meetings of one profile, and separate profiles to keep clients fully apart (separate storage,
separate API keys, separate settings).

## Ask AI (Claude or ChatGPT)

Ask AI lets you ask questions about a meeting, live or saved, in the side panel. It works with
one of two providers, which you select:

- **Claude** of Anthropic (the Claude API);
- **ChatGPT** of OpenAI (the OpenAI API).

It uses **your own API key**, and the provider bills the use to that key. A ChatGPT Plus or
Claude Pro subscription is not an API key: API use is billed on its own, in the provider's
developer console. Ask AI is **off** until you turn it on, and nothing is sent until you ask a
question.

### Set it up

1. **Get a key.**
   - Claude: sign in to the Claude Console at platform.claude.com, open **API keys**, and create
     a key. Your Console organization needs credits (**Billing**).
   - ChatGPT: sign in to the OpenAI Platform at platform.openai.com, open **API keys**, and
     create a key. Your account needs credits (**Billing**).
2. **Turn it on.** Open **Options > Ask AI** and turn on **Turn on Ask AI**.
3. **Select the provider.** In **Provider**, select **Claude (Anthropic)** or **ChatGPT
   (OpenAI)**. Each provider has its own key: you can save both and switch.
4. **Save the key.** Paste the key in the key box and select **Save key**. Chrome asks to let
   the extension connect to the provider's API (api.anthropic.com or api.openai.com) directly.
   Allow it: Ask AI works without it, but the connection is more reliable with it.
5. **Test it.** Select **Test key**. A free request checks the key and the model; "The key works
   with ..." means that you are ready.
6. **Choose where the keys stay.** **Keep the keys after the browser closes** is on by default.
   Turn it off to keep the keys only until the browser closes; then you paste them again in each
   browser session.

**Remove key** deletes the key of the selected provider from the extension. **Turn off direct
access** removes the permission for that provider's API.

### Choose a model and an effort

The **Model** list shows the recommended model first, then the other models of the provider.

| Provider | Model | Use it for | Price for one million tokens (input / output) |
| --- | --- | --- | --- |
| Claude | **Claude Opus 5.5** (default) | The best answers. | $4 / $20 |
| Claude | **Claude Sonnet 5.5** | Faster, lower cost. | $2 / $10 |
| Claude | **Claude Haiku 5.5** | The fastest and lowest cost. | $0.10 / $0.50 (5 times more for a prompt over 100,000 tokens) |
| Claude | **Claude Fable 5.2** | The most capable, slower. | $8 / $40 |
| ChatGPT | **GPT-6.2 Sol** (default) | Balanced. | See openai.com/api/pricing |
| ChatGPT | **GPT-6.3 Astra** | The most capable, costs more. | See openai.com/api/pricing |
| ChatGPT | **GPT-6 Luna** | The fastest and lowest cost. | See openai.com/api/pricing |

**New models.** When a provider releases a model, you can use it right away: select **Refresh the
model list**. The extension asks the provider which models your key can use (a free request) and
adds them to the list. The built-in list is also updated by the project each week (see
[Build pipeline](#build-pipeline)) and comes with the next release.

**Effort** sets how much the model thinks before it answers:

- **Low** (default): fast answers, good for use during a meeting.
- **Medium**: more careful.
- **High**: the most careful; slower and costs more.

**Let the AI search the web for "research", "verify", and "cite"** (on by default) lets the model
look things up. The provider bills each web search to your key, on top of the tokens. The
search terms come from the meeting, so turn this off for confidential meetings.

### Ask a question

Open a meeting in the side panel: the live meeting of the tab, a saved meeting, or an imported
file. The **Ask Claude** or **Ask ChatGPT** section is under the conversation.

- Type in **Ask about this meeting** and press Enter (Shift+Enter for a new line), or select
  **Ask**.
- The first time, a notice tells you what goes to the provider. **Send** accepts it (one time
  for each provider); **Cancel** sends nothing.
- The answer streams into the chat. **Stop** stops it.

### Quick questions

The buttons above the chat ask the common questions in one click:

| Button | What the AI does |
| --- | --- |
| **Summarize** | Sums up the meeting so far: the main topics, what was decided, and what is still open. |
| **Action items** | Lists who agreed to do what, and by when, with the line of each item. |
| **Decisions** | Lists the decisions and where they were made. |
| **Open questions** | Lists the questions that nobody answered, and the topics that stay open. |
| **What did I miss? (10 min)** | Sums up the last 10 minutes: who said what, and anything that seems to need your answer. Use it when you come back to a meeting. |
| **Draft a follow-up email** | Writes a short email to the participants: thanks, decisions, action items with owners, next steps. Ready to paste. |

### Your own quick questions

Add the questions that you ask in every meeting as buttons of their own. They show after the
built-in buttons.

- **For all meetings:** **Options > Ask AI > Your quick questions**. Type the button text (for
  example **Risks**) and the question ("What risks did the client raise, and who owns each
  one?"), then select **Add question**.
- **For one project:** **Options > Projects**, open **Quick questions for** the project, and add
  them there. They show only when a meeting of that project is open, with a dashed border.
- **Up**, **Down**, and **Remove** change the order and remove a question. A change to a
  question saves when you leave its field. At most 12 questions in each list.
- The chat shows the button text; the AI gets the question. Hold the pointer over a button to
  see its question.
- Your organization can add questions for everyone (the `quickQuestions` policy). They come
  first, and **Options** lists them.

### Meeting notes

Ask AI can write structured notes of a meeting and keep them with it. In the side panel, open
**Meeting notes**, select a template, and select **Write notes**.

| Template | Sections |
| --- | --- |
| **Standard** | Summary, Decisions, Action items, Open questions, Next steps |
| **Client status** | Summary, Progress and status, Client requests and concerns, Decisions, Action items: our side, Action items: client side, Risks, Next meeting |
| **Discovery call** | Summary, Their goals, Current situation, Problems and needs, Requirements, Budget, timeline, and people involved, Next steps |
| **Internal sync** | Summary, Updates, Blockers, Decisions, Action items |

- The question goes through the chat like any other, so you see the answer come in and what it
  cost. Each item ends with the time of its line, for example `[12:05]`.
- The notes are saved with the meeting, with its bookmarks and notes, and deleted with it.
  The side panel shows them, with **Copy**, **Edit**, **Delete**, and **Write again**.
- They go at the top of the plain text, Markdown, Word, Web page, compact, and chunked
  exports, and into JSON. Turn this off with **Meeting notes** in the format options.
- The redaction applies to them. **Hide speaker names** leaves them out of the exports,
  because the notes name people in free text that the extension cannot rename reliably.
- The extension remembers the last template that you used.

### Ask about one line

Select the **time** or the **text** of any line in the Conversation. A menu opens under the line:

| Menu item | What the AI does |
| --- | --- |
| **What are they talking about?** | Explains that point of the meeting from the lines around it, with background for names, terms, and references. |
| **Cite this** | Finds sources for the statement, with links, and says what each source supports or contradicts. |
| **Research this** | Writes a short brief on the topic: what it is, why it matters here, and the key facts, with sources. |
| **Verify this** | Fact-checks the statement. Starts with **Accurate**, **Inaccurate**, **Partly accurate**, or **Unclear**, then says why, with sources. |
| **Ask about this line** box | Your own question about that line, for example "Is this number the same as last quarter?". Press Enter or **Ask**. |
| **Copy quote** | Copies the line as a quotation, for example `"Revenue grew 40 percent." - Ana Ruiz, 3:02:05 PM (Client review, 2026-12-16)`. This one sends nothing anywhere. |
| **Close** | Closes the menu (or press Escape). |

To ask about only part of a line, select those words with the mouse first, then select the
text. The menu shows the part you selected.

**Cite**, **Research**, and **Verify** use web search when it is on. Without web search, the AI
answers from what it knows and says that it could not check sources.

### Read the answer

- **Line sources:** a small button after a statement (with the time and the speaker) shows the
  line that the AI used. Select it to jump to that line in the Conversation; the line flashes.
  If a filter hides the line, the filter clears. Claude cites lines with the citations of the
  Claude API. ChatGPT cites them by line number (for example `[L12]`); while the answer streams
  you see the numbers, and when it ends they become source buttons.
- **Web sources:** a small link with the site name. It opens the page in a new tab.
- **Copy** copies the text of the answer.
- Under each answer: the model, the number of web searches, and the cost. For the Claude models
  in the table above, the cost is an estimate in US dollars. For other models (all ChatGPT
  models, and new Claude models) it shows the number of tokens; the provider's console shows
  the price. Under the chat: the total of the chat. (Web search fees are not included.)
- If the AI declined to answer, or the answer reached its length limit, a note says so.

Follow-up questions know the chat so far: "And who owns the second one?" works. You can switch
the provider during a chat; the next question goes to the new provider with the chat so far.

### Chats are kept with the meeting

Each meeting has its own chat. When you open the meeting again, its chat is there. **New chat**
deletes the chat of this meeting. Deleting the meeting deletes its chat. With **Saved meetings**
turned off, chats are not saved: they stay only while the side panel is open.

### What goes to the provider

With each question, the side panel sends to the selected provider (Anthropic or OpenAI):

- the lines of the meeting so far, **after your privacy settings**: hidden speaker names, removed
  email addresses and phone numbers, your custom redaction patterns, and your speaker renames;
- your bookmarks, action items, and notes;
- the background of the meeting's project;
- the earlier questions and answers of this chat (the first exchange and the newest turns);
- your question.

The privacy settings are the ones in the **Privacy** section of the side panel and in the
options. Turn them on **before** you ask if a meeting has names or numbers that must not leave
your computer.

The provider handles the data under the terms of your API account. Requests to OpenAI are sent
with `store: false`, so OpenAI does not keep the response for later retrieval in your account;
its data retention terms still apply. Make sure the people in the meeting and your organization
permit this. **Options > Ask AI > Show the Ask AI notice again** shows the notice before the next
question.

### What it costs

Each question sends the whole meeting so far. One hour of talk is about 15,000 to 20,000
tokens. With Claude Opus 5.5, a question about a one-hour meeting is about $0.08 to $0.10, plus
the answer. Questions that come close together (within about 5 minutes) reuse a cache and cost
much less, with both providers. During a meeting the cache keeps the older part of the meeting,
so new captions do not make the next question pay for the whole meeting again: only the newest
lines (about the last 200) are read at full price. Haiku 5.5 costs about 40 times less than Opus.

### Messages and what to do

| Message | What to do |
| --- | --- |
| "Ask AI is off..." | Turn it on in **Options > Ask AI** (**Open Options**). |
| "Add your Anthropic API key..." or "Add your OpenAI API key..." | Save a key for the selected provider. |
| "The Claude API refused the key." / "The OpenAI API refused the key." | The key is wrong or was deleted. Make a new key in the provider's console. |
| "...has no credits left..." | Add credits under **Billing** in the provider's console. |
| "...rate limit was reached." | Wait a minute and ask again. |
| "The model was not found for this key." | Select another model, or select **Refresh the model list**. |
| "The extension could not reach api.anthropic.com" (or api.openai.com) | Check the network; allow direct access in the options; a company proxy can block the API. |
| "Your organization turned off Ask AI." | An admin set the `aiDisabled` policy. |
| "Your organization does not permit ..." | An admin limited the providers with the `aiProviders` policy. Select the other provider. |

If a question that you typed fails, it goes back into the box so you can send it again.

## Keyword alerts

Get an alert when someone says your name, your team's name, or another word.

1. Open **Options > Alerts**.
2. In **Alert me when someone says**, write one word or phrase on each line, for example your
   first name, your full name, and your project's name.
3. Optional: select **Turn on desktop alerts**. Chrome asks for the notifications permission.

When a new caption line has a keyword (whole words; letter case does not matter):

- the page control says who said it;
- the line is marked in the Conversation;
- with desktop alerts on, a notification shows. Select it to bring the meeting tab to the front.

A desktop alert for the same keyword shows at most one time in 20 seconds in one tab. Lines that were already on the
screen when the recording started do not alert.

## Export formats and export settings

### Formats

Select the format in the **Format** section of the side panel. The page control, the popup, and
the keyboard shortcuts use the **Default format** of the options (Markdown at first).

| Format | File | Use it for |
| --- | --- | --- |
| **Plain text** | `.txt` | Reading, email, any editor. A header, your notes, then `[1:05] Sam Lee: text` lines. |
| **Markdown** (default) | `.md` | Notes apps (Obsidian, Notion, GitHub). Headings for notes, action items, and the transcript; bold speaker names. |
| **Compact AI text** | `.txt` | Pasting into an AI chat with the fewest tokens: one line of meeting details, then `Speaker: text` lines with no times. |
| **Chunked AI text** | `.txt` | Long meetings for an AI tool with a size limit: the compact text in parts of about **Chunk size** tokens, each starting with `=== Part 1 of 3 \| title ===`, with an overlap between parts. |
| **WebVTT** | `.vtt` | Video players and editors; speaker tags (`<v Sam Lee>`). |
| **SRT** | `.srt` | Subtitle tools and video editors. |
| **JSON** | `.json` | Code and notebooks: the full model with speakers, times in milliseconds, and your notes. See [Use the JSON export in code](#use-the-json-export-in-code). |
| **CSV** | `.csv` | Spreadsheets: index, start, end, start_ms, end_ms, speaker, text. UTF-8 with a byte order mark, so Excel reads names with accents. |
| **Word (DOCX)** | `.docx` | Sharing a document: the same sections as the Markdown export, with the screenshots. |
| **Web page (HTML, with screenshots)** | `.html` | Sharing or printing: one file with the header, participants, notes, and transcript, and each screenshot at its time. Opens in any browser; print it to PDF. |

An example in plain text:

```text
Weekly sync
Date: 2026-12-16
Duration: 2 min
Speakers: Ana Ruiz, Sam Lee
Lines: 3

Notes and bookmarks
- [1:10] Note: Ask about Q3.

Action items
- [2:05] Ana Ruiz: Sam will send the budget by Friday.

Transcript
[0:00] Ana Ruiz: Welcome, everyone.
[1:05] Sam Lee: Thanks. Mail me at [REDACTED].
[2:05] Ana Ruiz: Sam will send the budget by Friday.
```

The page shows only start times. For WebVTT, SRT, CSV, and JSON, the extension estimates the end
of each line from the next line and the length of the text.

### Format options

| Option | Default | Effect |
| --- | --- | --- |
| **Timestamps** | On | The time of each line in the text formats. |
| **Header** | On | The title, date, duration, speakers, and line count at the top. |
| **Participants** | On | With the header: the list of everyone on the call at the top. See [Participants](#participants). |
| **Meeting notes** | On | The notes that Ask AI wrote, at the top. See [Meeting notes](#meeting-notes). |
| **Join lines of one speaker** | On | Lines that follow each other from the same speaker become one paragraph. |

### Filter the export

- **From** and **To** (for example `5:00` and `1:02:30`): export only that part of the meeting.
  Times are from the start of the meeting. Notes with a time outside the range are left out.
- **Show only lines that contain...**: export only the lines with that text.

### Speakers

The **Speakers** table lists each speaker with their line count and talk time.

- The checkbox includes or leaves out the speaker's lines.
- **Rename** gives a speaker a new name, for example "Speaker 3" to "Dana Wu", or a full name to
  a role. The new name is used everywhere: the conversation, the export, and Ask AI. Renames
  are saved and apply to later meetings with that name too.

### Privacy

| Option | Effect |
| --- | --- |
| **Remove email addresses** | Each email address becomes `[REDACTED]`. |
| **Remove phone numbers** | Each phone number becomes `[REDACTED]`. |
| **Hide speaker names** | Speakers become Speaker 1, Speaker 2, and so on. |
| **Custom redaction patterns** (options) | Regular expressions, one on each line. Each match becomes `[REDACTED]`; letter case does not matter. For example `Project\s+Falcon` or `\b\d{3}-\d{2}-\d{4}\b`. |

The privacy settings apply to the export **and** to what goes to Claude or ChatGPT. The Conversation view
shows the original text.

### Preview, copy, and download

The **Preview** shows the export as it will be saved, with all settings and filters, and the
count of lines and of redactions. An invalid custom pattern shows a warning and is not used. (Very long previews stop after 150,000 characters; the export
has all of the text.) **Copy** copies it; **Download** saves it to your Downloads folder.

The file name comes from **Options > Export > File name template** (default `{title}_{date}`),
with the tokens `{title}`, `{date}`, `{time}`, and `{format}`. For example
`Weekly_sync_2026-12-16.md`.

The first export shows a notice: the file leaves Teams, and your organization's rules for
Teams do not protect it. **I understand** accepts it one time.
**Options > Privacy > Show the export notice again** shows it again.

## Import a transcript file

**Import file** in the side panel opens a transcript file that you already have:

- a WebVTT file (`.vtt`), for example the transcript that Teams lets you download;
- a JSON file: a Recap Export JSON export, or the transcript JSON of Teams/Stream.

Files can be up to 2 MiB and contain up to 5,000 transcript lines. Each import opens a new meeting. It does not replace a saved meeting with the same title. Screenshot images belong to the original local meeting; importing its JSON does not attach those images.

All formats, filters, speaker renames, bookmarks, notes, and Ask AI work on the imported
file. **Save to library** keeps it in Saved meetings.

## Options reference

Open the options with toolbar icon > **Options**. Everything saves when you change it, and
"Saved." shows at the top. If your organization manages some settings, a box at the top lists
them, and those controls are off.

### Export

| Setting | Default | What it does |
| --- | --- | --- |
| Default format | Markdown | The format of the page control, the popup, the shortcuts, and the download at the end of a meeting. |
| File name template | `{title}_{date}` | The name of each file. Tokens: `{title}`, `{date}`, `{time}`, `{format}`. |
| Include timestamps | On | See [Format options](#format-options). |
| Include the header | On | See [Format options](#format-options). |
| Include the participant list | On | See [Participants](#participants). |
| Include the meeting notes of Ask AI (at the top) | On | See [Meeting notes](#meeting-notes). |
| Include screenshots of shared content | On | See [Screenshots of shared content](#screenshots-of-shared-content). |
| Take screenshots automatically when someone shares | Off | See [Automatic screenshots](#automatic-screenshots). |
| Join consecutive lines of one speaker | On | See [Format options](#format-options). |
| Chunk size (tokens) | 6000 | The size of each part of **Chunked AI text**. One token is about 4 characters. |
| Chunk overlap (tokens) | 200 | How much of the end of a part repeats at the start of the next, so no idea is cut in two. |

### Privacy

| Setting | Default | What it does |
| --- | --- | --- |
| Remove email addresses | Off | See [Privacy](#privacy). |
| Remove phone numbers | Off | |
| Hide speaker names | Off | |
| Custom redaction patterns | Empty | Regular expressions, one on each line. |
| Show the export notice again | (button) | The notice shows before the next export. |

### Page

| Setting | Default | What it does |
| --- | --- | --- |
| Show the Copy and Download control on the Teams page | On | Off hides the page control. The side panel, popup, and shortcuts still work. |

### Live captions

| Setting | Default | What it does |
| --- | --- | --- |
| Record the live captions of a meeting | On | Keeps each caption line while captions are on. |
| Warn me in a meeting when the live captions are off | On | The captions-off warning with **Turn on captions**. |

### Saved meetings

| Setting | Default | What it does |
| --- | --- | --- |
| Save meetings on this computer | On | Saves each caption recording as the meeting goes, and each complete recap capture. Off: recordings and captures stay only until the tab or the browser closes. |
| Delete saved meetings after (days) | 30 | 0 keeps them. Your organization can set a maximum. |
| Download the transcript when a meeting ends | Off | Downloads the recording in the default format when you leave the call. |

### Projects

| Setting | What it does |
| --- | --- |
| New meetings go to | The active project. |
| Each project: name, background, **Quick questions for** the project, **Delete project** | See [Projects](#projects). |
| **Add project** | Creates a project. |

### Ask AI

| Setting | Default | What it does |
| --- | --- | --- |
| Turn on Ask AI | Off | Shows Ask AI in the side panel and the line menu. |
| Provider | Claude (Anthropic) | Claude (Anthropic) or ChatGPT (OpenAI). |
| API key: **Save key**, **Test key**, **Remove key** | No key | One key for each provider. The key stays in this profile. The Teams page never gets it. |
| Model | Claude Opus 5.5 / GPT-6.2 Sol | One model for each provider. See [Choose a model](#choose-a-model-and-an-effort). |
| **Refresh the model list** | (button) | Adds the models that your key can use, new ones included. |
| Direct access / **Turn off direct access** | Asked when you save a key | The permission for the provider's API host. |
| Keep the keys after the browser closes | On | Off: the keys are kept only until the browser closes. |
| Effort | Low | |
| Let the AI search the web | On | For **Research**, **Verify**, and **Cite**. |
| Show the Ask AI notice again | (button) | |
| Your quick questions | None | Your own buttons in Ask AI. See [Your own quick questions](#your-own-quick-questions). |

### Alerts

| Setting | Default | What it does |
| --- | --- | --- |
| Alert me when someone says | Empty | One keyword or phrase on each line. |
| Turn on desktop alerts | Off | Asks Chrome for the notifications permission. |

### More sites

The extension always runs on teams.microsoft.com and teams.cloud.microsoft. Grant access only to
the sites you use:

- **Teams for GCC High** (gov.teams.microsoft.us)
- **Teams for DoD** (dod.teams.microsoft.us)
- **SharePoint frames**: only if the transcript panel is in a SharePoint frame.

**Grant access** asks Chrome; **Remove access** takes it back.

### Experimental: network capture

See [Network capture](#network-capture-experimental). Off by default.

### Advanced: custom selectors

Use these when Teams changes its page and the built-in adapters find no transcript. You do not
need a new version of the extension.

1. Open the transcript panel in Teams.
2. Right-click one transcript line and select **Inspect**.
3. Find a CSS selector for each part, and write it in the options:
   - **row**: one transcript line, for example `[id^="sub-entry-"]`. Empty turns the custom
     adapter off.
   - **speaker**: the speaker name in a line.
   - **timestamp**: the time in a line.
   - **text**: the spoken text in a line.
   - **scroller**: the element that scrolls the list (optional).
4. Load the Teams tab again and capture.

## Diagnostics

**Diagnostics** at the bottom of the side panel shows a report for problem reports: the
extension version, the browser, what the tab found, which adapter ran, the line and speaker
counts, the warnings, and the settings that matter. It has **no transcript text and no names**.
**Copy diagnostics** copies it.

## Use the JSON export in code

The JSON export is the full model of the meeting:

```json
{
  "schema": 1,
  "meeting": { "title": "Weekly sync", "start": "2026-12-16T15:00:00Z", "durationSec": 128 },
  "speakers": [{ "id": "s1", "name": "Ana Ruiz" }, { "id": "s2", "name": "Sam Lee" }],
  "segments": [
    { "i": 0, "speaker": "s1", "startMs": 0, "endMs": 1000, "text": "Welcome, everyone.", "endEstimated": true }
  ],
  "notes": ["[1:10] Note: Ask about Q3."],
  "tasks": ["[2:05] Ana Ruiz: Sam will send the budget by Friday."]
}
```

For example, the talk time of each speaker in Python:

```python
import json
import pandas as pd

model = json.load(open("Weekly_sync_2026-12-16.json"))
names = {speaker["id"]: speaker["name"] for speaker in model["speakers"]}
segments = pd.DataFrame(model["segments"])
talk_ms = (segments["endMs"] - segments["startMs"]).groupby(segments["speaker"].map(names)).sum()
print(talk_ms.sort_values(ascending=False) / 60000)  # minutes
```

## Privacy and security

- **No server.** The extension makes no network requests, except Ask AI when you turn it on.
  The manifest's content security policy permits only `https://api.anthropic.com` and
  `https://api.openai.com`, so a reviewer can verify that no other host is possible. Only the
  side panel and the options page call these APIs; the content script on the Teams page has no
  access to the keys.
- **Ask AI** (off by default) sends the meeting text, your notes, the project background, and
  your question to the selected provider (Anthropic or OpenAI) only when you ask. The privacy
  settings apply first. The API keys are in `chrome.storage.local` of this profile, or, with
  **Keep the keys after the browser closes** off, in `chrome.storage.session` until the browser
  closes.
- **Screenshots** of shared content are JPEG pictures in `chrome.storage.local`, deleted with their meeting. The privacy settings do not change the pictures, and they never go to Ask AI.
- **Settings** stay in `chrome.storage.local`. They do not sync to an account.
- **Per-tab data:** the last capture of each tab and its recorded captions stay in
  `chrome.storage.session`. Chrome deletes them when the browser closes; the extension deletes
  them when the tab closes.
- **Saved meetings** (on by default) keeps each recording, with your bookmarks, notes, and chat,
  in `chrome.storage.local` of this profile until the retention period ends or you delete it.
- **Permissions:** the optional `https://api.anthropic.com/*` and `https://api.openai.com/*`
  host permissions let Chrome skip the CORS check for these APIs; Chrome asks for one when you
  save or test a key of that provider. Desktop
  alerts use the optional `notifications` permission; Chrome asks only when you turn the
  alerts on.
- The extension does not read, store, or send access tokens or cookies.
- Network capture adds one script (`src/injected/observer.ts`, less than 100 lines) to the page.
  It reads only the body of responses whose URL looks like a transcript request.
- The UI code uses no `innerHTML`, so page text cannot become markup.
- CSV export puts an apostrophe before a cell that starts with `=`, `+`, `-`, or `@`, so a
  spreadsheet does not run the cell as a formula.

A saved file is outside Microsoft Teams. Your tenant's retention, data loss prevention, and
eDiscovery rules do not apply to it. Tell the participants when you record captions or send a
meeting to Claude or ChatGPT, and follow your organization's rules.

## For admins

An admin can manage the extension with a Chrome policy (`chrome.storage.managed`): disable
export, copy, caption recording, saved meetings, or Ask AI; permit only one AI provider; limit the formats; force
redaction; set redaction patterns; cap the retention; and replace the export notice. The
[admin guide](docs/ADMIN.md) has the policy keys, an example policy file, and the permissions.

## Troubleshooting and FAQ

**No ON badge, and no page control.**
Load the Teams tab again (the content script starts with the page). Check that you are on
teams.microsoft.com or teams.cloud.microsoft, or grant the site in **More sites**. Then follow
[First test on a real Teams page](#first-test-on-a-real-teams-page).

**The capture says lines are missing.**
Capture again, and do not scroll the transcript panel while the capture runs. For a long
meeting, try [network capture](#network-capture-experimental).

**Are all my meetings saved automatically?**
Yes, with **Save meetings on this computer** on (the default). Live meetings recorded from the
captions are saved every 15 seconds and at the end. Recap transcripts are saved when a capture
is complete. A file that you import is not: select **Save to library**. See
[What is saved automatically](#what-is-saved-automatically).

**Live captions are on, but the line count stays at 0.**
Check that the captions show on the screen. Teams may have changed its caption markup: copy the
diagnostics and report it.

**The meeting did not end in Saved meetings.**
Without the call controls, the extension waits 2 minutes with no captions before it treats the
meeting as ended. The recording is saved every 15 seconds anyway, so nothing is lost.

**Copy does nothing.**
The browser copies only while the page has focus. Select **Copy now**, or use **Download**.

**The side panel shows another tab.**
The side panel follows the active tab. Select the meeting tab. If you opened a saved meeting,
select **Back to this tab**.

**I moved the project folder, and my saved meetings are gone.**
Chrome gives an unpacked extension from a new folder a new identity. Load it from the old folder
again to see the old data.

**Ask AI says the key is refused, but it is new.**
Check that you copied the whole key, that it is a key of the selected provider (a Claude key starts
with `sk-ant-`), and that the account of the key has credits.

**Can Ask AI read meetings from other profiles?**
No. Each profile has its own data and keys.

**Can I use my ChatGPT Plus or Claude Pro subscription?**
No. Ask AI needs an API key, which the provider bills on its own. See
[Set it up](#set-it-up).

**Does Ask AI send anything when I only open the side panel?**
No. Only a question sends data.

**Does the extension work in the Teams desktop app?**
No. Join the meeting in Chrome.

## Development

```text
src/
  core/         model, time, transforms, exporters, parsers, settings, library, Ask AI requests for Claude and OpenAI, model lists (no DOM, no chrome.*)
  content/      content script: adapters, capture loop, caption recorder, meeting detection, page control
  injected/     MAIN-world network observer (optional)
  background/   service worker: storage writes, library, alerts, shortcuts
  sidepanel/    conversation, Ask AI chat, saved meetings, preview, export, import
  popup/        toolbar popup
  options/      options page
  shared/       messages, storage, library, Claude and OpenAI API clients, API keys, clipboard and download actions
tests/
  unit/         Vitest tests of core/, Ask AI, and the model lists
  dom/          jsdom tests of the adapters, the capture loop, the caption recorder, and the conversation
  e2e/          browser test with the built extension, a mock Teams page, and mock Claude and OpenAI APIs
  fixtures/     the mock pages. All content is synthetic.
scripts/        build.sh, release.sh, make-icons.py, update-models.ts
docs/           ADMIN.md
```

```bash
npm test                  # unit and DOM tests
npm run typecheck         # TypeScript
npm run build             # build into dist/
npm run e2e               # browser test; set CHROME to Chrome for Testing or Chromium
scripts/release.sh --e2e  # all checks, then release/recap-export-<version>.zip and a checksum
```

### Build pipeline

GitHub Actions ([`.github/workflows/build.yml`](.github/workflows/build.yml)) runs on each push
to `main` and each pull request: type check, unit and DOM tests, build, the browser test in
Chrome for Testing, and the release ZIP. The ZIP of each run is kept for 30 days as the
**recap-export** artifact of the run (Actions tab > the run > Artifacts).

A successful main build publishes a GitHub release for a new version automatically,
with the tested ZIP and SHA-256 checksum. Pull requests never publish releases.
The pipeline rebuilds and checks that the checked-in `dist/` and root `manifest.json` exactly match.
When runtime files change, bump the version in `package.json`,
`package-lock.json`, and `src/manifest.json`, run `npm run build`, and commit
`dist/` and root `manifest.json` with source changes. The pull-request check requires a new version for
changes to the unpacked extension. Existing releases are not overwritten; a
same-version rebuild must produce the exact existing ZIP. Documentation-only
updates can reuse a version. Do not push manual release tags or commit
`release/` ZIPs.

**Model list updates.** A second workflow
([`.github/workflows/models.yml`](.github/workflows/models.yml)) runs each Monday and on demand
(Actions tab > **Update models** > **Run workflow**). It asks the models endpoints of Anthropic
and OpenAI which models exist, keeps the ones that answer questions (no audio, image, embedding,
or dated snapshot models), and writes them to `src/core/models.json`. When the list changed, it
runs all checks, including the browser test, and commits the new list to `main`; the Build workflow then publishes the bumped patch version. Listing models is free. The workflow needs the repository secrets
`ANTHROPIC_API_KEY` and `OPENAI_API_KEY` (Settings > Secrets and variables > Actions); without
a key it keeps that provider's list. It warns when a provider no longer lists the default model.
Run it on your computer with `ANTHROPIC_API_KEY=... OPENAI_API_KEY=... npm run update-models`.

The build bundles each entry point with esbuild into plain ASCII JavaScript (Chrome refuses some
Unicode in content scripts). The side panel and the options page share one chunk with the
Claude SDK. The output is not minified, so that a reviewer can read it.

When Teams changes its page: save a synthetic fixture of the new structure, add an adapter in
`src/content/adapters/`, and add it to the chain in `adapters/index.ts`. Do not commit real
transcripts.

## Known limits

- The Stream adapter is not verified on a live page. See [Status](#status).
- The recap notes and follow-up tasks (AI notes) of Teams are not captured. The model fields
  `notes` and `tasks` hold your own bookmarks, notes, and action items.
- The request pattern of network capture is not verified on all Teams versions.
- A download from the page control can fail in a sandboxed frame. Use the side panel.
- A timestamp such as `14:32` is read as 14 minutes 32 seconds, not as a 24-hour clock time.
- Live captions: the caption selectors are from one live page (December 2026). If Teams renames
  `data-tid="closed-caption-text"` or `data-tid="author"`, the recorder finds nothing.
- The meeting-end detection and the captions-off warning look for the Teams call controls
  (`#hangup-button` and similar). They are not verified on a live meeting yet.
- **Turn on captions** sends the Teams shortcut to the page. If a Teams version ignores it, the
  button uses the menu; menu labels in other languages than English are not matched.
- Ask AI sends the whole meeting so far with each question. A long meeting costs more for
  each question.
- During a live meeting, a cited line that the captions changed later can show different text
  than the answer quotes.
- Screenshots copy the video of the share in the page. They are not verified on a live meeting, and a share that Teams draws in a protected way cannot be copied.
- Not built yet: Microsoft Graph mode, a Chrome Web Store or Edge Add-ons release.

## License

[MIT](LICENSE): anyone can use, copy, change, and share this code, also in commercial work, if
they keep the copyright and license notice. The software comes with no warranty.
