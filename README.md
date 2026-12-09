# Zotero Literature Importer

Import papers from your local Zotero library into Obsidian as literature notes. Each import
creates a note with the paper's metadata, a byte-for-byte copy of its PDF, and, on request, a
searchable text version of the PDF with page markers. Re-importing never overwrites your
writing: the plugin finds the existing note, shows what would change, and asks first.

Desktop only (macOS, Windows, Linux). One-way: nothing is ever written back to Zotero.

## Requirements

- **Zotero Desktop**, running on the same computer, with its local API enabled: in Zotero,
  open **Settings → Advanced** and turn on **Allow other applications on this computer to
  communicate with Zotero**. Tested with Zotero 10.0.10.
- **Citation keys** in Zotero's Citation Key field, for example from
  [Better BibTeX](https://retorque.re/zotero-better-bibtex/). The citation key names the note
  and the PDF copy.
- Papers in **My Library**. Group libraries are not supported yet.

## Commands

| Command | What it does |
| --- | --- |
| **Import paper** | Search My Library by title, author, or citation key and import the chosen paper. A new paper gets a note and a copy of its PDF; with several PDFs you choose one, and without a readable PDF you can import the metadata only. If the paper is already in your vault, its note opens and you can review metadata changes. |
| **Add PDF** | On an imported note without a PDF: copy one of the item's PDFs from Zotero and link it. |
| **Extract PDF text** | On a note with a PDF: write the PDF's embedded text to a Markdown file, with a `<!-- PDF page N -->` marker before each page, and link it from the note. |

## What gets created

With the default folders, importing a paper with citation key `doeSynthetic2021` creates:

```text
paper/doeSynthetic2021.md                          your literature note
paper/attachments/pdf/doeSynthetic2021.pdf         copy of the Zotero PDF
paper/attachments/md/doeSynthetic2021.fulltext.md  after Extract PDF text
```

The note starts with Zotero metadata in its properties and an empty body for your notes:

```yaml
---
type: paper
citekey: "doeSynthetic2021"
title: "A Synthetic Paper"
authors:
  - "Doe, Jane"
year: 2021
item_type: "journalArticle"
publication: "Journal of Examples"
doi: "10.1234/example"
zotero_library: "user"
zotero_item_key: "ABCD1234"
zotero_attachment_key: "EFGH5678"
pdf: "[[paper/attachments/pdf/doeSynthetic2021.pdf]]"
relation: []
fulltext: "[[paper/attachments/md/doeSynthetic2021.fulltext.md]]"
---
```

`zotero_library` and `zotero_item_key` tie the note to its Zotero item. Keep them, and you can
move or rename the note freely: the plugin finds it by identity, not by its path.

## Settings

| Setting | Default |
| --- | --- |
| Note folder | `paper` |
| PDF folder | `paper/attachments/pdf` |
| Full-text folder | `paper/attachments/md` |
| Zotero port | `23119`; change it only if you changed Zotero's port |

Leave a folder empty to use the vault root. Folder changes apply to files created afterwards:
existing notes and the PDFs and text files they link stay where they are and keep working.

## Your notes stay yours

- **Preview first.** Updating an existing note shows each changed field, before and after, and
  writes only after you confirm. Only the Zotero-derived fields (`citekey`, `title`, `authors`,
  `year`, `item_type`, `publication`, `doi`, `url`, `abstract`) are ever updated; the note body,
  `relation`, tags, and any other properties are left byte-for-byte unchanged.
- **Adopting existing notes.** If a note with the citation key's name exists but is not yet tied
  to Zotero, the plugin offers to adopt it and shows exactly which properties it would add.
- **Nothing is overwritten.** An unrelated file at a target path, a note claimed by another
  Zotero item, or a conflicting DOI stops the import with an explanation. A note edited while the
  preview is open is not written; run the command again to review the current version.
- **Failures clean up.** If an import fails halfway, the files it created are removed, and a
  retry picks up safely.
- **Extraction is honest.** Scanned PDFs without embedded text produce no file (there is no OCR);
  pages without text are listed and marked as such; a text file you edited is replaced only after
  you confirm.

## Privacy and network use

- The plugin talks only to Zotero on your own computer, at `127.0.0.1` (port 23119 by default).
  It makes no other network requests and collects no telemetry.
- To copy a PDF, it reads the attachment file from the location Zotero reports, which is
  usually outside your vault (Zotero's storage folder or wherever a linked file lives).
- PDF text is extracted locally with a bundled copy of [PDF.js](https://mozilla.github.io/pdf.js/).

## Limitations

- My Library only; no group libraries, bulk import, or annotations.
- No OCR: scanned PDFs need a text layer, for example from Zotero or another OCR tool, first.
- Text in PDFs that use CJK fonts without embedded text mappings may not be extracted.
- Tables, figures, and equations come out as plain text runs; check them in the PDF.

## Troubleshooting

| Message | What to do |
| --- | --- |
| Zotero is not reachable | Start Zotero Desktop. If you changed Zotero's port, set the same port in the plugin settings. |
| Zotero's local API is disabled | Enable **Allow other applications on this computer to communicate with Zotero** under Zotero **Settings → Advanced**. |
| The item has no Citation Key, or the key is unsafe | Set or pin a citation key in Zotero (Better BibTeX); keys cannot contain `\ / : * ? " < > \| # ^ [ ]`. |
| No readable PDF | The attachment file is missing or not a PDF. Fix it in Zotero, or import the metadata only and run **Add PDF** later. |
| … differs only by letter case or Unicode form | A file or folder with nearly the same name exists. Rename or move it, then try again. |

## Development

Requires Node.js 24 and npm.

```sh
npm ci
npm run check        # typecheck, lint, tests, build, bundle check
npm run dev          # rebuild main.js on changes
npm run dev:install  # build and copy into the git-ignored scratch vault .dev-vault/
```

Tests run against synthetic fixtures; the extraction tests run the real PDF.js on generated PDFs
(expect PDF.js's warning about its legacy build in Node). The product spec and acceptance
checks are in [docs/](docs/).

## License

[MIT](LICENSE). Bundled third-party code: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
