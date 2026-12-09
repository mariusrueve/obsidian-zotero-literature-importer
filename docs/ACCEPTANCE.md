# Acceptance checks

Use a scratch vault and synthetic or redistributable fixtures. Record the tested Zotero and Obsidian versions. Log results and fixture characteristics without including personal library data or real absolute file paths. Keep repeatable tests for the identity, metadata patch, collision, and retry cases. Run the live checks locally because fixtures cannot prove the desktop integration.

## First milestone · Zotero contract

- Open Zotero 10.0.10 with its local API enabled. `GET http://localhost:23119/api/` responds. Query `/api/users/0/items/top?limit=1` and inspect the response shape locally.
- Pick a test item with a known Better BibTeX key. Read `/api/users/0/items/<itemKey>` and verify the native citation key and library identifier. Verify how title, surname, and exact citekey lookups behave and whether any field needs local filtering.
- Read `/api/users/0/items/<itemKey>/children`, select a PDF child, and resolve it using `/api/users/0/items/<attachmentKey>/file/view/url`. Confirm the URL decodes to a readable PDF. Repeat with a Zotero-managed PDF and a linked PDF, including a base-relative path if the linked base directory is configured and a filename with spaces or non-ASCII characters. Record any untested variant explicitly.

## Build and import

- From a clean checkout, `npm ci` and `npm run build` succeed. The built plugin loads in Obsidian Desktop. Find the same paper by title, author, and citekey. A matching item outside the first page is discoverable.
- Select one paper with a readable linked PDF. The expected note and byte-for-byte PDF copy appear, the Obsidian PDF link opens, and Zotero's original still opens. Repeat for a managed PDF. Multiple candidates prompt for a choice and copy only the chosen attachment.
- For an absent or broken attachment, cancel leaves the vault untouched. Accepting metadata-only creates the note with no PDF link. Offline Zotero and a disabled API each explain how to recover and leave the vault untouched.
- A missing or unsafe citekey, case or Unicode path collision, or unrelated target PDF produces an actionable conflict. Test two overlapping attempts and a simulated note write failure after copy. Retry produces one consistent note/PDF pair or an explicit conflict with a recovery path. Pre-existing unrelated files survive unchanged.

## Preserve existing work

- Repeat import on an unchanged, identified note and verify no writes. Move that note within the vault and change the Zotero citekey. The plugin finds the existing note by identity and proposes the changed field. Acceptance preserves the existing path.
- Decline an update and compare the entire note and attachments byte-for-byte. Accept it and confirm that only previewed bibliographic fields change. Include prose, a quoted `relation` list, tags, custom YAML, and a previously populated field absent from Zotero. An edit between preview and confirmation requires a fresh preview.
- Adopt a sparse same-citekey note and a note lacking frontmatter. Confirm identity is added only after approval and the body is unchanged. Check that ambiguous ownership, malformed YAML, and conflicting prior identity stop safely. Adoption by itself creates no attachments.
- Run **Add PDF** on an adopted or metadata-only note. Confirm the chosen file is copied and linked, the body is preserved, and a retry or destination collision leaves existing data intact.

## Extract PDF text

- Run extraction on a searchable multi-page fixture with unique words on each page. Verify `rg` can find them under the corresponding one-based page markers. Confirm the source path, converter, and source hash, and ensure the literature note's generated link opens.
- Exercise scanned, unreadable, and partially extractable fixtures. Check the user sees the outcome and the source PDF stays usable. Repeat extraction for an unchanged PDF and test an occupied destination and a changed generated derivative. Existing user content survives.

## Release

- `npm run check` (typecheck, lint with zero warnings, tests, build, bundle check) passes locally and in CI on macOS, Windows, and Linux.
- With non-default folders (nested, the vault root for notes, PDFs beside notes), import, Add PDF, refresh, and extraction place files as configured; existing notes and links keep working after the settings change.
- On Windows and Linux, CI covers the platform-specific code (file URLs, path handling); live import, Add PDF, extraction, and cancel run on macOS (see DECISIONS.md).
- In a fresh vault, the plugin installed only from the GitHub release assets loads, imports, and extracts, with the PDF.js worker loading without a network fetch.
