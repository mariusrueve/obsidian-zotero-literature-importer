// Obsidian and local-filesystem adapters for the importer ports.
import { readFile } from "node:fs/promises";
import { type App, TFile, TFolder } from "obsidian";
import { NoteChangedError, type SourcePort, type VaultPort } from "./importer.ts";

export class ObsidianVault implements VaultPort {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  listPaths(): string[] {
    return this.app.vault
      .getAllLoadedFiles()
      .map((f) => f.path)
      .filter((p) => p !== "/" && p !== "");
  }

  existsOnDisk(path: string): Promise<boolean> {
    return this.app.vault.adapter.exists(path);
  }

  async findIdentityClaims(library: string, itemKey: string): Promise<string[]> {
    const claims: string[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (fm && String(fm.zotero_library) === library && String(fm.zotero_item_key) === itemKey) claims.push(file.path);
    }
    return claims;
  }

  readText(path: string): Promise<string> {
    return this.app.vault.adapter.read(path);
  }

  async replaceText(path: string, expected: string, next: string): Promise<void> {
    const file = this.app.vault.getFileByPath(path);
    if (!file) throw new NoteChangedError(path);
    // process() hands over the current contents and writes the result atomically.
    await this.app.vault.process(file, (current) => {
      if (current !== expected) throw new NoteChangedError(path);
      return next;
    });
  }

  resolveLink(linktext: string, fromPath: string): string | null {
    return this.app.metadataCache.getFirstLinkpathDest(linktext, fromPath)?.path ?? null;
  }

  readBinary(path: string): Promise<ArrayBuffer> {
    return this.app.vault.adapter.readBinary(path);
  }

  isEmptyFolder(path: string): boolean {
    const folder = this.app.vault.getFolderByPath(path);
    return !!folder && folder.children.length === 0;
  }

  async createFolder(path: string): Promise<void> {
    await this.app.vault.createFolder(path);
  }

  async createBinary(path: string, data: ArrayBuffer): Promise<void> {
    if (await this.existsOnDisk(path)) throw new Error(`“${path}” appeared before it could be written`);
    await this.app.vault.createBinary(path, data);
  }

  async createText(path: string, text: string): Promise<void> {
    if (await this.existsOnDisk(path)) throw new Error(`“${path}” appeared before it could be written`);
    await this.app.vault.create(path, text);
  }

  async remove(path: string): Promise<void> {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile || f instanceof TFolder) await this.app.vault.delete(f, true);
  }
}

export const localSource: SourcePort = {
  async readFile(absolutePath: string): Promise<ArrayBuffer> {
    const buf = await readFile(absolutePath);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  },
};
