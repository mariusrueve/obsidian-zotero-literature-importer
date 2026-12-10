# Changelog

## 1.0.1

- Build: development dependencies install on Node 22.13 or newer, so the Community Plugins source review can install them. No change to the plugin itself.

## 1.0.0

First public release.

- **Import paper**: search My Library by title, author, or citation key; create a literature note with Zotero metadata and a byte-for-byte copy of the chosen PDF (stored or linked), or the metadata only.
- Existing notes are found by Zotero identity wherever they live; metadata updates and adoption of existing notes show a field-by-field preview and change nothing without confirmation.
- **Add PDF**: copy and link a PDF for an imported note that has none.
- **Extract PDF text**: write the PDF's embedded text with one-based page markers and provenance, using a bundled PDF.js; no network access, no OCR.
- Settings for the note, PDF, and full-text folders and the Zotero local API port.
