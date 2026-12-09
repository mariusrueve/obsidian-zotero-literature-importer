# Project State

**Branch** main | **HEAD** d47bd41 | **Updated** 2026-12-09

## Current Objective

Release v1.0.0 to the Community Plugins directory (SPEC Release, ACCEPTANCE Release). Done: rescoped docs, configurable folders and port, Obsidian lint, LICENSE and notices, bundle check, 3-OS CI workflow, user README and CHANGELOG, release workflow. Public repo `mariusrueve/obsidian-zotero-literature-importer` (history anonymized before the first push). Left: fresh-vault check of the packaged plugin, Windows/Linux live smoke, tag 1.0.0, portal submission.

## Verified Working

- `npm run check` (typecheck, `eslint-plugin-obsidianmd` with 0 warnings, 79 tests + 1 platform skip, build, bundle check): green in CI on ubuntu, macos, windows (Node 24); Windows ran the drive-letter/UNC URL test. Extraction tests also pass locally with `Uint8Array` hex/base64 methods deleted.
- Community list (11,447 plugins): no plugin uses the id `zotero-literature-importer` or the name.
- `scripts/check-bundle.mjs` fails on planted `innerHTML =`, `fetch("https:…")`, `globalThis.pdfjsLib =`, and `/Users/` paths.
- Live, Obsidian 1.15.1, `.dev-vault`: declarative settings tab lists 4 settings, all indexed for settings search; `a/../b` shows an inline error and is not saved; a valid folder saves to `data.json`. Port 23999 gives "not reachable at 127.0.0.1:23999"; 23119 pings. Review-table CSS loads from `styles.css`.
- Earlier live acceptance (L13–L23, extraction) on macOS + Zotero 10.0.10: see this file's Git history.

## Open / Broken / Unverified

- The packaged plugin with the legacy PDF.js worker has not run in Obsidian yet (the CLI targeted another vault); the fresh-vault check covers it.
- Windows and Linux live smoke (import stored + linked PDF, Add PDF, extract, cancel leaves vault unchanged): needs a machine or VM from the user.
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

1. Fresh-vault check: new empty vault, copy `main.js`, `manifest.json`, `styles.css` into its plugin folder, enable, run Import paper (stored and linked PDF), Add PDF, Extract PDF text with default and custom folders. Then `npm version 1.0.0` and `git push --follow-tags`.

## Parking Lot

- Bundle cMaps if CJK papers matter (v1 documents it as a limitation).
- A fixture that triggers `pages_failed`.
