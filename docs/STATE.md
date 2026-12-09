# Project State

**Branch** main | **HEAD** ae9fce5 | **Updated** 2026-12-09

## Current Objective

Pending. The build and import milestone (docs/ACCEPTANCE.md) is done; agree the next objective. Proposed: SPEC "Implementation order" step 3 (identity refresh, explicit adoption, Add PDF).

## Verified Working

- `npm run build` (typecheck + esbuild) and `npm test`: 28/28 pass (synthetic fixtures, node:test, Node 26).
- Live, Obsidian 1.15.1 + Zotero 10.0.10, scratch vault `.dev-vault`, driven via Obsidian CLI `eval`:
  - Plugin loads, no captured errors. Search modal finds the fixture by title, surname, and citekey (rank 0).
  - Linked (from a 2-PDF item) and stored imports: SHA-256 identical to Zotero originals; `pdf` links open in the PDF viewer.
  - 2-PDF prompt: cancel writes nothing; choosing one copies only it. No-PDF item: decline writes nothing; accept writes note without `pdf`.
  - Unrelated target PDF and case-variant note name: conflict, vault unchanged. Simulated note write failure after copy: rollback, retry yields one pair.
  - Overlapping attempts: one created, one "already in the vault". Re-import: no writes; a moved/renamed note is found by identity.
  - Zotero quit: ECONNREFUSED notice. Local API disabled: 403 recovery notice. Neither opens search or writes.
- Client paging live: page size 5 over 37 items finds the last item by exact citekey.
- Identity is `zotero_library: "user"` + item key: id 0 imports, group items refused (tests); both dev-vault papers re-imported live, identical, re-import finds them.

## Open / Broken / Unverified

- Missing/unsafe citekey and Unicode-form collisions: unit tests only (all live items have safe ASCII keys).
- Plugin page size is 100, so the UI never paged live (37 items); paging proven via client only.
- Opening the original from Zotero after import not exercised in Zotero's UI (file confirmed present and identical).
- Identity-free note at target and existing identity stop with a conflict / "already in vault"; refresh and adoption are not built.

## Active Constraints & Dead Ends

- Zotero returns NFD paths for NFC on-disk names; see the NFC decision in docs/DECISIONS.md.
- Fixture: `~/ZoteroLinkedTest/Linked Tëst Paper.pdf` (2 pages), linked base-relative under a test item that also has a stored PDF.
- `.dev-vault` holds two imported papers; two known vaults are named `.dev-vault`, so check `app.vault.adapter.basePath` before CLI writes.
- Zotero drops `localAPI.enabled` from prefs.js when false; re-add the line (Zotero closed) to re-enable.
- `vault.delete(folder)` needs `force=true` even for an empty folder.
- Scratch vault only. Keep library responses and real paths out of the repo.

## Immediate Next Step

1. Agree the next objective. If step 3: read docs/SPEC.md "Import, refresh, and adoption" and the "Preserve existing work" checks, then start a pure frontmatter patch module in `src/` with synthetic tests.

## Parking Lot

- Remove the fixture attachment and reset the base directory once Add PDF checks are done.
- Live paging check through the plugin UI (needs >100 matches or a configurable page size).
