# Zotero Literature Importer

A desktop Obsidian plugin project for bringing selected papers from your local Zotero library into a PhD vault. This kickoff includes a buildable plugin shell and the v1 implementation spec. The plugin registers three commands: **Import paper**, **Add PDF**, and **Extract PDF text**.

## Start a coding session

1. Copy the contents of this folder, including `.gitignore`, into the repository.
2. Open the repo in a fresh agent session and give it this prompt:

   > Boot this session using AGENTS.md. Report the first micro-step and wait for me to start implementation.

3. When you pause or finish, ask for a handoff using `AGENTS.md`. Start a fresh session at the next task boundary.

The first implementation milestone is a read-only check on Zotero 10.0.10. The next is one complete note-and-PDF import in a scratch vault.

## Build and smoke-test

Use Node.js 22.13 or newer and npm.

```sh
npm ci
npm run build
```

`npm test` runs the synthetic-fixture tests; the extraction tests run the real PDF.js on PDFs generated in `test/pdf-fixtures.ts`, so expect PDF.js's warning about using its legacy build in Node. `npm run dev:install` builds and copies `manifest.json` and `main.js` into the git-ignored scratch vault at `.dev-vault/.obsidian/plugins/zotero-literature-importer/`. Reload Obsidian, enable the plugin in Community plugins, and run **Zotero Literature Importer: Import paper**. `npm run dev` rebuilds `main.js` on changes.

For the Zotero check, run Zotero Desktop and enable **Allow other applications on this computer to communicate with Zotero** under Settings → Advanced. Use test items and PDFs you can keep in the scratch vault. Record versions and results without committing library contents or personal file paths. See [the v1 spec](docs/SPEC.md) and [acceptance checks](docs/ACCEPTANCE.md).
