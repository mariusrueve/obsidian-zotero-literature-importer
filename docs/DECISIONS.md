# Decisions

- **Use Zotero's local read API.** Read the native Citation Key field populated by Better BibTeX and resolve attachment URLs through Zotero.
  Zotero owns linked-file path resolution, including base directories. Probe it on the target installation instead of reconstructing storage paths or reading SQLite.

- **NFC-normalize Zotero-resolved paths before comparing or naming.** Open the file with the path as returned; compare and derive vault names only from its NFC form.
  Zotero 10.0.10 on macOS returns NFD file URLs even when the on-disk name is NFC, so raw string comparison misses Unicode collisions.

- **Keep identity separate from the filename.** Match by Zotero library and item key. Treat a matching citekey filename without identity as an adoption candidate.
  Citekeys can change or collide. Explicit adoption lets an older note acquire a stable identity while preserving its existing path and prose.

- **Keep text extraction separate from import.** Generate a PDF.js page-marked derivative on demand from the vault copy.
  Search needs accessible text and page references. The copied PDF retains the exact layout, and extraction errors stay outside the import transaction.

- **Reach Zotero through Node `http` on 127.0.0.1.** Not Obsidian `requestUrl` or renderer `fetch`; the desktop-only plugin keeps requests on loopback.
  Socket error codes separate Zotero offline (ECONNREFUSED) from timeouts and HTTP errors, and no browser origin or user agent reaches Zotero.

- **Resume a retry only from a byte-identical PDF.** A target PDF whose SHA-256 matches the chosen source is reused; any other file is a conflict.
  This is the verifiable ownership that lets a retry finish after a failed rollback without adopting an unrelated PDF.

- **Identify My Library as `zotero_library: "user"`, not by `library.id`.** Other library types are refused until group support defines `groups/<id>`.
  The user library's numeric id is the signed-in account: missing without sync and changed on sign-in, while item keys persist.

- **Reject unsafe citekeys; never sanitize them.** Refuse `\ / : * ? " < > | # ^ [ ]`, control characters, edge whitespace or dots, and keys over 200 characters.
  The citekey is stored verbatim and names the files, so the user corrects it in Zotero instead of the vault drifting from the source.

- **Patch frontmatter by splicing lines, then verify by re-parsing.** Not `processFrontMatter`; unchanged lines, comments, quoting, and the body keep their bytes.
  Obsidian re-serializes the whole block, rewriting user properties. A patch that fails to round-trip, or YAML the splitter cannot segment, stops with no write.

- **Adoption adds `type: paper` only when `type` is absent.** It appears in the preview like any other change; an existing `type` is user-owned.
  Adopted notes then match queries on literature notes without overriding a user's own classification.

- **An edit between preview and confirmation stops the write.** The user re-runs to review the current text; there is no automatic re-preview.
  The write compares the whole note with the previewed text inside `vault.process`, so only reviewed changes are ever applied.

- **Bundle PDF.js with its worker embedded, passed as an explicit port.** The worker text is in main.js, started from a blob URL; the build strips `globalThis.pdfjsLib`.
  An explicit port rules out PDF.js's silent main-thread fallback that imports workerSrc, and Obsidian's viewer keeps its own PDF.js under `window.pdfjsLib`.

- **Identify a derivative by `generated_by`, and hash its text.** Identical output is a no-op; `content_sha256` separates a user edit from a changed PDF or converter in the replace prompt.
  A file without our provenance is human-owned and never replaced; the hash makes the prompt say what would be lost.

- **No text on any page writes nothing; some blank pages write a partial file.** Blank pages get a placeholder under their marker and are listed in `pages_without_text`.
  A file of empty markers would look like a result for a scanned PDF, while a mixed PDF stays searchable without claiming completeness.

- **Accept unit coverage for the missing-citekey and Unicode-form-collision checks.** Better BibTeX always assigns a key, and Obsidian on macOS reports an NFD-named file under its NFC path, so neither case can happen live on the target setup.
  Live runs showed an NFD-named file is handled as the target itself (a note is offered for adoption, an unrelated PDF is a conflict), so the safety goal holds without the distinct-path case.

- **Release through the Community Plugins directory, MIT-licensed.** Submit via the community.obsidian.md account portal, as for the sibling RDKit Structures plugin.
  Other users can install and update without BRAT; MIT allows bundling Apache-2.0 PDF.js with its notice.

- **Make folders configurable; keep note and frontmatter layouts fixed.** Defaults equal the original `paper/` layout, and settings apply only to new files.
  Identity matching scans the whole vault and links resolve by path, so moving the defaults never orphans existing notes, while fixed frontmatter keeps refresh and adoption rules unchanged.

- **Bundle the legacy PDF.js build.** Both `pdf.mjs` and the embedded worker come from `pdfjs-dist/legacy/build`.
  The modern build calls 2025 APIs such as `Uint8Array.prototype.toHex`; without them (Node 24, Obsidian installers with older Electron) every PDF failed as unreadable. The legacy build polyfills them for +0.2 MB.

- **Windows and Linux are covered by CI for 1.0.0; live smoke runs on macOS.** `npm run check` runs on all three platforms, including Windows file-URL tests.
  The platform-specific code is the file-URL conversion and path case handling, both unit-tested per OS; the Obsidian and Zotero integration is the same on every desktop platform.

- **Dev tooling requires Node >=22.13 without `engine-strict`.** CI and `.nvmrc` still use Node 24; the plugin runs in Obsidian's Electron, not the project's Node.
  The Community Plugins source review installs dependencies on an older Node: `engines >=24` with `engine-strict` made `npm ci` fail with EBADENGINE in 1.0.0.
