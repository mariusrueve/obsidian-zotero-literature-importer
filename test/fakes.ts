import { parse } from "yaml";
import { readNote } from "../src/frontmatter.ts";
import { NoteChangedError, type PdfCandidate, type Prompts, type Review, type SourcePort, type VaultPort } from "../src/importer.ts";
import type { ZoteroItem } from "../src/zotero.ts";

export const enc = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;
export const pdfBytes = (tag: string): ArrayBuffer => enc(`%PDF-1.7\n${tag}\n%%EOF\n`);

/** In-memory vault with case-insensitive "disk" lookups, like macOS APFS. */
export class FakeVault implements VaultPort {
  files = new Map<string, ArrayBuffer | string>();
  folders = new Set<string>();
  failCreateText: Error | null = null;
  failReplace: Error | null = null;
  failRemove = false;
  log: string[] = [];

  constructor(init: Record<string, string | ArrayBuffer> = {}) {
    for (const [p, v] of Object.entries(init)) {
      this.files.set(p, v);
      this.addParents(p);
    }
  }

  private addParents(p: string) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) this.folders.add(parts.slice(0, i).join("/"));
  }

  snapshot(): string {
    const entries = [...this.files].map(([p, v]) => [p, typeof v === "string" ? v : Buffer.from(v).toString("base64")]);
    return JSON.stringify({ files: entries.sort(), folders: [...this.folders].sort() });
  }

  listPaths(): string[] {
    return [...this.files.keys(), ...this.folders];
  }

  async existsOnDisk(path: string): Promise<boolean> {
    const f = (p: string) => p.normalize("NFC").toLowerCase();
    return this.listPaths().some((p) => f(p) === f(path));
  }

  async findIdentityClaims(library: string, itemKey: string): Promise<string[]> {
    const out: string[] = [];
    for (const [p, v] of this.files) {
      if (!p.endsWith(".md") || typeof v !== "string") continue;
      const r = readNote(v, parse);
      if (r.ok && String(r.doc.data.zotero_library) === library && String(r.doc.data.zotero_item_key) === itemKey) out.push(p);
    }
    return out;
  }

  async readText(path: string): Promise<string> {
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT ${path}`);
    return typeof v === "string" ? v : Buffer.from(v).toString();
  }

  async replaceText(path: string, expected: string, next: string): Promise<void> {
    if (this.failReplace) throw this.failReplace;
    if (this.files.get(path) !== expected) throw new NoteChangedError(path);
    this.files.set(path, next);
    this.log.push(`modify ${path}`);
  }

  resolveLink(linktext: string): string | null {
    if (this.files.has(linktext)) return linktext;
    const byName = [...this.files.keys()].filter((p) => p.split("/").pop() === linktext || p.split("/").pop() === `${linktext}.md`);
    return byName[0] ?? null;
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    const v = this.files.get(path);
    if (v === undefined) throw new Error(`ENOENT ${path}`);
    return typeof v === "string" ? enc(v) : v.slice(0);
  }

  isEmptyFolder(path: string): boolean {
    return !this.listPaths().some((p) => p.startsWith(path + "/"));
  }

  async createFolder(path: string): Promise<void> {
    if (this.folders.has(path)) throw new Error(`exists ${path}`);
    this.folders.add(path);
    this.log.push(`mkdir ${path}`);
  }

  async createBinary(path: string, data: ArrayBuffer): Promise<void> {
    if (await this.existsOnDisk(path)) throw new Error(`exists ${path}`);
    this.files.set(path, data.slice(0));
    this.log.push(`write ${path}`);
  }

  async createText(path: string, text: string): Promise<void> {
    if (this.failCreateText) throw this.failCreateText;
    if (await this.existsOnDisk(path)) throw new Error(`exists ${path}`);
    this.files.set(path, text);
    this.log.push(`write ${path}`);
  }

  async remove(path: string): Promise<void> {
    if (this.failRemove) throw new Error("remove failed");
    if (!this.files.delete(path)) this.folders.delete(path);
    this.log.push(`rm ${path}`);
  }
}

export class FakeSource implements SourcePort {
  files: Record<string, ArrayBuffer>;
  constructor(files: Record<string, ArrayBuffer>) {
    this.files = files;
  }
  async readFile(p: string): Promise<ArrayBuffer> {
    const v = this.files[p];
    if (!v) throw new Error("ENOENT");
    return v.slice(0);
  }
}

export function prompts(
  opts: { choose?: (c: PdfCandidate[]) => PdfCandidate | null; metadataOnly?: boolean; update?: (r: Review) => boolean } = {},
) {
  const calls: string[] = [];
  const reviews: Review[] = [];
  const p: Prompts = {
    async choosePdf(c) {
      calls.push(`choose:${c.map((x) => x.attachmentKey).join(",")}`);
      return opts.choose ? opts.choose(c) : null;
    },
    async confirmMetadataOnly() {
      calls.push("metadata-only");
      return opts.metadataOnly ?? false;
    },
    async confirmUpdate(r) {
      calls.push(`review:${r.kind}`);
      reviews.push(r);
      return opts.update ? opts.update(r) : false;
    },
  };
  return { prompts: p, calls, reviews };
}

export function item(overrides: Partial<ZoteroItem["data"]> = {}, key = "ITEMAAAA"): ZoteroItem {
  return {
    key,
    library: { type: "user", id: 4242 },
    meta: { creatorSummary: "Doe et al.", parsedDate: "2021-05-01", numChildren: 1 },
    data: {
      key,
      itemType: "journalArticle",
      title: "A Synthetic Paper",
      citationKey: "doeSynthetic2021",
      creators: [
        { creatorType: "author", firstName: "Jane", lastName: "Doe" },
        { creatorType: "editor", firstName: "Ed", lastName: "Itor" },
        { creatorType: "author", name: "Example Consortium" },
      ],
      date: "2021-05-01",
      publicationTitle: "Journal of Tests",
      DOI: "10.1234/test.5678",
      url: "https://example.org/paper",
      abstractNote: 'Line one.\nLine "two".',
      ...overrides,
    },
  };
}
