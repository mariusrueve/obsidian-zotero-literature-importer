# Project State

**Branch** main | **HEAD** 62a6151 (tag 1.0.1) | **Updated** 2026-12-10

## Current Objective

Release v1.0.0 to the Community Plugins directory (SPEC Release, ACCEPTANCE Release). Done: rescoped docs, configurable folders and port, Obsidian lint, LICENSE and notices, bundle check, 3-OS CI workflow, user README and CHANGELOG, release workflow. Public repo `mariusrueve/obsidian-zotero-literature-importer` (history anonymized before the first push). Submitted; 1.0.0 failed the source review (`npm ci` EBADENGINE: engines >=24 + engine-strict). 1.0.1 fixes it (engines >=22.13, no engine-strict). Left: the user clicks Publish on the draft listing; then answer any human-review feedback. Windows/Linux: CI accepted (DECISIONS.md).

## Verified Working

- `npm run check` (typecheck, `eslint-plugin-obsidianmd` with 0 warnings, 79 tests + 1 platform skip, build, bundle check): green in CI on ubuntu, macos, windows (Node 24); Windows ran the drive-letter/UNC URL test. Extraction tests also pass locally with `Uint8Array` hex/base64 methods deleted.
- Community scan of 1.0.1: no errors; build verification reproduced release main.js byte-for-byte; attestations pass; only the expected fs warning and vault-enumeration recommendation.
- `npm ci` without flags succeeds on Node 20 and 22; `npm run check` passes on Node 22 and locally.
- Release 1.0.1: Release and CI workflows green, `gh attestation verify main.js` exits 0. Release 1.0.0: assets main.js, manifest.json, styles.css; `gh attestation verify main.js` exits 0; release main.js differs from the fresh-vault-tested build only in the banner version.
- Fresh vault `scratch-vault/` (git-ignored), assets built from a clean clone of origin/main (= local build), Obsidian 1.15.1 + Zotero 10.0.10, every eval guarded by basePath: plugin enabled from scratch; Import paper via the real search modal (stored PDF, SHA-256 equals Zotero original); Extract PDF text with the legacy worker in Obsidian (18 pages, provenance, linked), no fetch/XHR by the plugin, `window.pdfjsLib` untouched and Obsidian's viewer (PDF.js 5.3.34) still renders; re-import and re-extract write nothing (vault hash equal); review Cancel leaves the vault byte-identical, Apply changes only the previewed `title` line and keeps prose; custom folders set via the settings tab: new import and extraction land in `Literature/…`, old derivative stays in place; Add PDF on the old-folder note reports present, on a stripped note copies byte-identically into `Literature/PDFs` and adds two lines; disable/enable without errors.
- Community list (11,447 plugins): no plugin uses the id `zotero-literature-importer` or the name.
- `scripts/check-bundle.mjs` fails on planted `innerHTML =`, `fetch("https:…")`, `globalThis.pdfjsLib =`, and `/Users/` paths.
- Live, Obsidian 1.15.1, `.dev-vault`: declarative settings tab lists 4 settings, all indexed for settings search; `a/../b` shows an inline error and is not saved; a valid folder saves to `data.json`. Port 23999 gives "not reachable at 127.0.0.1:23999"; 23119 pings. Review-table CSS loads from `styles.css`.
- Earlier live acceptance (L13–L23, extraction) on macOS + Zotero 10.0.10: see this file's Git history.

## Open / Broken / Unverified

- Not re-run live in the fresh vault: linked-file PDFs (none in the library since the fixture cleanup; verified live earlier, code path unchanged), multi-PDF choice, offline/disabled errors.
- Lint devDependencies carry 4 moderate `npm audit` findings (dev-only, not bundled).

## Active Constraints & Dead Ends

- The Obsidian CLI targets the focused vault, and `vault=.dev-vault` resolves to the RDKit repo's vault. Guard every live `eval` with `app.vault.adapter.basePath` and abort unless it is this repo's `.dev-vault` (id: `obsidian vaults verbose`).
- CLI `eval` takes an expression: wrap async steps in `(async()=>{...})()`; `require("obsidian")` is unavailable. SuggestModal prompts are `.prompt`; cancel every prompt before the next import.
- `pdfjs-dist` is pinned exactly; the build's `pdfjs-private` patch fails loudly if `globalThis.pdfjsLib = {` moves on upgrade.
- `main.js` stays unminified (2.3 MB with the legacy PDF.js build) for reviewability, like the sibling plugin.
- Tags have no `v` prefix (`.npmrc`); `npm version x.y.z` updates manifest.json and versions.json.
- Better BibTeX ignores `Citation Key:` in Extra; Zotero drops `localAPI.enabled` from prefs.js when false.
- Scratch vault only. Keep library responses, real papers, item keys, and real paths out of the repo.

## Immediate Next Step

1. User clicks Publish at community.obsidian.md/account/plugins/zotero-literature-importer. Address review findings; for fixes, add a CHANGELOG section (release notes come from it), bump with `npm version 1.0.x`, push with `--follow-tags`. Branch review runs only the dependency check.

## Parking Lot

- Bundle cMaps if CJK papers matter (v1 documents it as a limitation).
- A fixture that triggers `pages_failed`.
