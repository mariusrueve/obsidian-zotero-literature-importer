// New-note import transaction. Obsidian and Zotero I/O are injected as ports.
import { createHash } from "node:crypto";
import {
  PAPER_DIR,
  PDF_DIR,
  citekeyProblem,
  libraryIdentity,
  notePath as noteTarget,
  paperFields,
  pdfPath as pdfTarget,
  renderNewNote,
  type PaperFields,
  type PdfLink,
} from "./metadata.ts";
import { hasPdfSignature, type ZoteroItem } from "./zotero.ts";

export interface Identity {
  library?: string;
  itemKey?: string;
}

export interface VaultPort {
  /** Every indexed file and folder path. */
  listPaths(): string[];
  /** Filesystem check; case-insensitive on macOS volumes. */
  existsOnDisk(path: string): Promise<boolean>;
  /** Vault notes whose frontmatter claims this identity. */
  findIdentityClaims(library: string, itemKey: string): Promise<string[]>;
  /** Identity in a note's frontmatter; "none" without frontmatter or identity. */
  readIdentity(path: string): Promise<Identity | "none" | "malformed">;
  readBinary(path: string): Promise<ArrayBuffer>;
  isEmptyFolder(path: string): boolean;
  createFolder(path: string): Promise<void>;
  /** Must fail when the path exists. */
  createBinary(path: string, data: ArrayBuffer): Promise<void>;
  /** Must fail when the path exists. */
  createText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface SourcePort {
  readFile(absolutePath: string): Promise<ArrayBuffer>;
}

export interface PdfCandidate {
  attachmentKey: string;
  label: string;
  /** Resolved local path, as Zotero spells it. Absent when unavailable. */
  sourcePath?: string;
  problem?: string;
}

export interface Prompts {
  /** Called only with two or more readable PDFs. Null cancels. */
  choosePdf(readable: PdfCandidate[]): Promise<PdfCandidate | null>;
  /** Called when no PDF is readable. False cancels. */
  confirmMetadataOnly(unavailable: PdfCandidate[]): Promise<boolean>;
}

export type ImportOutcome =
  | { kind: "created"; notePath: string; pdfPath: string | null; reusedPdf: boolean }
  | { kind: "existing"; notePath: string }
  | { kind: "conflict"; message: string; paths?: string[] }
  | { kind: "cancelled" };

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

export interface ImportDeps {
  vault: VaultPort;
  source: SourcePort;
  prompts: Prompts;
}

interface Plan {
  kind: "plan";
  fields: PaperFields;
  notePath: string;
  pdfPath: string;
  pdfExists: boolean;
}

export async function importPaper(item: ZoteroItem, candidates: PdfCandidate[], deps: ImportDeps): Promise<ImportOutcome> {
  const first = await preflight(item, deps.vault);
  if (first.kind !== "plan") return first;

  const readable = candidates.filter((c) => c.sourcePath && !c.problem);
  let chosen: PdfCandidate | null = null;
  if (readable.length === 1) {
    chosen = readable[0];
  } else if (readable.length > 1) {
    chosen = await deps.prompts.choosePdf(readable);
    if (!chosen) return { kind: "cancelled" };
  } else if (!(await deps.prompts.confirmMetadataOnly(candidates))) {
    return { kind: "cancelled" };
  }

  // The vault may have changed while a prompt was open.
  const plan = await preflight(item, deps.vault);
  if (plan.kind !== "plan") return plan;
  return execute(plan, chosen, deps);
}

export async function preflight(item: ZoteroItem, vault: VaultPort): Promise<Plan | ImportOutcome> {
  const problem = citekeyProblem(item.data.citationKey);
  if (problem) return { kind: "conflict", message: problem };
  const library = libraryIdentity(item);
  if (!library) {
    return {
      kind: "conflict",
      message: `Zotero reported no usable library identifier (${item.library.type} ${item.library.id}). Sign in to Zotero sync so My Library has a stable ID, then import again.`,
    };
  }

  const claims = await vault.findIdentityClaims(library, item.key);
  if (claims.length > 1) {
    return {
      kind: "conflict",
      message: `Several notes claim Zotero item ${item.key}. Keep one, remove zotero_item_key from the others, then import again.`,
      paths: claims,
    };
  }
  if (claims.length === 1) return { kind: "existing", notePath: claims[0] };

  const fields = paperFields(item, library);
  const notePath = noteTarget(fields.citekey);
  const pdfPath = pdfTarget(fields.citekey);
  const paths = vault.listPaths();

  for (const target of [notePath, pdfPath]) {
    const clash = foldCollision(target, paths);
    if (clash) {
      return {
        kind: "conflict",
        message: `“${clash.existing}” differs from the target “${clash.target}” only by letter case or Unicode form. Rename or move it, then import again.`,
        paths: [clash.existing],
      };
    }
  }

  if (paths.includes(notePath) || (await vault.existsOnDisk(notePath))) {
    const identity = await vault.readIdentity(notePath);
    if (identity === "malformed") {
      return { kind: "conflict", message: `“${notePath}” already exists and its frontmatter cannot be parsed. Fix the YAML, then import again.`, paths: [notePath] };
    }
    if (identity !== "none" && identity.library === library && identity.itemKey === item.key) {
      return { kind: "existing", notePath };
    }
    if (identity !== "none" && (identity.library || identity.itemKey)) {
      return {
        kind: "conflict",
        message: `“${notePath}” belongs to a different Zotero item (${identity.library ?? "?"} ${identity.itemKey ?? "?"}). Resolve the duplicate citation key in Zotero, then import again.`,
        paths: [notePath],
      };
    }
    return {
      kind: "conflict",
      message: `“${notePath}” already exists without a Zotero identity. Adopting existing notes is not available yet; nothing was changed.`,
      paths: [notePath],
    };
  }

  return { kind: "plan", fields, notePath, pdfPath, pdfExists: paths.includes(pdfPath) || (await vault.existsOnDisk(pdfPath)) };
}

/** Finds an indexed path, or a parent folder, equal to the target after NFC case folding but spelled differently. */
export function foldCollision(target: string, paths: string[]): { target: string; existing: string } | null {
  const fold = (p: string) => p.normalize("NFC").toLowerCase();
  const parts = target.split("/");
  const prefixes = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  const byFold = new Map<string, string[]>();
  for (const p of paths) {
    const k = fold(p);
    const list = byFold.get(k);
    if (list) list.push(p);
    else byFold.set(k, [p]);
  }
  for (const prefix of prefixes) {
    const existing = byFold.get(fold(prefix))?.find((p) => p !== prefix);
    if (existing) return { target: prefix, existing };
  }
  return null;
}

export function sha256(data: ArrayBuffer): string {
  return createHash("sha256").update(new Uint8Array(data)).digest("hex");
}

async function execute(plan: Plan, chosen: PdfCandidate | null, deps: ImportDeps): Promise<ImportOutcome> {
  const { vault } = deps;
  let bytes: ArrayBuffer | null = null;
  let hash = "";
  let reusedPdf = false;

  if (chosen) {
    try {
      bytes = await deps.source.readFile(chosen.sourcePath as string);
    } catch (e) {
      throw new ImportError(`Could not read the attachment “${chosen.label}”: ${(e as Error).message}. Nothing was written.`);
    }
    if (!hasPdfSignature(new Uint8Array(bytes))) {
      throw new ImportError(`The attachment “${chosen.label}” is no longer a PDF. Nothing was written.`);
    }
    hash = sha256(bytes);
    if (plan.pdfExists) {
      const existing = await vault.readBinary(plan.pdfPath);
      if (sha256(existing) !== hash) {
        return {
          kind: "conflict",
          message: `“${plan.pdfPath}” already exists and is a different file. Move or rename it, then import again.`,
          paths: [plan.pdfPath],
        };
      }
      // Byte-identical: left by an earlier interrupted attempt for this paper.
      reusedPdf = true;
    }
  }

  const createdFolders: string[] = [];
  let createdPdf = false;
  try {
    const folders = chosen ? [PAPER_DIR, "paper/attachments", PDF_DIR] : [PAPER_DIR];
    for (const folder of folders) {
      if (!(await vault.existsOnDisk(folder))) {
        await vault.createFolder(folder);
        createdFolders.push(folder);
      }
    }

    let link: PdfLink | null = null;
    if (chosen && bytes) {
      if (!reusedPdf) {
        await vault.createBinary(plan.pdfPath, bytes);
        createdPdf = true;
        if (sha256(await vault.readBinary(plan.pdfPath)) !== hash) {
          throw new Error("the copied PDF does not match the source bytes");
        }
      }
      link = { vaultPath: plan.pdfPath, attachmentKey: chosen.attachmentKey };
    }

    await vault.createText(plan.notePath, renderNewNote(plan.fields, link));
    return { kind: "created", notePath: plan.notePath, pdfPath: link ? plan.pdfPath : null, reusedPdf };
  } catch (e) {
    const leftovers = await rollback(vault, createdPdf ? { path: plan.pdfPath, hash } : null, createdFolders);
    const tail = leftovers.length
      ? ` Could not remove: ${leftovers.join(", ")}. Importing again reuses an unchanged PDF copy.`
      : " Files created by this attempt were removed.";
    throw new ImportError(`Import failed: ${(e as Error).message}.${tail}`);
  }
}

/** Removes only what this attempt created and still owns. Returns paths left behind. */
async function rollback(vault: VaultPort, pdf: { path: string; hash: string } | null, folders: string[]): Promise<string[]> {
  const left: string[] = [];
  if (pdf) {
    try {
      if (sha256(await vault.readBinary(pdf.path)) === pdf.hash) await vault.remove(pdf.path);
      else left.push(pdf.path);
    } catch {
      if (await vault.existsOnDisk(pdf.path).catch(() => true)) left.push(pdf.path);
    }
  }
  for (const folder of [...folders].reverse()) {
    try {
      if (vault.isEmptyFolder(folder)) await vault.remove(folder);
    } catch {
      // An empty folder left behind is harmless.
    }
  }
  return left;
}

/** Runs operations one at a time, in call order. */
export class Serializer {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
