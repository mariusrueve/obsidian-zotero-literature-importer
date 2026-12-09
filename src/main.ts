import { type App, Modal, Notice, Plugin, Setting, SuggestModal, TFile, parseYaml } from "obsidian";
import { basename } from "node:path";
import { ExtractError, extractPdfText, type ExtractOutcome, type ReplaceRequest } from "./extract.ts";
import type { FieldChange } from "./frontmatter.ts";
import {
  ImportError,
  Serializer,
  addPdf,
  importPaper,
  type AddPdfOutcome,
  type ImportDeps,
  type ImportOutcome,
  type PdfCandidate,
  type Prompts,
  type Review,
} from "./importer.ts";
import { ObsidianVault, localSource } from "./obsidian-io.ts";
import { bundledReader, disposePdfWorker } from "./pdfjs.ts";
import { settingsFrom, type Settings } from "./settings.ts";
import { SettingsTab } from "./settings-tab.ts";
import { ZoteroClient, ZoteroError, checkReadablePdf, loopbackTransport, type ZoteroItem } from "./zotero.ts";

const FATAL_KINDS = new Set(["disabled", "offline", "timeout"]);

export default class ZoteroLiteratureImporter extends Plugin {
  settings: Settings = settingsFrom(null);
  private client = new ZoteroClient();
  private readonly serial = new Serializer();

  async onload(): Promise<void> {
    this.settings = settingsFrom(await this.loadData());
    this.client = this.newClient();
    this.addSettingTab(new SettingsTab(this.app, this));
    this.addCommand({
      id: "import-paper",
      name: "Import paper",
      callback: () => void this.startImport(),
    });
    this.addCommand({
      id: "add-pdf",
      name: "Add PDF",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const key: unknown = file && this.app.metadataCache.getFileCache(file)?.frontmatter?.zotero_item_key;
        if (!file || file.extension !== "md" || !(typeof key === "string" || typeof key === "number") || key === "") return false;
        if (!checking) void this.serial.run(() => this.addPdfTo(file, String(key)));
        return true;
      },
    });
    this.addCommand({
      id: "extract-pdf-text",
      name: "Extract PDF text",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const pdf: unknown = file && this.app.metadataCache.getFileCache(file)?.frontmatter?.pdf;
        if (!file || file.extension !== "md" || !pdf) return false;
        if (!checking) void this.serial.run(() => this.extractFrom(file));
        return true;
      },
    });
  }

  onunload(): void {
    disposePdfWorker();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.client = this.newClient();
  }

  private newClient(): ZoteroClient {
    return new ZoteroClient(loopbackTransport({ port: this.settings.port }));
  }

  private layout() {
    const { notes, pdfs, fulltext } = this.settings;
    return { notes, pdfs, fulltext };
  }

  private async extractFrom(file: TFile): Promise<void> {
    try {
      const outcome = await extractPdfText(file.path, {
        vault: new ObsidianVault(this.app),
        reader: bundledReader(),
        parse: parseYaml,
        layout: this.layout(),
        confirmReplace: (request) => new ReplaceModal(this.app, request).ask(),
      });
      reportExtract(outcome);
    } catch (e) {
      showError(e);
    }
  }

  private deps(): ImportDeps {
    return { vault: new ObsidianVault(this.app), source: localSource, prompts: this.prompts(), parse: parseYaml, layout: this.layout() };
  }

  private async addPdfTo(file: TFile, itemKey: string): Promise<void> {
    try {
      await this.client.ping();
      const item = await this.client.getItem(itemKey);
      const candidates = await this.resolveCandidates(item.key);
      this.reportAddPdf(await addPdf(file.path, item, candidates, this.deps()));
    } catch (e) {
      showError(e);
    }
  }

  private reportAddPdf(outcome: AddPdfOutcome): void {
    switch (outcome.kind) {
      case "added":
        new Notice(`Added ${outcome.pdfPath}${outcome.reusedPdf ? " (an identical copy was already in place)" : ""}.`);
        return;
      case "present":
        new Notice(`This note already links its PDF at ${outcome.pdfPath}. Nothing was changed.`);
        return;
      case "no-pdf": {
        const why = outcome.unavailable.length
          ? outcome.unavailable.map((c) => `${c.label}: ${c.problem ?? "unavailable"}`).join("\n")
          : "The Zotero item has no PDF attachment.";
        new Notice(`No readable PDF to add. Nothing was changed.\n\n${why}`, 0);
        return;
      }
      case "conflict":
        showConflict("Add PDF stopped", outcome.message, outcome.paths);
        return;
      case "cancelled":
        new Notice("Add PDF cancelled. Nothing was written.");
        return;
    }
  }

  private async startImport(): Promise<void> {
    try {
      await this.client.ping();
    } catch (e) {
      showError(e);
      return;
    }
    new ZoteroSearchModal(this.app, this.client, (item) => void this.serial.run(() => this.importItem(item))).open();
  }

  private async importItem(selected: ZoteroItem): Promise<void> {
    try {
      const item = await this.client.getItem(selected.key);
      const candidates = await this.resolveCandidates(item.key);
      const outcome = await importPaper(item, candidates, this.deps());
      await this.report(outcome, String(item.data.citationKey));
    } catch (e) {
      showError(e);
    }
  }

  private async resolveCandidates(parentKey: string): Promise<PdfCandidate[]> {
    const pdfs = await this.client.getPdfAttachments(parentKey);
    return Promise.all(
      pdfs.map(async (p): Promise<PdfCandidate> => {
        const kind = p.linkMode === "linked_file" ? "linked" : "stored";
        const base = { attachmentKey: p.key, label: `${p.title || p.filename || p.key} (${kind})` };
        try {
          const path = await this.client.resolveAttachmentPath(p.key);
          await checkReadablePdf(path);
          return { ...base, label: `${basename(path).normalize("NFC")} (${kind})`, sourcePath: path };
        } catch (e) {
          if (e instanceof ZoteroError && !FATAL_KINDS.has(e.kind)) return { ...base, problem: e.message };
          throw e;
        }
      }),
    );
  }

  private prompts(): Prompts {
    return {
      choosePdf: (readable) => new PdfChoiceModal(this.app, readable).choose(),
      confirmMetadataOnly: (unavailable) => new MetadataOnlyModal(this.app, unavailable).ask(),
      confirmUpdate: async (review) => {
        await this.open(review.notePath);
        return new ReviewModal(this.app, review).ask();
      },
    };
  }

  private async report(outcome: ImportOutcome, citekey: string): Promise<void> {
    switch (outcome.kind) {
      case "created": {
        const what = outcome.pdfPath ? (outcome.reusedPdf ? "with the PDF copy left by an earlier attempt" : "with PDF") : "without PDF";
        new Notice(`Imported ${citekey} ${what}.`);
        await this.open(outcome.notePath);
        return;
      }
      case "existing":
        new Notice(`${citekey} is already in the vault at ${outcome.notePath}. Nothing was changed.`);
        await this.open(outcome.notePath);
        return;
      case "updated": {
        const fields = outcome.changes.map((c) => c.key).join(", ");
        new Notice(outcome.adopted ? `Adopted ${outcome.notePath} as ${citekey}: ${fields}.` : `Updated ${outcome.notePath}: ${fields}.`);
        await this.open(outcome.notePath);
        return;
      }
      case "conflict":
        showConflict("Import stopped", outcome.message, outcome.paths);
        return;
      case "cancelled":
        new Notice("Import cancelled. Nothing was written.");
        return;
    }
  }

  private async open(path: string): Promise<void> {
    const file = this.app.vault.getFileByPath(path);
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
  }
}

function showConflict(title: string, message: string, paths?: string[]): void {
  const list = paths?.length ? `\n\n${paths.join("\n")}` : "";
  new Notice(`${title}: ${message}${list}`, 0);
}

function pagesLabel(pages: number[]): string {
  const list = pages.length > 12 ? `${pages.slice(0, 12).join(", ")}, … (${pages.length} pages)` : pages.join(", ");
  return `${pages.length === 1 ? "page" : "pages"} ${list}`;
}

function reportExtract(outcome: ExtractOutcome): void {
  switch (outcome.kind) {
    case "extracted": {
      const what = { created: "Extracted", replaced: "Re-extracted", unchanged: "Unchanged:" }[outcome.write];
      const lines = [`${what} ${outcome.outPath} (${outcome.pages} page${outcome.pages === 1 ? "" : "s"}).`];
      if (outcome.linked) lines.push(`Linked from ${outcome.notePath}.`);
      if (outcome.blankPages.length) lines.push(`No embedded text on ${pagesLabel(outcome.blankPages)}; check those pages in the PDF.`);
      if (outcome.failedPages.length) lines.push(`Extraction failed on ${pagesLabel(outcome.failedPages)}.`);
      const partial = outcome.blankPages.length + outcome.failedPages.length > 0;
      new Notice(partial ? `Partial extraction. ${lines.join("\n")}` : lines.join("\n"), partial ? 0 : undefined);
      return;
    }
    case "no-pdf":
      new Notice(`${outcome.message} Nothing was written.`, 0);
      return;
    case "no-text":
      new Notice(
        `${outcome.pdfPath} has no embedded text on any of its ${outcome.pages} pages; it looks scanned. OCR is not supported. Nothing was written; the note and PDF are unchanged.`,
        0,
      );
      return;
    case "unreadable":
      new Notice(`Could not extract text from ${outcome.pdfPath}: ${outcome.message} Nothing was written; the note and PDF are unchanged.`, 0);
      return;
    case "conflict":
      showConflict("Extraction stopped", outcome.message, outcome.paths);
      return;
    case "cancelled":
      new Notice("Extraction cancelled. Nothing was written.");
      return;
  }
}

function showError(e: unknown): void {
  if (e instanceof ExtractError) {
    new Notice(e.message, 0);
  } else if (e instanceof ZoteroError || e instanceof ImportError) {
    new Notice(e instanceof ZoteroError ? `${e.message} Nothing was written.` : e.message, 0);
  } else {
    console.error("[Zotero Literature Importer]", e);
    new Notice(`Unexpected error: ${(e as Error)?.message ?? e}. See the developer console.`, 0);
  }
}

class ZoteroSearchModal extends SuggestModal<ZoteroItem> {
  private readonly client: ZoteroClient;
  private readonly onPick: (item: ZoteroItem) => void;
  private latest = "";
  private last: ZoteroItem[] = [];

  constructor(app: App, client: ZoteroClient, onPick: (item: ZoteroItem) => void) {
    super(app);
    this.client = client;
    this.onPick = onPick;
    this.setPlaceholder("Search My Library by title, author, or citekey");
    this.emptyStateText = "Type at least two characters.";
  }

  async getSuggestions(query: string): Promise<ZoteroItem[]> {
    this.latest = query;
    if (query.trim().length < 2) {
      this.emptyStateText = "Type at least two characters.";
      return [];
    }
    await new Promise((r) => window.setTimeout(r, 250));
    if (query !== this.latest) return this.last;
    try {
      const res = await this.client.search(query);
      if (query !== this.latest) return this.last;
      this.emptyStateText = "No matching parent items in My Library.";
      this.last = res.items;
      if (res.truncated) new Notice(`Showing the first ${res.items.length} of ${res.total} matches. Refine the search.`);
      return res.items;
    } catch (e) {
      this.emptyStateText = e instanceof Error ? e.message : String(e);
      return [];
    }
  }

  renderSuggestion(item: ZoteroItem, el: HTMLElement): void {
    el.createDiv({ text: item.data.title || "(untitled)" });
    const parts = [item.meta.creatorSummary, item.meta.parsedDate?.slice(0, 4), item.data.citationKey ? `@${item.data.citationKey}` : "no citekey"];
    el.createEl("small", { text: parts.filter(Boolean).join(" · ") });
  }

  onChooseSuggestion(item: ZoteroItem): void {
    this.onPick(item);
  }
}

class PdfChoiceModal extends SuggestModal<PdfCandidate> {
  private readonly candidates: PdfCandidate[];
  private resolve: (c: PdfCandidate | null) => void = () => {};
  private chosen = false;

  constructor(app: App, candidates: PdfCandidate[]) {
    super(app);
    this.candidates = candidates;
    this.setPlaceholder("Several PDFs are attached. Choose the one to copy into the vault.");
  }

  choose(): Promise<PdfCandidate | null> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  getSuggestions(query: string): PdfCandidate[] {
    const q = query.toLowerCase();
    return this.candidates.filter((c) => c.label.toLowerCase().includes(q));
  }

  renderSuggestion(c: PdfCandidate, el: HTMLElement): void {
    el.createDiv({ text: c.label });
  }

  onChooseSuggestion(c: PdfCandidate): void {
    this.chosen = true;
    this.resolve(c);
  }

  onClose(): void {
    // Obsidian closes the modal before calling onChooseSuggestion.
    window.setTimeout(() => {
      if (!this.chosen) this.resolve(null);
    }, 0);
  }
}

class MetadataOnlyModal extends Modal {
  private readonly unavailable: PdfCandidate[];
  private resolve: (ok: boolean) => void = () => {};
  private answered = false;

  constructor(app: App, unavailable: PdfCandidate[]) {
    super(app);
    this.unavailable = unavailable;
  }

  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  onOpen(): void {
    this.setTitle("No readable PDF");
    const { contentEl } = this;
    if (this.unavailable.length === 0) {
      contentEl.createEl("p", { text: "This item has no PDF attachment in Zotero." });
    } else {
      contentEl.createEl("p", { text: "No attached PDF can be copied:" });
      const ul = contentEl.createEl("ul");
      for (const c of this.unavailable) ul.createEl("li", { text: `${c.label}: ${c.problem ?? "unavailable"}` });
    }
    contentEl.createEl("p", { text: "Import the metadata only? The note will have no PDF link." });
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.finish(false)))
      .addButton((b) => b.setButtonText("Import metadata only").setCta().onClick(() => this.finish(true)));
  }

  private finish(ok: boolean): void {
    this.answered = true;
    this.resolve(ok);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }
}

function describe(value: unknown): string {
  if (value === undefined) return "(not set)";
  if (value === null || value === "") return "(empty)";
  if (Array.isArray(value)) return value.length ? value.map(describe).join("\n") : "(empty list)";
  return typeof value === "string" ? value : JSON.stringify(value);
}

class ReviewModal extends Modal {
  private readonly review: Review;
  private resolve: (ok: boolean) => void = () => {};
  private answered = false;

  constructor(app: App, review: Review) {
    super(app);
    this.review = review;
  }

  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  onOpen(): void {
    const { review, contentEl } = this;
    const adopt = review.kind === "adopt";
    this.setTitle(adopt ? "Adopt this note?" : "Update metadata from Zotero?");
    contentEl.createEl("p", { text: `Note: ${review.notePath}` });
    const r = review.record;
    contentEl.createEl("p", { text: `Zotero: @${r.citekey}${r.title ? ` · ${r.title}` : ""} · item ${r.itemKey}` });
    if (adopt) {
      contentEl.createEl("p", {
        text: "This note has no Zotero identity yet. Adopting links it to the item above. No PDF is copied or linked; the body and other properties stay as they are.",
      });
    }
    const table = contentEl.createEl("table");
    const head = table.createEl("tr");
    for (const h of ["Property", "Current", "From Zotero"]) head.createEl("th", { text: h });
    for (const c of review.changes) this.row(table, c);
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.finish(false)))
      .addButton((b) =>
        b
          .setButtonText(adopt ? "Adopt note" : `Apply ${review.changes.length} change${review.changes.length === 1 ? "" : "s"}`)
          .setCta()
          .onClick(() => this.finish(true)),
      );
  }

  private row(table: HTMLElement, c: FieldChange): void {
    const tr = table.createEl("tr");
    tr.createEl("td", { text: c.key });
    for (const v of ["before" in c ? c.before : undefined, c.after]) {
      const td = tr.createEl("td", { text: describe(v) });
      td.addClass("zotero-literature-importer-value");
    }
  }

  private finish(ok: boolean): void {
    this.answered = true;
    this.resolve(ok);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }
}

class ReplaceModal extends Modal {
  private readonly request: ReplaceRequest;
  private resolve: (ok: boolean) => void = () => {};
  private answered = false;

  constructor(app: App, request: ReplaceRequest) {
    super(app);
    this.request = request;
  }

  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  onOpen(): void {
    this.setTitle("Replace the extracted text?");
    const { contentEl } = this;
    contentEl.createEl("p", { text: `${this.request.path} differs from a fresh extraction:` });
    const ul = contentEl.createEl("ul");
    for (const r of this.request.reasons) ul.createEl("li", { text: r });
    contentEl.createEl("p", { text: "Replacing it discards its current contents." });
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Keep current file").onClick(() => this.finish(false)))
      .addButton((b) => b.setButtonText("Replace").setDestructive().onClick(() => this.finish(true)));
  }

  private finish(ok: boolean): void {
    this.answered = true;
    this.resolve(ok);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }
}
