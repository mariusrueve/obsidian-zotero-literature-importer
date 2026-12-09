# Project State

**Branch** main | **HEAD** e928b5a (uncommitted: docs/STATE.md, docs/DECISIONS.md) | **Updated** 2026-12-09

## Current Objective

Build and import milestone (docs/ACCEPTANCE.md): search My Library by title, author, and citekey, then import one parent item with a byte-for-byte PDF copy into a scratch vault.

## Verified Working

- `npm ci` + `npm run build` on a clean checkout: pass, emits main.js (npm warns that the esbuild postinstall script did not run; build unaffected).
- Zotero contract milestone, live on Zotero 10.0.10 / macOS: all checks pass.
  - `GET /api/`: 200 when enabled; 403 text "Local API is not enabled" when disabled.
  - `/users/0/items/top`: JSON array, `Total-Results` and `Link` next/last headers.
  - Item JSON: `library.type=user`, numeric `library.id`, citekey in native `data.citationKey`.
  - `q` (default `titleCreatorYear`) matches title, surname, and citekey, but also citekey prefix and lowercase; exact lookup needs local `data.citationKey === key`.
  - `/children` exposes `linkMode`: `imported_url` (stored) or `linked_file`.
  - `/file/view/url`: 200, `text/plain` body with a `file://` URL. Stored, absolute linked, and base-relative linked (`data.path` = `attachments:...`) PDFs all resolve to readable PDFs; names with spaces and non-ASCII work.

## Open / Broken / Unverified

- Built plugin not yet loaded in Obsidian Desktop; Obsidian version not recorded.
- Zotero-offline error shape (connection refused) not observed live.
- Discovering a match beyond the first page needs a small page size in tests (the library has 34 top items).

## Active Constraints & Dead Ends

- Zotero returns NFD paths for NFC on-disk names; see the NFC decision in docs/DECISIONS.md.
- Fixture: `~/ZoteroLinkedTest/Linked Tëst Paper.pdf` (2 pages, words `alphaquokka`, `betanarwhal`), linked base-relative under a real test item. Base directory = `~/ZoteroLinkedTest/`.
- Scratch vault only. Keep library responses and real paths out of the repo.

## Immediate Next Step

1. Create `src/zotero.ts`: a loopback client for `/users/0/items/top` with paginated `q` search, exact-citekey local filter, children/PDF listing, `file/view/url` to path, and distinct errors for disabled API (403), offline, malformed JSON, and unreadable file.
2. Then wire search → select → import into `src/main.ts` per docs/SPEC.md "Vault layout".

## Parking Lot

- Remove the fixture attachment and reset the base directory after the import checks.
