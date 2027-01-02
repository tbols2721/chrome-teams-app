# Recap Export: pipeline and maintenance runbook

This document records the repository-specific build, test, security, release and deployment contract. It complements [README.md](README.md) and [AGENTS.md](AGENTS.md).

**Configuration reviewed:** January 1, 2027; default branch main; source commit [8f80aaf3d746](https://github.com/tbols2721/recap-export/tree/8f80aaf3d746a5d5d15ac47e6f8bab402240174f). The checked workflow/scripts and effective branch rules are the source of truth. This is configuration evidence, not a claim of successful execution on all platforms or external services by this documentation change.

## Scope and architecture

Recap Export is a TypeScript MV3 Teams browser extension. It keeps meeting transcripts, live captions, lists, projects, attendance and notes in the user's local Chrome profile and supports local export formats. Optional Ask AI calls the user's selected Anthropic/OpenAI provider using their own key; the user must opt in. [AGENTS.md](AGENTS.md) and [docs/ADMIN.md](docs/ADMIN.md) document policy, storage, source boundaries and administration.

| Layer | Source | Responsibility |
| --- | --- | --- |
| Pure logic | src/core/ | Transcript models/parsers, time, transform and export, library/retention, model catalog, masking/redaction, questions and notes; no DOM or chrome APIs. |
| Page boundary | src/content/, src/injected/ | Teams page selectors, capture/scrolling/live captions/roster, closed-shadow widget, optional network observer. Treat page contents as untrusted; test synthetic mock pages, not a real tenant. |
| Local state | src/background/, src/shared/ | Service worker/library writer and messaging, policies, local storage, key management. |
| UI | src/sidepanel/, src/options/, src/popup/ | Capture controls, transcript rendering, settings, approval, export and optional provider interaction. |
| Delivery | src/manifest.json, build.mjs, dist/, root manifest.json | esbuild emits installable dist and a root manifest pointing to tracked dist files; both are stable delivery paths. |

Exports and Ask AI requests go through the existing privacy transforms (aliases, anonymization, redaction). Do not send unredacted private meeting content, add a new remote host, expand permissions or change user policies without separate review. Root [manifest.json](manifest.json) has Chrome 116 minimum, default Teams host permissions, optional government/SharePoint and provider host permissions, local storage/side-panel/scripting and optional notifications. That is permission capability, not blanket authorization to run a real account or customer-data test.

## Workflow inventory

[Build](.github/workflows/build.yml): push to main, pull requests, workflow_dispatch. Read-only default contents permission; per-ref concurrency cancels an older PR build, not normal main releases. Source jobs use Ubuntu 24.04.

| Job | Time limit | Required behavior |
| --- | --- | --- |
| Build and test | 20 min | Full-history checkout and Node 22/npm cache, locked npm ci, install playwright-core Chromium with dependencies and CHROME. xvfb-run scripts/release.sh --e2e --dist-only executes TypeScript checks, unit/DOM tests, esbuild, dist browser tests, performance budgets and deterministic ZIP. Compare tracked dist and root manifest to regenerated output, reject untracked additions and PR runtime changes without version bump. Upload release/ ZIP/checksum artifact for 30 days. |
| Test clean repository root | 20 min | Separate isolated dependencies and browser, git archive HEAD into temp without node_modules or prior build, set RECAP_EXTENSION_DIR to archive root and run actual Chromium e2e under Xvfb. |
| Secrets and dependency audit | 10 min | Redacted Gitleaks tracked source, complete npm advisory audit at high threshold, synthetic policy and candidate-verifier tests. |
| CodeQL source analysis | 30 min | JS/TS security-extended on src and scripts, full configured scope, strict SARIF gate. |
| Publish the release | 10 min | Needs all four prior jobs; only owner's main ref (not pull_request; successful manual main dispatch can publish). Download tested artifact, verify checksum, re-read authoritative main SHA, then exact existing asset comparison or atomic new tag and release creation. Only this job has contents:write. |

[Update models](.github/workflows/models.yml): Monday 06:17 UTC and workflow_dispatch, serialized model-catalog updates; restricted to exact repository and main ref. Separate read-only generation and restricted write publication jobs. This is a distinct workflow with external provider catalog calls and is not part of a normal documentation PR.

## Local build, tests and packaging

Use Node 22 to match CI, npm, Git, Python 3 and jq. For actual browser test install Playwright testing Chromium and Xvfb where required. Start in temporary checkout/profile, synthetic mock Teams pages only.

~~~sh
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build
npx playwright-core install chromium
export CHROME="$(node -p "require('playwright-core').chromium.executablePath()")"
xvfb-run -a npm run e2e
xvfb-run -a npm run perf
~~~

CI uses npm ci --no-audit --no-fund in build jobs (not the same command as its separate explicit full npm audit). The security job owns advisory audit; the model generation job installs with lifecycle scripts disabled. Vitest covers pure logic and jsdom; browser e2e exercises synthetic fixtures, Chrome extension capture/export and local state; the performance runner checks tests/perf/budgets.json. A successful fixture run is not a verified live Teams rollout. `scripts/release.sh --e2e` checks type/test/build, dist and root browser tests and performance, then packages. CI uses --dist-only because the clean root job independently tests Git archive. No model APIs or production meeting data are required for normal tests.

The release script aligns package.json/src manifest version, builds dist and creates release/recap-export-X.Y.Z.zip using only sorted dist members, fixed metadata and uncompressed ZIP entries. It emits a SHA-256 sidecar. Root manifest points at dist runtime files, no npm or build needed for end users. For runtime changes, bump package.json, package-lock.json and src/manifest.json together, rebuild and commit root manifest plus dist. New PIPELINE.md is outside dist and release packaging. Do not change packaged bytes or bump version solely for this file.

## Release and immutable artifact contract

Publisher obtains version strictly X.Y.Z, verifies local SHA-256 against the exact two-space checksum layout, not a remote-supplied filename. It rechecks current main before writing. If the GitHub version exists, download ZIP and checksum and require exact byte equality; successful identical docs-only builds are no-ops. For a new version, refuse orphan tags; atomically create tag ref at the exact tested SHA, verify ref and current main again, then create a draft with --verify-tag. Verify exact draft identity/body/assets and freshly downloaded byte equality before publishing; confirm readback again afterward. A main change after reservation requires inspection; do not move/delete the existing tag or silently overwrite asset. Release is GitHub distribution only; no Chrome Web Store upload workflow.

## Scheduled catalog update in detail

1. The read-only update job verifies main is the triggering SHA **before** accessing provider keys, audits the full locked dependencies and installs locked packages without lifecycle scripts.
2. npm run update-models reads the model list endpoints only using configured provider keys; a missing provider key skips that provider, per the source workflow. Do not run this from a doc PR or manually contact a provider without explicit approval. No chat/inference or private transcript input is part of this workflow.
3. If src/core/models.json changes, patch version increments, src manifest and README version are aligned, then browser/fixture/performance/package checks run. Stage only the explicit catalog/version/README/dist/root-manifest paths, produce base.sha and binary full-index models.patch under runner temporary storage, upload 1-day artifact. No write permission in this job.
4. publish job accesses only validated artifact from exact base, with contents/write, actions/write and checks/read. [security-gates.py](.github/ci/security-gates.py) validates base SHA, artifact layout and allowlisted staged files; version-only package/manifest changes and expected README/catalog/build paths, rejecting extra changes. Commit the validated index; no downloaded code or untrusted patch may bypass the gate.
5. [verify-candidate.py](.github/ci/verify-candidate.py) requires one direct child of base and current main unchanged, creates a scoped temporary automation branch only if absent, dispatches Build on exact candidate, verifies exact GitHub Actions workflow, job names/IDs/commit SHA/conclusions and provider check-run identities (release must skip on candidate), then non-force fast-forwards main only if base/candidate refs still exact. Dispatch Build on main for the normal gated release. Only delete the temporary ref with an exact conditional lease. No force-push or bypass of main status rules. Current-main races, timeout, mismatched artifact/check or failed job prevent promotion.
6. Verify actual promoted SHA and resulting Build publication separately. A model-list request is a scheduled external read action; do not force reruns or inspect provider credentials for documentation. A no-change update does not publish.

## Security scans and secret handling

- Read-only default workflow permissions, pinned full action revisions and checkout persist-credentials:false. Only named writer jobs carry specific writes. Use built-in github.token mapped to GH_TOKEN only as required. Normal PRs do not inherit model-key publication scope.
- [secret-scan.sh](.github/ci/secret-scan.sh) verifies pinned Gitleaks 8.30.1 SHA-256 and scans clean Git archive of tracked HEAD with default rules, no repository ignores, ignore inline allow comments, fully redacted. Not history, local storage or untracked files.
- npm audit --audit-level=high on full lockfile for prod/dev dependency graph blocks high/critical advisories. CodeQL security-extended on src and scripts, diff-informed disabled, local SARIF and no database upload. [security-gates.py](.github/ci/security-gates.py) rejects high security score >=7, effective error level, malformed or failed analysis. test-security-gates.py and test-verify-candidate.py check policy behavior. This does not audit live Teams DOM, installed extension or provider security.
- The model workflow references repository secret names ANTHROPIC_API_KEY and OPENAI_API_KEY only in the read-only catalog fetch step. These are secret identifiers from the workflow, not a statement they are configured. Do not add/print/test values; use scoped approved provider access, review missing-provider/nonzero failures without showing secrets. Runtime user's own provider credentials are separate, in local Chrome storage under existing settings/policy, never CI inputs or test data. Do not place user keys in source/fixtures, local diagnostics or public exports.
- Release publication uses GitHub's temporary token with contents/write only in release job; model publisher uses its explicit actions/check permissions for the candidate workflow. Do not use PATs or bypass tokens to alter protected main; rotate/revoke compromised credentials and review Git history separately when necessary.

## Change control and effective protection

On January 1, 2027, the effective main rules required the GitHub Actions checks **Build and test**, **Test clean repository root**, **Secrets and dependency audit**, **CodeQL source analysis** with strict up-to-date status policy, branch deletion and non-fast-forward protections. No PR requirement was reported for main; the gated automated catalog path uses its exact-commit mechanism. Use a reviewed pull request for ordinary changes.

Review the actual changed files, exact head SHA and current base. Require all applicable checks success on that exact candidate; if base/HEAD changes, rerun. Do not use an older passing run as approval. No missing or skipped required checks, no force-push, no administrative overrides, no scanner suppression. A release-only job expected to skip on PR is not itself a missing gate. Check the resulting main run separately. Rules may evolve; inspect current effective rules before publication.
## Local deployment and recovery

Use repository root containing root manifest.json and tracked dist/; keep an existing dist/ installation if that is the established folder. In Chrome 116+, Developer mode, Load unpacked (or drag the directory), then update with git pull --ff-only and Reload in Chrome. Keep the same absolute folder and profile for local settings/state and refresh open Teams tabs. Do not remove/reinstall an existing extension merely to update. Alternatively use verified GitHub release ZIP extracted to a stable folder. Verify ZIP SHA-256 sidecar before install. A real Teams tenant, GCC High/DOD or SharePoint capture, AI call or API key test requires separate explicit user approval; local fixtures are CI evidence only. No upstream Chrome store publication or account access.

- If dist regeneration differs, verify correct Node and lockfile then rebuild in isolated checkout and inspect root/manifest version alignment.
- If root check fails but dist passes, inspect root manifest paths and tracked runtime; do not replace the user's loaded folder with a new extension ID.
- If capture selectors break on live Teams, reproduce synthetic DOM issue without collecting transcript/customer data. A partial capture is not a complete export.
- On publication digest mismatch or main/tag race, stop and inspect immutable artifact metadata and release state, not overwrite prior bytes.
- If scheduled model automation cannot verify candidate or base changed, leave current main and existing catalog as-is; review a fresh candidate after rerunning exact checks.
## Evidence and recovery

Record exact base/head/merged SHA, Actions URL and failing step, redacted diagnostic output, tool version, what environment and fixture was used, and whether a release/install was actually performed. A passing source test does not imply live account/platform behavior or a successful deployment. Keep user data and credential values out of issues, logs, committed examples and artifacts. Do not weaken checks, rewrite tags or overwrite previously published assets to make a run pass. Preserve prior installed files until the new artifact is verified. Escalate a material operational or rights change for its own review.

## Changelog acceptance

`changelog.json` is the single source of installed-version release notes. `CHANGELOG.md`, the packaged offline history page and GitHub release body are generated from it. Historical entries summarize actual published tags (v0.4.0 through v0.7.3), not commit-author names, raw provider responses, private meeting content or generated PR metadata. New entries use plain original summaries reviewed for accuracy/privacy; dates are UTC source-note or historical release dates. The ledger is not a claim that every historical fix was independently retested today.

Before changing runtime, update the version in `package.json`, `package-lock.json`, `src/manifest.json`, README's version line and the leading row in `changelog.json`. Run `python3 -B scripts/changelog.py --sync-doc` to generate canonical formatting and Markdown, then `python3 -B scripts/changelog.py --check`, `python3 -B tests/changelog_test.py`, `npm run typecheck`, `npm test`, and `npm run build`. The Python 3 standard-library validator/generator is a developer-build requirement; users still load the checked-in repository root or existing `dist/` folder and update with Git pull/Chrome Reload, without Python, npm or a new installation. `build.mjs` checks the canonical ledger and generates only local `dist/changelog/{history.json,index.html}`; the popup and Options link there, with no new Chrome permissions, service-worker access or remote fetch. Commit rebuilt root manifest and `dist/`. The normal source, root-load, CodeQL, dependency and secret gates remain required.

`scripts/release.sh` validates the exact ZIP against the source ledger. The release job rechecks the artifact, renders the install and version-specific note body, passes the exact body to `gh release create --draft`, pins the numeric release ID from the authenticated paginated release list, verifies exact uploaded asset IDs/names/sizes/REST SHA-256 digests, notes and both re-downloaded asset bytes by numeric ID before PATCHing that same release ID public, then verifies the same public state again. An already reserved complete draft for the same exact source may resume only after identical evidence; an orphan, incomplete, mismatched or stale-main draft fails closed for manual review. It no longer adds automatically generated remote contributor/PR notes. Identical current-version artifacts and body may be reused; an immutable published version is never overwritten. Historical releases are not modified to retrofit a new note format. `tests/e2e/changelog.mjs` exercises actual installed history, exact current/prior notes, popup keyboard navigation, Options return, offline reload and narrow/large text in both the root and `dist/` installations.

The scheduled model update has one explicit exception to manual note editing: a successful changed model list appends a single constant note for the new patch version using the catalog's UTC date. No model ID, label or provider response is inserted in release notes. The existing trusted-base index-only gate requires the exact new row and identical earlier history, generated Markdown and both installed history files; refuses unrelated source changes, unexpected data, tampered past notes or page bytes. Its exact candidate Build checks still must succeed before fast-forward and gated release. No model provider or credential access is needed to test the synthetic fixtures.

The validator checks exact schema, duplicate keys, canonical bytes, strict semver/order/date, plain text and common markup/URL/PII shapes. It bounds the ZIP and rejects ambiguous/NUL member names, drive/stream colons, case/normalization collisions, nonregular modes and unsafe paths, checks local headers and CRC, requires exact current ledger and HTML bytes, and checks release body readback. The synthetic publisher tests simulate new draft, exact draft resume, public no-op, changed body/assets, same-size digest mismatch, replacement release ID, stale main and orphan tag with no real GitHub calls. Human review still decides whether prose contains identifying information or an unsupported historical claim.
