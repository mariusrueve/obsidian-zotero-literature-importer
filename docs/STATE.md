# Project State

**Branch** main | **HEAD** d83f76f | **Updated** 2026-12-09

## Current Objective

Release v1.0.0 to the Community Plugins directory (SPEC Release, ACCEPTANCE Release). Plan: rescope docs → configurable folders → Obsidian lint → minify, LICENSE, notices → 3-OS CI → user README → release pipeline and history privacy check → tag, fresh-vault check, portal submission. Reuse the setup of `mariusrueve/obsidian-rdkit-structures`.

## Verified Working

- Fixture cleanup: `.dev-vault` has no `fx*` files and no reference to them or `ATTKEYAA`; first paper's note is metadata-only (its PDF was the fixture). Zotero has no linked-file attachments; prefs.js has no `baseAttachmentPath`; `~/ZoteroLinkedTest` deleted.
- `npm run build` and `npm test`: 68/68 pass. Installed `.dev-vault` main.js is byte-identical to the HEAD build.
- Live, Obsidian 1.15.1 + Zotero 10.0.10, `.dev-vault`, CLI `eval` driving the real modals; vault hashed before/after each run (contract and extraction lines passed earlier; see this file's Git history):
  - L13: with page size patched to 5 in the installed copy only, search "2026" listed all 17 matches over 4 pages; exact citekey from page 4 ranked first.
  - L14: stored and linked originals open in Zotero's reader via `zotero://open-pdf`.
  - L15: stored file renamed away: "No readable PDF" names the missing file; cancel writes nothing; metadata-only note has no `pdf`/attachment key.
  - L16: citekey with `^`: conflict, no write. Non-ASCII key `müllerTest2021`: NFC note and PDF, PDF SHA equals original. NFD-named note at target: adoption prompt; NFD unrelated PDF: conflict.
  - L20: citekey changed in Zotero: note found by identity, one-row preview, only the citekey line changed, path kept, rerun "already in the vault".
  - L21: refresh of a note with prose, quoted relation, tags, custom YAML, and `publication` absent in Zotero: only `title` previewed and changed.
  - L22: duplicate claims, other identity, partial identity, DOI conflict on adoption: each a conflict, vault unchanged. Partial-identity message fixed in 5f2bdd5.
  - L23: Add PDF with a dangling link: copy restored byte-identical, note unchanged.

## Open / Broken / Unverified

- Missing citekey and distinct-path Unicode-form collision: unit only, unreachable live (see DECISIONS.md).
- Fixture attachment `ATTKEYAA` is in Zotero's Trash, not purged; its path is now absolute to a deleted file. Harmless; delete it from the Trash.
- `pages_failed` extraction has no triggering fixture. CJK cMaps are not bundled. `main.js` is 2.0 MB.

## Active Constraints & Dead Ends

- `pdfjs-dist` is pinned exactly; the build's `pdfjs-private` patch fails loudly if `globalThis.pdfjsLib = {` moves on upgrade.
- Two local vaults are named `.dev-vault`: open ours with `open "obsidian://open?vault=VAULT_ID"`, then check `app.vault.adapter.basePath`.
- CLI `eval` takes an expression: wrap async steps in `(async()=>{...})()`. SuggestModal prompts are `.prompt`, not `.modal`; cancel every prompt before the next import, or the serializer queues it.
- This Better BibTeX ignores `Citation Key:` in Extra; edit the native Citation Key field to change a key.
- Zotero drops `localAPI.enabled` from prefs.js when false; re-add the line (Zotero closed) to re-enable.
- Scratch vault only. Keep library responses and real paths out of the repo.

## Immediate Next Step

1. Configurable folders: replace `PAPER_DIR`/`PDF_DIR` (`src/metadata.ts:5`) and `FULLTEXT_DIR` (`src/extract.ts:8`) with a `Layout` from a new `src/settings.ts`.

## Parking Lot

- Bundle cMaps if CJK papers matter (v1 documents it as a limitation).
- Windows and Linux live smoke need a machine or VM from the user.
