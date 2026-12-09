// Import, refresh, adoption, and Add PDF transactions. Obsidian and Zotero I/O are injected as ports.
import { createHash } from "node:crypto";
import { diffFields, patchNote, readNote, type FieldChange, type FieldValue, type NoteDoc, type YamlParse } from "./frontmatter.ts";
import { folderChain, inFolder, type Layout } from "./settings.ts";
import {
  basenameProblem,
  bibliographicEntries,
  citekeyProblem,
  identityEntries,
  libraryIdentity,
  normalizeDoi,
  notePath as noteTarget,
  paperFields,
  pdfPath as pdfTarget,
  renderNewNote,
  wikilink,
  type PaperFields,
  type PdfLink,
} from "./metadata.ts";
import { hasPdfSignature, type ZoteroItem } from "./zotero.ts";

export interface VaultPort {
  /** Every indexed file and folder path. */
  listPaths(): string[];
  /** Filesystem check; case-insensitive on macOS volumes. */
  existsOnDisk(path: string): Promise<boolean>;
  /** Vault notes whose frontmatter claims this identity. */
  findIdentityClaims(library: string, itemKey: string): Promise<string[]>;
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  /** Vault path of the existing file a link in `fromPath` resolves to, or null. */
  resolveLink(linktext: string, fromPath: string): string | null;
  isEmptyFolder(path: string): boolean;
  createFolder(path: string): Promise<void>;
  /** Must fail when the path exists. */
  createBinary(path: string, data: ArrayBuffer): Promise<void>;
  /** Must fail when the path exists. */
  createText(path: string, text: string): Promise<void>;
  /** Writes `next` only while the note still reads exactly `expected`; otherwise throws NoteChangedError. */
  replaceText(path: string, expected: string, next: string): Promise<void>;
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

export interface Review {
  kind: "refresh" | "adopt";
  notePath: string;
  record: { citekey: string; title?: string; itemKey: string };
  changes: FieldChange[];
}

export interface Prompts {
  /** Called only with two or more readable PDFs. Null cancels. */
  choosePdf(readable: PdfCandidate[]): Promise<PdfCandidate | null>;
  /** Called when no PDF is readable. False cancels. */
  confirmMetadataOnly(unavailable: PdfCandidate[]): Promise<boolean>;
  /** Field-by-field preview of a metadata update or adoption. False cancels. */
  confirmUpdate(review: Review): Promise<boolean>;
}

type Conflict = { kind: "conflict"; message: string; paths?: string[] };

export type ImportOutcome =
  | { kind: "created"; notePath: string; pdfPath: string | null; reusedPdf: boolean }
  | { kind: "existing"; notePath: string }
  | { kind: "updated"; notePath: string; changes: FieldChange[]; adopted: boolean }
  | Conflict
  | { kind: "cancelled" };

export type AddPdfOutcome =
  | { kind: "added"; notePath: string; pdfPath: string; reusedPdf: boolean }
  | { kind: "present"; notePath: string; pdfPath: string }
  | { kind: "no-pdf"; unavailable: PdfCandidate[] }
  | Conflict
  | { kind: "cancelled" };

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

export class NoteChangedError extends Error {
  constructor(path: string) {
    super(`“${path}” changed before it could be written`);
    this.name = "NoteChangedError";
  }
}

export interface ImportDeps {
  vault: VaultPort;
  source: SourcePort;
  prompts: Prompts;
  parse: YamlParse;
  layout: Layout;
}

interface Plan {
  kind: "plan";
  fields: PaperFields;
  notePath: string;
  pdfPath: string;
  pdfExists: boolean;
}

interface ReviewPlan {
  kind: "review";
  mode: "refresh" | "adopt";
  fields: PaperFields;
  notePath: string;
  text: string;
  next: string;
  changes: FieldChange[];
}

const conflict = (message: string, paths?: string[]): Conflict => (paths ? { kind: "conflict", message, paths } : { kind: "conflict", message });

export async function importPaper(item: ZoteroItem, candidates: PdfCandidate[], deps: ImportDeps): Promise<ImportOutcome> {
  const first = await preflight(item, deps);
  if (first.kind === "review") return applyReview(first, deps);
  if (first.kind !== "plan") return first;

  const chosen = await choosePdf(candidates, deps.prompts, true);
  if (chosen === "cancelled") return { kind: "cancelled" };

  // The vault may have changed while a prompt was open.
  const plan = await preflight(item, deps);
  if (plan.kind === "review") {
    return conflict(`“${plan.notePath}” appeared while the import was waiting. Nothing was written; import again to review it.`, [plan.notePath]);
  }
  if (plan.kind !== "plan") return plan;
  return execute(plan, chosen, deps);
}

/** The sole readable PDF, the prompted choice, null for metadata-only, or "cancelled". */
async function choosePdf(candidates: PdfCandidate[], prompts: Prompts, offerMetadataOnly: boolean): Promise<PdfCandidate | null | "cancelled"> {
  const readable = candidates.filter((c) => c.sourcePath && !c.problem);
  if (readable.length === 1) return readable[0];
  if (readable.length > 1) return (await prompts.choosePdf(readable)) ?? "cancelled";
  if (!offerMetadataOnly) return "cancelled";
  return (await prompts.confirmMetadataOnly(candidates)) ? null : "cancelled";
}

export async function preflight(item: ZoteroItem, deps: ImportDeps): Promise<Plan | ReviewPlan | ImportOutcome> {
  const { vault } = deps;
  const problem = citekeyProblem(item.data.citationKey);
  if (problem) return conflict(problem);
  const library = libraryIdentity(item);
  if (!library) return conflict(`This item is in a ${item.library.type} library. Only My Library is supported; nothing was written.`);

  const fields = paperFields(item, library);
  const claims = await vault.findIdentityClaims(library, item.key);
  if (claims.length > 1) {
    return conflict(`Several notes claim Zotero item ${item.key}. Keep one, remove zotero_item_key from the others, then import again.`, claims);
  }
  if (claims.length === 1) return planReview("refresh", claims[0], fields, deps);

  const notePath = noteTarget(fields.citekey, deps.layout);
  const pdfPath = pdfTarget(fields.citekey, deps.layout);
  const paths = vault.listPaths();

  for (const target of [notePath, pdfPath]) {
    const clash = foldCollision(target, paths);
    if (clash) {
      return conflict(
        `“${clash.existing}” differs from the target “${clash.target}” only by letter case or Unicode form. Rename or move it, then import again.`,
        [clash.existing],
      );
    }
  }

  if (paths.includes(notePath) || (await vault.existsOnDisk(notePath))) return planReview("adopt", notePath, fields, deps);

  return { kind: "plan", fields, notePath, pdfPath, pdfExists: paths.includes(pdfPath) || (await vault.existsOnDisk(pdfPath)) };
}

function present(v: unknown): boolean {
  return v !== undefined && v !== null && v !== "";
}

async function planReview(mode: "refresh" | "adopt", notePath: string, fields: PaperFields, deps: ImportDeps): Promise<ReviewPlan | ImportOutcome> {
  const text = await deps.vault.readText(notePath);
  const read = readNote(text, deps.parse);
  if (!read.ok) return conflict(`“${notePath}” cannot be updated safely: ${read.problem} Fix it, then import again.`, [notePath]);
  const data = read.doc.data;
  const mine = String(data.zotero_library) === fields.zotero_library && String(data.zotero_item_key) === fields.zotero_item_key;

  if (mode === "refresh" && !mine) {
    return conflict(`“${notePath}” no longer claims Zotero item ${fields.zotero_item_key}. Nothing was changed; import again.`, [notePath]);
  }
  if (mode === "adopt" && !mine) {
    const hasLibrary = present(data.zotero_library);
    const hasKey = present(data.zotero_item_key);
    if (hasLibrary !== hasKey) {
      const has = hasLibrary ? `zotero_library: ${String(data.zotero_library)}` : `zotero_item_key: ${String(data.zotero_item_key)}`;
      const missing = hasLibrary ? "zotero_item_key" : "zotero_library";
      const hint =
        String(data.zotero_item_key) === fields.zotero_item_key
          ? `If it is this paper, add zotero_library: "${fields.zotero_library}"`
          : `Add ${missing} if the note belongs to another item`;
      const drop = hasLibrary ? "zotero_library" : "zotero_item_key";
      return conflict(
        `“${notePath}” has an incomplete Zotero identity (${has}, no ${missing}). ${hint}, or remove ${drop} to adopt the note. Then import again.`,
        [notePath],
      );
    }
    if (hasLibrary) {
      return conflict(
        `“${notePath}” belongs to a different Zotero item (${String(data.zotero_library)} ${String(data.zotero_item_key)}). Resolve the duplicate citation key in Zotero, then import again.`,
        [notePath],
      );
    }
    if (typeof data.doi === "string" && data.doi.trim() && fields.doi && normalizeDoi(data.doi) !== normalizeDoi(fields.doi)) {
      return conflict(`“${notePath}” has DOI ${data.doi}, but the Zotero item has ${fields.doi}. It looks like a different paper; nothing was changed.`, [notePath]);
    }
  }
  // A note already carrying this identity (e.g. not yet indexed) is refreshed, never re-adopted.
  const adopting = mode === "adopt" && !mine;

  const desired: [string, FieldValue | undefined][] = [
    ...(adopting && !Object.hasOwn(data, "type") ? [["type", "paper"] as [string, FieldValue]] : []),
    ...bibliographicEntries(fields),
    ...(adopting ? identityEntries(fields) : []),
  ];
  const changes = diffFields(data, desired);
  if (changes.length === 0) return { kind: "existing", notePath };

  const patched = patchNote(read.doc, changes, deps.parse);
  if (!patched.ok) return conflict(`“${notePath}” cannot be updated safely: ${patched.problem} Nothing was changed.`, [notePath]);
  return { kind: "review", mode: adopting ? "adopt" : "refresh", fields, notePath, text, next: patched.text, changes };
}

async function applyReview(plan: ReviewPlan, deps: ImportDeps): Promise<ImportOutcome> {
  const { fields, notePath } = plan;
  const ok = await deps.prompts.confirmUpdate({
    kind: plan.mode,
    notePath,
    record: { citekey: fields.citekey, title: fields.title, itemKey: fields.zotero_item_key },
    changes: plan.changes,
  });
  if (!ok) return { kind: "cancelled" };

  const claims = await deps.vault.findIdentityClaims(fields.zotero_library, fields.zotero_item_key);
  const intact = plan.mode === "refresh" ? claims.every((c) => c === notePath) : claims.length === 0;
  if (!intact) {
    return conflict(`Notes claiming Zotero item ${fields.zotero_item_key} changed after the preview. Nothing was written; import again.`, claims);
  }
  try {
    await deps.vault.replaceText(notePath, plan.text, plan.next);
  } catch (e) {
    if (e instanceof NoteChangedError) {
      return conflict(`“${notePath}” changed after the preview. Nothing was written; import again to review the current version.`, [notePath]);
    }
    throw new ImportError(`Could not update “${notePath}”: ${(e as Error).message}.`);
  }
  return { kind: "updated", notePath, changes: plan.changes, adopted: plan.mode === "adopt" };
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

interface Staged {
  kind: "staged";
  chosen: PdfCandidate;
  bytes: ArrayBuffer;
  hash: string;
  /** A byte-identical copy is already at the target, left by an earlier attempt. */
  reuse: boolean;
}

/** Reads the chosen source and checks the target; writes nothing. */
async function stagePdf(chosen: PdfCandidate, pdfPath: string, pdfExists: boolean, deps: ImportDeps): Promise<Staged | Conflict> {
  let bytes: ArrayBuffer;
  try {
    bytes = await deps.source.readFile(chosen.sourcePath as string);
  } catch (e) {
    throw new ImportError(`Could not read the attachment “${chosen.label}”: ${(e as Error).message}. Nothing was written.`);
  }
  if (!hasPdfSignature(new Uint8Array(bytes))) throw new ImportError(`The attachment “${chosen.label}” is no longer a PDF. Nothing was written.`);
  const hash = sha256(bytes);
  if (pdfExists && sha256(await deps.vault.readBinary(pdfPath)) !== hash) {
    return conflict(`“${pdfPath}” already exists and is a different file. Move or rename it, then try again.`, [pdfPath]);
  }
  return { kind: "staged", chosen, bytes, hash, reuse: pdfExists };
}

/** What one attempt created, so a failure removes only that. */
interface Txn {
  folders: string[];
  pdf: { path: string; hash: string } | null;
}

async function ensureFolders(vault: VaultPort, folders: string[], txn: Txn): Promise<void> {
  for (const folder of folders) {
    if (!(await vault.existsOnDisk(folder))) {
      await vault.createFolder(folder);
      txn.folders.push(folder);
    }
  }
}

async function writePdf(vault: VaultPort, staged: Staged, pdfPath: string, folders: string[], txn: Txn): Promise<void> {
  await ensureFolders(vault, folders, txn);
  if (staged.reuse) return;
  await vault.createBinary(pdfPath, staged.bytes);
  txn.pdf = { path: pdfPath, hash: staged.hash };
  if (sha256(await vault.readBinary(pdfPath)) !== staged.hash) throw new Error("the copied PDF does not match the source bytes");
}

async function execute(plan: Plan, chosen: PdfCandidate | null, deps: ImportDeps): Promise<ImportOutcome> {
  const { vault } = deps;
  const staged = chosen ? await stagePdf(chosen, plan.pdfPath, plan.pdfExists, deps) : null;
  if (staged?.kind === "conflict") return staged;

  const txn: Txn = { folders: [], pdf: null };
  try {
    let link: PdfLink | null = null;
    if (staged) {
      await writePdf(vault, staged, plan.pdfPath, folderChain(deps.layout.notes, deps.layout.pdfs), txn);
      link = { vaultPath: plan.pdfPath, attachmentKey: staged.chosen.attachmentKey };
    } else {
      await ensureFolders(vault, folderChain(deps.layout.notes), txn);
    }
    await vault.createText(plan.notePath, renderNewNote(plan.fields, link));
    return { kind: "created", notePath: plan.notePath, pdfPath: link ? plan.pdfPath : null, reusedPdf: !!staged?.reuse };
  } catch (e) {
    throw new ImportError(`Import failed: ${(e as Error).message}.${await rollbackMessage(vault, txn, "Importing")}`);
  }
}

interface AddPlan {
  kind: "plan";
  text: string;
  doc: NoteDoc;
  pdfPath: string;
  pdfExists: boolean;
  /** The note already links the target path, which is missing. */
  keepLink: boolean;
}

/**
 * Copies a chosen Zotero PDF for an identified note and links it. The PDF is named after the
 * note's basename; the note body and unrelated properties are untouched.
 */
export async function addPdf(notePath: string, item: ZoteroItem, candidates: PdfCandidate[], deps: ImportDeps): Promise<AddPdfOutcome> {
  const first = await planAddPdf(notePath, item, deps);
  if (first.kind !== "plan") return first;

  const readable = candidates.filter((c) => c.sourcePath && !c.problem);
  if (readable.length === 0) return { kind: "no-pdf", unavailable: candidates };
  const chosen = await choosePdf(candidates, deps.prompts, false);
  if (chosen === null || chosen === "cancelled") return { kind: "cancelled" };

  const plan = await planAddPdf(notePath, item, deps);
  if (plan.kind !== "plan") return plan;
  if (plan.text !== first.text) return conflict(`“${notePath}” changed while the PDF was being chosen. Nothing was written; run Add PDF again.`, [notePath]);

  const staged = await stagePdf(chosen, plan.pdfPath, plan.pdfExists, deps);
  if (staged.kind === "conflict") return staged;
  const changes = diffFields(plan.doc.data, [
    ["zotero_attachment_key", chosen.attachmentKey],
    ["pdf", plan.keepLink ? undefined : wikilink(plan.pdfPath)],
  ]);
  const patched = patchNote(plan.doc, changes, deps.parse);
  if (!patched.ok) return conflict(`“${notePath}” cannot be updated safely: ${patched.problem} Nothing was written.`, [notePath]);

  const { vault } = deps;
  const txn: Txn = { folders: [], pdf: null };
  try {
    await writePdf(vault, staged, plan.pdfPath, folderChain(deps.layout.pdfs), txn);
    await vault.replaceText(notePath, plan.text, patched.text);
    return { kind: "added", notePath, pdfPath: plan.pdfPath, reusedPdf: staged.reuse };
  } catch (e) {
    const why = e instanceof NoteChangedError ? `“${notePath}” changed during the copy` : (e as Error).message;
    throw new ImportError(`Add PDF failed: ${why}.${await rollbackMessage(vault, txn, "Running Add PDF again")}`);
  }
}

async function planAddPdf(notePath: string, item: ZoteroItem, deps: ImportDeps): Promise<AddPlan | AddPdfOutcome> {
  const { vault } = deps;
  const library = libraryIdentity(item);
  if (!library) return conflict(`This item is in a ${item.library.type} library. Only My Library is supported; nothing was written.`);

  const text = await vault.readText(notePath);
  const read = readNote(text, deps.parse);
  if (!read.ok) return conflict(`“${notePath}” cannot be updated safely: ${read.problem} Fix it, then try again.`, [notePath]);
  const data = read.doc.data;
  if (String(data.zotero_library) !== library || String(data.zotero_item_key) !== item.key) {
    return conflict(`“${notePath}” is not identified as Zotero item ${item.key}. Run Import paper to adopt it first.`, [notePath]);
  }

  const base = (notePath.split("/").pop() ?? "").replace(/\.md$/i, "");
  const problem = basenameProblem(base);
  if (problem) return conflict(problem, [notePath]);
  const pdfPath = inFolder(deps.layout.pdfs, `${base}.pdf`);
  const paths = vault.listPaths();
  const clash = foldCollision(pdfPath, paths);
  if (clash) {
    return conflict(`“${clash.existing}” differs from the target “${clash.target}” only by letter case or Unicode form. Rename or move it, then try again.`, [
      clash.existing,
    ]);
  }

  let keepLink = false;
  if (present(data.pdf)) {
    if (typeof data.pdf !== "string") return conflict(`The pdf property of “${notePath}” is not a link. Nothing was changed.`, [notePath]);
    const linktext = linkTarget(data.pdf);
    const resolved = vault.resolveLink(linktext, notePath);
    // A linked PDF named after the note counts as present, wherever an earlier folder setting put it.
    if (resolved === pdfPath || resolved?.split("/").pop() === `${base}.pdf`) return { kind: "present", notePath, pdfPath: resolved };
    if (resolved !== null || linktext !== pdfPath) {
      return conflict(`The pdf property of “${notePath}” points to “${resolved ?? linktext}”, not “${pdfPath}”. Nothing was changed.`, [notePath]);
    }
    keepLink = true;
  }

  const pdfExists = paths.includes(pdfPath) || (await vault.existsOnDisk(pdfPath));
  return { kind: "plan", text, doc: read.doc, pdfPath, pdfExists, keepLink };
}

/** The path part of a wikilink (without alias or subpath); other strings as written. */
export function linkTarget(value: string): string {
  const m = value.trim().match(/^!?\[\[([^\]]*)\]\]$/);
  return (m ? m[1].split("|")[0].split("#")[0] : value).trim();
}

async function rollbackMessage(vault: VaultPort, txn: Txn, retry: string): Promise<string> {
  const left = await rollback(vault, txn);
  return left.length ? ` Could not remove: ${left.join(", ")}. ${retry} again reuses an unchanged PDF copy.` : " Files created by this attempt were removed.";
}

/** Removes only what this attempt created and still owns. Returns paths left behind. */
async function rollback(vault: VaultPort, txn: Txn): Promise<string[]> {
  const left: string[] = [];
  const pdf = txn.pdf;
  if (pdf) {
    try {
      if (sha256(await vault.readBinary(pdf.path)) === pdf.hash) await vault.remove(pdf.path);
      else left.push(pdf.path);
    } catch {
      if (await vault.existsOnDisk(pdf.path).catch(() => true)) left.push(pdf.path);
    }
  }
  for (const folder of [...txn.folders].reverse()) {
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
