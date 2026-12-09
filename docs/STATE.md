# Project State

**Branch** main | **HEAD** a4e09a5 | **Updated** 2026-12-09

## Current Objective

Pending. SPEC step 3 (identity refresh, explicit adoption, Add PDF) is done and committed. Proposed next: SPEC step 4 (PDF.js extraction).

## Verified Working

- `npm run build` and `npm test`: 53/53 pass (synthetic fixtures; `yaml` 2.9.1 dev dependency parses in tests).
- `src/frontmatter.ts`: line-splice patch, appends new keys, creates missing frontmatter, keeps CRLF, re-parses to verify; refuses BOM, unclosed fence, duplicates, merge keys, non-mapping YAML.
- Live, Obsidian 1.15.1 + Zotero 10.0.10, `.dev-vault`, Obsidian CLI `eval` clicking the real modals:
  - Unchanged identified note: no prompt, hash and mtime unchanged.
  - Moved note with edited citekey and title: found by identity, two-row preview. Decline was byte-identical; an edit during preview gave a "changed after the preview" conflict; accept changed only those 2 lines, path kept, nothing at the new citekey path.
  - Sparse identity-free note (tags, quoted relation, comment, prose): adopt preview with identity. Decline byte-identical; accept added fields, DOI normalized, body kept, no attachment touched.
  - Note without frontmatter adopted; body intact. Malformed YAML: conflict, no write.
  - Add PDF: reused an identical target copy, made a fresh copy after delete (SHA matches original), rerun said "already links".
  - Add PDF on 2-PDF item: unrelated file at target was a conflict and survived; choosing the stored PDF gave an identical copy. Simulated `vault.process` failure rolled back the copy, retry succeeded.

## Open / Broken / Unverified

- Unit only: DOI conflict on adoption, duplicate identity claims, partial identity, a refreshed field absent from Zotero, Add PDF with a dangling link to target.
- Citekey change made in Zotero itself was not tried live (simulated by editing the note).
- Adoption writes `type: "paper"` quoted (new notes write `type: paper`); same value, cosmetic.
- Add PDF command shows only when the metadata cache sees `zotero_item_key`.
- Missing/unsafe citekey and Unicode-form collisions: unit tests only. UI paging never exercised live (page size 100).

## Active Constraints & Dead Ends

- Zotero returns NFD paths for NFC on-disk names; see the NFC decision in docs/DECISIONS.md.
- The fixture test item has two PDFs: the linked fixture (used by its vault copy) and a stored PDF.
- `.dev-vault` holds two imported papers (restored after the step-3 checks; both re-import as "already in the vault"); two known vaults are named `.dev-vault`, so check `app.vault.adapter.basePath` before CLI writes.
- CLI `eval` takes an expression: wrap async steps in `(async()=>{...})()`, no top-level `return`.
- Zotero drops `localAPI.enabled` from prefs.js when false; re-add the line (Zotero closed) to re-enable.
- Scratch vault only. Keep library responses and real paths out of the repo.

## Immediate Next Step

1. Agree the next objective. If step 4: read docs/SPEC.md "Extract PDF text" and the matching docs/ACCEPTANCE.md checks, then add a bundled PDF.js worker-loading probe to `esbuild.config.mjs`.

## Parking Lot

- Remove the fixture attachment and reset the base directory once extraction checks are done.
- Live paging check through the plugin UI (needs >100 matches or a configurable page size).
