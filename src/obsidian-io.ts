// Obsidian and local-filesystem adapters for the importer ports.
import { readFile } from "node:fs/promises";
import { type App, TFile, TFolder, getFrontMatterInfo, parseYaml } from "obsidian";
import type { Identity, SourcePort, VaultPort } from "./importer.ts";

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

  async readIdentity(path: string): Promise<Identity | "none" | "malformed"> {
    const info = getFrontMatterInfo(await this.app.vault.adapter.read(path));
    if (!info.exists) return "none";
    let fm: unknown;
    try {
      fm = parseYaml(info.frontmatter);
    } catch {
      return "malformed";
    }
    if (fm === null || fm === undefined) return "none";
    if (typeof fm !== "object" || Array.isArray(fm)) return "malformed";
    const o = fm as Record<string, unknown>;
    const library = o.zotero_library === undefined ? undefined : String(o.zotero_library);
    const itemKey = o.zotero_item_key === undefined ? undefined : String(o.zotero_item_key);
    return library || itemKey ? { library, itemKey } : "none";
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
