# AGENTS.md

Instructions for AI coding agents (and people) who maintain this repository. Read this file
before you change anything. The user guide is [README.md](README.md); the admin guide is
[docs/ADMIN.md](docs/ADMIN.md).

## The project

Recap Export is a Chrome extension (Manifest V3, TypeScript) for Microsoft Teams in the browser.
It exports recap transcripts, records live captions, keeps meetings in a local library sorted
into projects, and (optional, the user's own key) asks Claude or ChatGPT about a meeting
(**Ask AI**).

Its promises to users, which every change must keep:

- **Local first.** No server. The only network destinations are `https://api.anthropic.com`
  and `https://api.openai.com`, and only when the user turned on Ask AI and asks a question (or
  tests a key or refreshes the model list in the options).
- **Privacy settings apply before anything leaves.** Exports and Ask AI requests go through
  `prepare()` (aliases, anonymization, redaction).
- **The user's data stays in their Chrome profile.** Nothing syncs.

## Layout

```text
src/
  core/         pure logic: model, time, transforms, exporters, parsers, settings,
                library (ids, projects, retention), sync (live updates),
                ai (Claude request and answer),
                ai-openai (OpenAI request and answer), models + models.json (providers,
                model list), model-filter (shared with scripts/update-models.ts),
                participants (roster and attendance entries, merge, export lines),
                questions (quick questions), notes (meeting notes templates and
                parsing), search (search across saved meetings), screenshots.
                No DOM, no chrome.* APIs. Most unit tests are here.
  content/      content script (IIFE, isolated world, all frames): adapters/ (custom,
                Stream selectors, heuristic), capture.ts (scroll capture), captions.ts
                (live caption recorder), meeting.ts (call detection, turn on captions),
                roster.ts (People panel and attendance report),
                widget.ts (page control in a closed shadow root), main.ts (wiring)
  injected/     MAIN-world network observer (optional network capture)
  background/   service worker: the only writer of the library, alerts, shortcuts, badge
  sidepanel/    panel.ts (layout, Chrome listeners, start), state.ts (shared state and its
                events: settings, model, lines, library, ai), source.ts (which transcript
                shows), view.ts (the conversation and the render of each change),
                annotations.ts, one module per section (capture, participants,
                meeting-notes, shots, ai, saved, export, diagnostics), ui.ts (helpers),
                conversation.ts (live view, line menu), chat.ts (Ask AI chat),
                screenshots.ts (gallery)
  options/      options page
  popup/        toolbar popup
  shared/       messages, store (settings, policy), library (storage), keys (API keys),
                claude and openai (API clients), ask (one question to the selected
                provider), dom (el() builder), actions (copy, download)
  manifest.json, managed-schema.json, ui.css, icons/
tests/
  unit/         Vitest, node environment
  dom/          Vitest, jsdom (`// @vitest-environment jsdom`)
  e2e/run.mjs   Playwright with the built extension in Chrome for Testing
  perf/run.mjs  speed test (budgets.json: the limits)
  fixtures/     mock Teams pages. Synthetic content only.
scripts/        build.sh, update.sh (pull and build a user's copy), release.sh, make-icons.py,
                update-models.ts
.github/workflows/build.yml   CI and releases
.github/workflows/models.yml  weekly update of the built-in model list
```

## Commands

```bash
npm ci                    # install (Node 20 or later; CI uses 22)
npm run typecheck         # tsc --noEmit
npm test                  # unit and DOM tests (Vitest)
npm run build             # esbuild into dist/
CHROME=/path/to/chrome npm run e2e   # browser test; needs a build first
CHROME=/path/to/chrome npm run perf  # speed test against tests/perf/budgets.json; needs a build
scripts/release.sh --e2e  # everything, then release/recap-export-<version>.zip and .sha256
ANTHROPIC_API_KEY=... OPENAI_API_KEY=... npm run update-models   # refresh src/core/models.json
```

Get a Chrome for the browser test with `npx playwright-core install chromium`; its path is
`node -p "require('playwright-core').chromium.executablePath()"`. On a machine with no display,
run the browser test with `xvfb-run -a`.

Load `dist/` with **Load unpacked** on `chrome://extensions` to try a change by hand.

## Rules

### Code

- **`src/core` stays pure**: no DOM, no `chrome.*`. Put logic there and test it there.
- **No `innerHTML`**, no `insertAdjacentHTML`, no `outerHTML` assignment. Build UI with `el()`
  from `src/shared/dom.ts`. Page text and AI answers must never become markup.
- **The build output must be ASCII** (Chrome refuses some Unicode in content scripts). The
  build fails otherwise. In source strings, non-ASCII characters are fine (esbuild escapes
  them), but prefer `…` style escapes in new code. Packages are escaped by the
  `ascii-packages` plugin in `build.mjs`.
- **The service worker is the only writer of the library.** Writes go through `serial()` in
  `src/shared/library.ts`, from a message handler in `src/background/worker.ts`. Pages read
  storage directly and send messages to change it.
- **The side panel is one module per section.** A section keeps its elements and subscribes to
  the events of `state.ts` (`on('model', ...)`) or to the render pass (`onRender` in `view.ts`).
  `panel.ts` only puts the sections in the page and connects Chrome events. Imports go one way
  (no cycles): `state`/`ui` <- `annotations` <- `view` <- `source` <- the sections <- `panel`.
- **Settings and policy are sanitized.** A new setting goes into `Settings`, `DEFAULT_SETTINGS`,
  and `sanitizeSettings()` in `src/core/settings.ts`. A new policy key also goes into
  `src/managed-schema.json` and the policy table of `docs/ADMIN.md`.
- **Messages** are typed in `src/shared/messages.ts`. Add new types there.
- **Storage keys** (chrome.storage.local unless noted): `settings`, `library:index`,
  `library:t:<id>`, `library:projects`, `notes:<id>`, `chat:<id>`, `ai:key` (the Claude key) and
  `ai:key:openai` (local, or session when the user does not keep the keys), `ai:models:<provider>`
  (the model list of the user's last refresh), `shot:<id>` (a screenshot, a JPEG data URL) and
  `shots:index` (screenshot ids with their times, for the clean-up), `library:deleted` (session). Deleting a meeting must
  delete its `notes:`, `chat:`, and `shot:` keys too; retention and the `libraryDisabled` purge cover them.
- **Live updates send only what changed.** In a meeting, the content script sends the captions
  each second. The worker keeps each tab's transcript in memory with a revision
  (`src/core/sync.ts`); `model-captured` with `base` and `get-model` with `since` carry only the
  lines after the ones that stayed. When a side does not have the revision, it sends or asks for
  all of it. Do not send the whole transcript on each update again.
- **Content security policy**: `connect-src https://api.anthropic.com https://api.openai.com`
  for extension pages. Do not add other hosts. Do not call the AI APIs from the content script
  or the service worker, and never send an API key to a page.
- Match the style around you: TypeScript strict, small functions, comments that say why.

### Ask AI: Claude API

- Use the official SDK `@anthropic-ai/sdk` in browser mode (`dangerouslyAllowBrowser: true`,
  the key is the user's own and stays in their profile). SDK 1.x sends the key as
  `Authorization: Bearer`.
- Requests are built by pure functions in `src/core/ai.ts` (tested in `tests/unit/ai.test.ts`);
  the client and the streaming are in `src/shared/claude.ts`.
- The transcript goes as `document`s of `CHUNK_LINES` (200) lines, one content block for each
  line, citations on. A citation's `document_index` and block index map back to the segment key
  through `blockIndex()`. Keep that mapping if you change the documents.
- Keep the request cache-stable (caching is a prefix match): the system prompt, the project, the
  documents, then what changes (line count, participants, notes in "About this meeting"), then
  the chat. Cache breakpoints go on the last two documents that cannot change (a caption
  recording's last 20 lines can). `tests/unit/ai.test.ts` checks that the cached prefix stays
  byte-identical when lines are added; the OpenAI request keeps the same order.
- Model ids, prices, the web search tool version, and the fallback beta are in `src/core/ai.ts`.
  API details change: **check the current Claude API documentation before you change a model
  id, a tool version, a beta header, or a price**, and do not guess SDK names; read the
  installed SDK's types.
- The default is `claude-opus-5-5` at `low` effort. `fallbacks: "default"` is sent only for
  models that support it (Opus and Sonnet, not Haiku).
- Nothing is sent before the user asks, and the first question to each provider shows a notice.

### Ask AI: OpenAI API

- Use the official SDK `openai` in browser mode (`dangerouslyAllowBrowser: true`) with the
  Responses API: `responses.stream()` and `finalResponse()`, in `src/shared/openai.ts`.
- Requests and answers are pure functions in `src/core/ai-openai.ts` (tested in
  `tests/unit/ai-openai.test.ts`). OpenAI has no document citations: each line goes with its
  number (`[L12]`), the instructions ask the model to cite these numbers, and
  `readOpenAIAnswer` turns them into the same line sources as the Claude path. Web sources come
  from `url_citation` annotations. Requests send `store: false`.
- OpenAI prices are not built in; the answer shows its tokens (`Answer.cost` is `null`). Add a
  price only from OpenAI's pricing page.
- `src/shared/ask.ts` picks the provider; the side panel and the options call only it and
  `src/shared/keys.ts`.

### Model lists

- `src/core/models.json` is the built-in list. The **Update models** workflow
  (`.github/workflows/models.yml`, weekly and on demand) rewrites it with
  `scripts/update-models.ts` from the models endpoints and commits it to `main` after all checks
  pass. Do not edit it by hand except to fix a wrong entry; the next run rewrites it.
- The filter (which models answer questions) is `src/core/model-filter.ts`, shared by the
  script and the options (**Refresh the model list**). It has no imports, so that Node runs it
  with type stripping. When a provider adds a kind of model that cannot answer (audio, image,
  and so on), add it to the filter and to `tests/unit/models.test.ts`.
- The defaults (`PROVIDERS` in `src/core/models.ts`) and the notes and Claude prices are code,
  not data: the workflow warns when a provider no longer lists a default; change it then.
- A setting accepts any valid model id, so a model from a refresh stays selected.

### Tests

- Every change comes with tests: unit tests for `core/`, DOM tests for UI behavior, and a step
  in `tests/e2e/run.mjs` for a flow across pages.
- The browser test fails on any console error or content security policy violation.
- It mocks Teams with `context.route('https://teams.microsoft.com/**')`, the Claude API with
  `context.route('https://api.anthropic.com/**')`, and the OpenAI API with
  `context.route('https://api.openai.com/**')` (streamed answers from server-sent events).
  The page control is in a closed shadow root; the test reads it through the DevTools protocol
  (`widgetText`, `widgetClick`).
- **Speed:** `tests/perf/run.mjs` measures the startup code, the panel with 3,000 lines, live
  updates, and the search; `--check` compares with `tests/perf/budgets.json` (`release.sh --e2e`
  and CI run it). Sizes have tight budgets, times loose ones (CI is noisy). `--profile` prints the
  functions that take the time. A change that makes something slower raises its budget only
  with a reason in the commit.
- jsdom has no layout: stub `Element.prototype.scrollIntoView` in DOM tests that need it.
- Time and date code must pass in other time zones: `TZ=Asia/Tokyo npm test`,
  `TZ=Pacific/Kiritimati npm test`.
- **Fixtures and tests use invented names and text only.** Never commit a real transcript, a
  real person's name, an email address, or an API key. Use values like `sk-ant-test-e2e`.

### Docs

- A change that users see updates `README.md` (the guide, the options reference, and the
  status table if a test status changed). An admin-facing change updates `docs/ADMIN.md`.
- Write the docs in short, plain sentences, with the exact labels of the UI in bold.
- Say what is tested and what is not. Do not claim that something works on a live Teams page
  unless it was tested there.

## CI and releases

`.github/workflows/build.yml`:

- **On each push to `main` and each pull request:** `npm ci`, install Chrome for Testing, then
  `xvfb-run -a scripts/release.sh --e2e` (type check, tests, build, browser test, ZIP). The ZIP
  is kept as the `recap-export` artifact for 30 days.
- **On a tag `v*`:** the same, then the release job checks that the tag equals `v` + the
  `package.json` version, and publishes the GitHub release with the ZIP and its `.sha256`.

To release version X.Y.Z:

1. Set `"version": "X.Y.Z"` in both `package.json` and `src/manifest.json` (`release.sh` fails
   if they differ). Update the README status line. Commit and push to `main`.
2. Wait for the build of that commit to pass.
3. `git tag vX.Y.Z && git push origin vX.Y.Z` in this repository.
4. Watch the run (`gh run watch`), then check the release page and its ZIP.

Do not publish releases by hand, and do not commit `dist/` or `release/`.

`.github/workflows/models.yml` (**Update models**): each Monday and on demand. It needs the
repository secrets `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` (a missing key skips that provider)
and commits as `github-actions[bot]`. Pull before you work: it can add commits to `main`.

## Commits

- Small, focused commits with a summary line in the imperative ("Add projects to Saved
  meetings") and a body that says why.
- Commits in this repository use the author's GitHub no-reply address, never a private email.
- Run `npm run typecheck`, `npm test`, `npm run build`, and the browser test before you push to
  `main`. CI runs them again.
- Never commit secrets: no API keys, tokens, `.env` files, or real meeting content.

## Checklist for a change

1. Read the code you change and its tests.
2. Make the change; keep `src/core` pure and the UI on `el()`.
3. Add or update tests (unit, DOM, browser test).
4. Update `README.md` / `docs/ADMIN.md` for anything users or admins see.
5. Run the type check, the tests, the build, and the browser test.
6. Commit and push; check that CI passes.

## Not verified on live pages

Keep these in mind when a user reports a problem; they are listed in the README status table:

- the Stream adapter on a live recap transcript;
- the call-control selectors (meeting start and end), **Turn on captions**, desktop alerts;
- Ask AI against the real Claude API and the real OpenAI API (tested against mocks);
- the People panel and attendance report reader (`src/content/roster.ts`, tested against
  `tests/fixtures/roster.ts` and the mock meeting with `people=1`);
- screenshots of shared content (`src/content/share.ts`: the share area by its labels, then a
  frame of its video), tested against the mock meeting with `share=1` (a canvas stream).

When Teams changes its page: write a synthetic fixture of the new structure, add an adapter in
`src/content/adapters/`, add it to the chain in `adapters/index.ts`, and test it.
