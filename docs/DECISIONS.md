# Decisions

- **Use Zotero's local read API.** Read the native Citation Key field populated by Better BibTeX and resolve attachment URLs through Zotero.
  Zotero owns linked-file path resolution, including base directories. Probe it on the target installation instead of reconstructing storage paths or reading SQLite.

- **NFC-normalize Zotero-resolved paths before comparing or naming.** Open the file with the path as returned; compare and derive vault names only from its NFC form.
  Zotero 10.0.10 on macOS returns NFD file URLs even when the on-disk name is NFC, so raw string comparison misses Unicode collisions.

- **Keep identity separate from the filename.** Match by Zotero library and item key. Treat a matching citekey filename without identity as an adoption candidate.
  Citekeys can change or collide. Explicit adoption lets an older note acquire a stable identity while preserving its existing path and prose.

- **Keep text extraction separate from import.** Generate a PDF.js page-marked derivative on demand from the vault copy.
  Search needs accessible text and page references. The copied PDF retains the exact layout, and extraction errors stay outside the import transaction.
