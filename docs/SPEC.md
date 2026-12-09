# Zotero Literature Importer v1

## Scope

Build a one-way, local, desktop Obsidian plugin and release it in the Obsidian Community Plugins directory. Support Obsidian Desktop on macOS, Windows, and Linux with Zotero 10.0.10 and Better BibTeX populating the native Zotero Citation Key field. Search My Library by title, author, or citekey, then import one selected parent item. Support both stored and linked local PDF attachments. Note, PDF, and full-text folders are configurable; the note and frontmatter layouts stay fixed. Group libraries, bulk import, a Zotero-side command, templates, annotations, synchronization, OCR, CJK text extraction, and cloud processing are outside v1.

## Zotero access

- Use Zotero's enabled localhost API under `http://localhost:23119/api/` for reads. Use `/users/0/items/top` for personal-library results and exclude non-bibliographic items, including standalone PDF attachments and notes. Confirm live search behavior for all three fields. Use paginated local filtering where the endpoint fails to cover a field and verify that a match beyond the first page is discoverable.
- Read the selected item by key and enumerate its PDF children. Resolve the selected child's local path through `/users/0/items/<attachmentKey>/file/view/url`. Read the returned local `file:` URL with proper URL-to-path conversion. Check for a readable regular PDF file. Zotero resolves base-relative linked paths. Keep requests on loopback and handle a disabled API, Zotero offline, malformed responses, and inaccessible files with distinct actionable errors.
- Match using a library identifier and the Zotero parent item key, both stored in frontmatter. For My Library, store `zotero_library: "user"`: its numeric `library.id` is the signed-in account, absent without sync and changed by signing in, while item keys stay stable. Treat `/users/0` as a route alias and refuse items from any other library type. Read the stored Citation Key verbatim. Missing or unsafe keys require correction in Zotero, with an explanation and no vault write. Handle path traversal, names unsafe for Obsidian links, and case or Unicode-normalization collisions.

## Vault layout

| File | Ownership |
| --- | --- |
| `<note folder>/<citekey>.md` | User note with Zotero metadata |
| `<PDF folder>/<citekey>.pdf` | Byte-for-byte copy of the selected attachment |
| `<full-text folder>/<citekey>.fulltext.md` | Generated PDF.js extraction |

The folders default to `paper`, `paper/attachments/pdf`, and `paper/attachments/md`. Settings accept vault-relative folders only (no `..`, absolute paths, or hidden folders; an empty value is the vault root) and the Zotero local API port (default 23119). A changed setting applies to files created afterwards: existing notes are found by identity, and existing PDF and full-text files by the note's links.

On create, write `type: paper`, the bibliographic fields below, Zotero identity, an empty user-owned `relation` list, and a `pdf` link if the copy exists. Use ordinary Obsidian YAML and vault-relative quoted wikilinks. Example relations include `"[[WP1]]"` and `"[[WP2]]"` in the same list. Keep the initial note body minimal.

| Fields | Rules |
| --- | --- |
| `citekey`, `title`, `authors`, `year`, `item_type`, `publication`, `doi`, `url`, `abstract` | Zotero-derived bibliographic allowlist. Preserve creator ordering and organization names. Use a numeric year when unambiguous. Omit unavailable values on create and preserve existing values when the source provides no value on refresh. |
| `zotero_library`, `zotero_item_key` | Stable identity set on create or explicit adoption. A conflicting identity stops the operation. |
| `pdf`, `fulltext`, `zotero_attachment_key` | Set only when the corresponding import, Add PDF, or extraction succeeds. Preserve an existing user-set link, and report a conflict if it points elsewhere. |
| Everything else | User-owned. Preserve all body text, custom properties, `relation`, statuses, and tags after create. |

## Import, refresh, and adoption

1. Check stable identity before checking the desired filename. Search vault Markdown for matching identity, including notes that have moved or been renamed. Duplicate identity claims stop the operation with candidate paths. With one match, open that note and offer a metadata update if there are changes. Show a field-by-field preview and require confirmation. A changed citekey can update the field on approval. The existing note and attachment paths stay in place.
2. When identity has no match but the target citekey filename already exists, treat an identity-free note at that path as an adoption candidate. Show its path, the selected Zotero record, and proposed metadata changes, including the two identity fields. Require explicit confirmation. Abort on a conflicting identity or a conflicting DOI when both sides provide one. A declined or canceled prompt leaves all files byte-for-byte unchanged. Never add attachment links or copy an attachment as part of this metadata update.
3. For an accepted update or adoption, apply only the reviewed frontmatter changes. Handle missing frontmatter, and fail safely on malformed or ambiguous YAML. Preserve the body byte-for-byte and leave unrelated properties intact. Recheck the file at write time and require a new preview if it changed after review.
4. For a new item, copy the sole readable PDF or prompt when multiple PDFs are available. If there is no readable PDF, offer metadata-only import explicitly. Canceling leaves no new files. On success, open the note. For an identified note without its vault PDF, provide a separate **Add PDF** command that performs the same attachment selection and sets the link and source attachment key after a successful copy. Anchor later additions to the existing note basename and extraction to the resolved vault PDF basename.
5. Preflight target paths and serialize overlapping operations within the plugin. Never replace an unrelated file or silently adopt an unrelated PDF. Make retries safe after failure between the copy and the note write. Use exclusively created targets, and either roll back only files created and still owned by that attempt or record verifiable ownership so a retry can safely resume. Missing attachments, aborted writes, and conflicts must never leave a new note pointing to a missing file.

## Extract PDF text

Provide an explicit **Extract PDF text** command on a literature note with a vault PDF. Use bundled PDF.js and supported Obsidian APIs. Prove worker loading in the packaged plugin in the scratch vault, with no network fetch. Extract the embedded text page by page and mark pages using one-based PDF page numbers such as `<!-- PDF page 3 -->`. Record source vault PDF path, SHA-256, and converter name and version in generated frontmatter. Resolve output and links by path, and link the note only after output succeeds. If the generated path already exists, identify it via provenance, treat identical output as a no-op, and ask before replacing a changed derivative. Report a conflict for a human file. An unreadable, encrypted, or image-only PDF gets a clear outcome while the note and PDF remain usable. Report blank pages or partial extraction without representing them as complete. Tables, figures, equations, and exact layout can be inspected in the PDF.

## Implementation order

1. Prove the Zotero contract against the target installation by running the first checks in [ACCEPTANCE.md](ACCEPTANCE.md).
2. Build the new-note and PDF path end to end. Separate the Zotero client, the import and metadata rules, and Obsidian I/O so the behavior can be checked with synthetic fixtures.
3. Add identity-based refresh, explicit legacy adoption, and Add PDF with cancellation and retry checks.
4. Add PDF.js text extraction and finish the scratch-vault checks. Replace the development smoke command once a real command exercises plugin loading.

## Release

Ship `main.js` and `manifest.json` from a GitHub release built by CI from a version tag, with `versions.json` mapping each version to its minimum Obsidian version. Pass Obsidian's review rules (`eslint-plugin-obsidianmd`) and CI on macOS, Windows, and Linux. The README discloses that the plugin talks only to Zotero on `127.0.0.1`, reads Zotero attachment files outside the vault, and sends no telemetry. MIT license; bundled third-party code is listed in `THIRD_PARTY_NOTICES.md`.

## References

[Zotero Local API](https://www.zotero.org/support/dev/web_api/v3/local_api) · [Zotero 10.0.10 attachment handler](https://github.com/zotero/zotero/blob/10.0.10/chrome/content/zotero/xpcom/server/server_localAPI.js#L1189-L1205) · [Better BibTeX changelog](https://retorque.re/zotero-better-bibtex/changelog/index.html) · [Obsidian properties](https://obsidian.md/help/properties) · [PDF.js page API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html)
