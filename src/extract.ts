// Extract PDF text: a page-marked Markdown derivative of a note's vault PDF, with provenance.
// PDF parsing and vault I/O are injected as ports.
import { createHash } from "node:crypto";
import { diffFields, patchNote, readNote, renderEntry, type YamlParse } from "./frontmatter.ts";
import { NoteChangedError, foldCollision, linkTarget, sha256, type VaultPort } from "./importer.ts";
import { UNSAFE_CHARS, folderChain, inFolder, type Layout } from "./settings.ts";
import { wikilink } from "./metadata.ts";

export const GENERATOR = "zotero-literature-importer";

export interface TextRun {
  str: string;
  hasEOL: boolean;
}

export interface PdfDocument {
  numPages: number;
  /** Text runs of a one-based page. */
  pageText(page: number): Promise<TextRun[]>;
  close(): Promise<void>;
}

export interface PdfTextReader {
  converter: string;
  version: string;
  /** Throws PdfReadError when the PDF cannot be opened. */
  open(data: ArrayBuffer): Promise<PdfDocument>;
}

export class PdfReadError extends Error {
  readonly kind: "encrypted" | "unreadable";
  constructor(kind: "encrypted" | "unreadable", message: string) {
    super(message);
    this.name = "PdfReadError";
    this.kind = kind;
  }
}

export class ExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractError";
  }
}

export interface ReplaceRequest {
  path: string;
  reasons: string[];
}

export interface ExtractDeps {
  vault: VaultPort;
  reader: PdfTextReader;
  parse: YamlParse;
  layout: Layout;
  /** Asked before a changed derivative is replaced. False cancels. */
  confirmReplace(request: ReplaceRequest): Promise<boolean>;
}

type Conflict = { kind: "conflict"; message: string; paths?: string[] };

export type ExtractOutcome =
  | {
      kind: "extracted";
      notePath: string;
      outPath: string;
      write: "created" | "replaced" | "unchanged";
      linked: boolean;
      pages: number;
      blankPages: number[];
      failedPages: number[];
    }
  | { kind: "no-pdf"; notePath: string; message: string }
  | { kind: "no-text"; pdfPath: string; pages: number }
  | { kind: "unreadable"; pdfPath: string; reason: "encrypted" | "unreadable"; message: string }
  | Conflict
  | { kind: "cancelled" };

export type PageResult = { kind: "text"; text: string } | { kind: "blank" } | { kind: "failed" };

const conflict = (message: string, paths?: string[]): Conflict => (paths ? { kind: "conflict", message, paths } : { kind: "conflict", message });

const present = (v: unknown) => v !== undefined && v !== null && v !== "";

/** Joins PDF.js text runs into Markdown-safe text: tidy line ends, no control characters or HTML comments. */
export function runsToText(runs: TextRun[]): string {
  let s = "";
  for (const r of runs) s += r.hasEOL ? `${r.str}\n` : r.str;
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\t\n\u0080-\u009f])\p{Cc}/gu, "") // C0 controls and DEL, except tab and newline
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(/<!--/g, "<\\!--");
}

export function pageMarker(page: number): string {
  return `<!-- PDF page ${page} -->`;
}

const BLANK = "_No embedded text on this page._";
const FAILED = "_Text extraction failed on this page._";

export interface Provenance {
  pdfPath: string;
  sourceHash: string;
  converter: string;
  version: string;
}

const pageList = (pages: number[]) => `[${pages.join(", ")}]`;

/** The generated file. Deterministic: the same PDF and converter give the same bytes. */
export function renderFulltext(prov: Provenance, pages: PageResult[]): string {
  const body = pages
    .map((p, i) => `${pageMarker(i + 1)}\n\n${p.kind === "text" ? p.text : p.kind === "blank" ? BLANK : FAILED}\n`)
    .join("\n");
  const blank = numbered(pages, "blank");
  const failed = numbered(pages, "failed");
  const lines = [
    "---",
    ...renderEntry("type", "fulltext"),
    ...renderEntry("generated_by", GENERATOR),
    ...renderEntry("source_pdf", prov.pdfPath),
    ...renderEntry("source_sha256", prov.sourceHash),
    ...renderEntry("converter", prov.converter),
    ...renderEntry("converter_version", prov.version),
    ...renderEntry("pages", pages.length),
    ...renderEntry("extraction", blank.length || failed.length ? "partial" : "complete"),
    ...(blank.length ? [`pages_without_text: ${pageList(blank)}`] : []),
    ...(failed.length ? [`pages_failed: ${pageList(failed)}`] : []),
    ...renderEntry("content_sha256", textHash(body)),
    "---",
    "",
  ];
  return lines.join("\n") + body;
}

function numbered(pages: PageResult[], kind: PageResult["kind"]): number[] {
  return pages.flatMap((p, i) => (p.kind === kind ? [i + 1] : []));
}

function textHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function readPages(data: ArrayBuffer, reader: PdfTextReader): Promise<PageResult[]> {
  const doc = await reader.open(data);
  try {
    const pages: PageResult[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      try {
        const text = runsToText(await doc.pageText(n));
        pages.push(text ? { kind: "text", text } : { kind: "blank" });
      } catch {
        pages.push({ kind: "failed" });
      }
    }
    return pages;
  } finally {
    await doc.close().catch(() => undefined);
  }
}

interface Plan {
  kind: "plan";
  pdfPath: string;
  outPath: string;
}

/** Resolves the note's vault PDF and the derivative path; writes nothing. */
async function planExtract(notePath: string, deps: ExtractDeps): Promise<Plan | ExtractOutcome> {
  const { vault } = deps;
  const read = readNote(await vault.readText(notePath), deps.parse);
  if (!read.ok) return conflict(`“${notePath}” cannot be updated safely: ${read.problem} Fix it, then try again.`, [notePath]);
  const data = read.doc.data;

  if (!present(data.pdf)) return { kind: "no-pdf", notePath, message: `“${notePath}” has no pdf property. Run Add PDF first.` };
  if (typeof data.pdf !== "string") return conflict(`The pdf property of “${notePath}” is not a link. Nothing was changed.`, [notePath]);
  const pdfLink = linkTarget(data.pdf);
  const pdfPath = vault.resolveLink(pdfLink, notePath);
  if (!pdfPath) return { kind: "no-pdf", notePath, message: `The pdf property of “${notePath}” points to “${pdfLink}”, which is not in the vault.` };
  if (!/\.pdf$/i.test(pdfPath)) return conflict(`The pdf property of “${notePath}” points to “${pdfPath}”, which is not a PDF.`, [notePath]);

  const base = (pdfPath.split("/").pop() ?? "").replace(/\.pdf$/i, "");
  const bad = base.match(UNSAFE_CHARS);
  if (bad || base.startsWith(".") || base !== base.trim() || base === "") {
    return conflict(`The PDF name “${base}” cannot name the text file${bad ? ` (it contains “${bad[0]}”)` : ""}. Rename the PDF, then try again.`, [pdfPath]);
  }
  const name = `${base}.fulltext.md`;
  let outPath = inFolder(deps.layout.fulltext, name);
  // A derivative the note already links keeps its place after the folder setting changes.
  if (typeof data.fulltext === "string") {
    const linked = vault.resolveLink(linkTarget(data.fulltext), notePath);
    if (linked && linked.split("/").pop() === name) outPath = linked;
  }
  const clash = foldCollision(outPath, vault.listPaths());
  if (clash) {
    return conflict(`“${clash.existing}” differs from the target “${clash.target}” only by letter case or Unicode form. Rename or move it, then try again.`, [
      clash.existing,
    ]);
  }

  const link = fulltextLink(data.fulltext, notePath, outPath, deps);
  if (link.kind === "conflict") return link;
  return { kind: "plan", pdfPath, outPath };
}

/** Whether the note's fulltext property is unset, already points at the target, or points elsewhere. */
function fulltextLink(value: unknown, notePath: string, outPath: string, deps: ExtractDeps): { kind: "unset" | "linked" } | Conflict {
  if (!present(value)) return { kind: "unset" };
  if (typeof value !== "string") return conflict(`The fulltext property of “${notePath}” is not a link. Nothing was changed.`, [notePath]);
  const linktext = linkTarget(value);
  const resolved = deps.vault.resolveLink(linktext, notePath);
  // A link spelled as the exact target path counts as ours even while the file is missing.
  if (resolved === outPath || (resolved === null && linktext === outPath)) return { kind: "linked" };
  return conflict(`The fulltext property of “${notePath}” points to “${resolved ?? linktext}”, not “${outPath}”. Nothing was changed.`, [notePath]);
}

/**
 * Extracts the embedded text of the note's vault PDF into a page-marked derivative, then links it
 * from the note. The note body and other properties are untouched.
 */
export async function extractPdfText(notePath: string, deps: ExtractDeps): Promise<ExtractOutcome> {
  const plan = await planExtract(notePath, deps);
  if (plan.kind !== "plan") return plan;
  const { pdfPath, outPath } = plan;
  const { vault, reader } = deps;

  let bytes: ArrayBuffer;
  try {
    bytes = await vault.readBinary(pdfPath);
  } catch (e) {
    return { kind: "unreadable", pdfPath, reason: "unreadable", message: `The vault PDF could not be read: ${(e as Error).message}.` };
  }
  let pages: PageResult[];
  try {
    pages = await readPages(bytes, reader);
  } catch (e) {
    if (e instanceof PdfReadError) return { kind: "unreadable", pdfPath, reason: e.kind, message: e.message };
    throw new ExtractError(`Extraction failed: ${(e as Error).message}. Nothing was written.`);
  }
  if (!pages.some((p) => p.kind === "text")) {
    if (pages.length > 0 && pages.every((p) => p.kind === "failed")) {
      return { kind: "unreadable", pdfPath, reason: "unreadable", message: "PDF.js could not read the text of any page." };
    }
    return { kind: "no-text", pdfPath, pages: pages.length };
  }

  const prov: Provenance = { pdfPath, sourceHash: sha256(bytes), converter: reader.converter, version: reader.version };
  const write = await writeOutput(outPath, renderFulltext(prov, pages), prov, deps);
  if (typeof write !== "string") return write;
  const linked = await linkNote(notePath, outPath, deps);
  if (typeof linked !== "boolean") return linked;
  return {
    kind: "extracted",
    notePath,
    outPath,
    write,
    linked,
    pages: pages.length,
    blankPages: numbered(pages, "blank"),
    failedPages: numbered(pages, "failed"),
  };
}

async function writeOutput(outPath: string, next: string, prov: Provenance, deps: ExtractDeps): Promise<"created" | "replaced" | "unchanged" | ExtractOutcome> {
  const { vault } = deps;
  if (!(vault.listPaths().includes(outPath) || (await vault.existsOnDisk(outPath)))) {
    try {
      for (const folder of folderChain(outPath.split("/").slice(0, -1).join("/"))) {
        if (!(await vault.existsOnDisk(folder))) await vault.createFolder(folder);
      }
      await vault.createText(outPath, next);
    } catch (e) {
      throw new ExtractError(`Could not write “${outPath}”: ${(e as Error).message}. The note was not changed.`);
    }
    return "created";
  }

  const existing = await vault.readText(outPath);
  if (existing === next) return "unchanged";
  const read = readNote(existing, deps.parse);
  if (!read.ok || read.doc.data.generated_by !== GENERATOR) {
    return conflict(`“${outPath}” exists and was not generated by this plugin. Move or rename it, then extract again.`, [outPath]);
  }

  const reasons = changeReasons(read.doc.data, existing.slice(read.doc.bodyStart), prov);
  if (!(await deps.confirmReplace({ path: outPath, reasons }))) return { kind: "cancelled" };
  try {
    await vault.replaceText(outPath, existing, next);
  } catch (e) {
    if (e instanceof NoteChangedError) return conflict(`“${outPath}” changed while waiting for confirmation. Nothing was written; extract again.`, [outPath]);
    throw new ExtractError(`Could not replace “${outPath}”: ${(e as Error).message}. The note was not changed.`);
  }
  return "replaced";
}

/** A frontmatter value as text: scalars as written, anything else as JSON. */
function shown(value: unknown, missing: string): string {
  if (value === undefined || value === null) return missing;
  return typeof value === "string" ? value : JSON.stringify(value);
}

function changeReasons(data: Record<string, unknown>, body: string, prov: Provenance): string[] {
  const reasons: string[] = [];
  if (data.content_sha256 !== textHash(body)) reasons.push("Its text was edited after it was generated.");
  if (data.source_pdf !== prov.pdfPath) reasons.push(`It was generated from “${shown(data.source_pdf, "an unknown PDF")}”.`);
  else if (data.source_sha256 !== prov.sourceHash) reasons.push("The PDF has changed since the last extraction.");
  if (data.converter !== prov.converter || String(data.converter_version) !== prov.version) {
    reasons.push(`It was generated by ${shown(data.converter, "?")} ${shown(data.converter_version, "?")}; this is ${prov.converter} ${prov.version}.`);
  }
  if (reasons.length === 0) reasons.push("Its properties differ from a fresh extraction.");
  return reasons;
}

/** Sets the note's fulltext link after the output exists. Returns whether the note changed. */
async function linkNote(notePath: string, outPath: string, deps: ExtractDeps): Promise<boolean | Conflict> {
  const text = await deps.vault.readText(notePath);
  const read = readNote(text, deps.parse);
  if (!read.ok) return conflict(`“${notePath}” changed during extraction and cannot be updated safely: ${read.problem} “${outPath}” is in place.`, [notePath]);
  const link = fulltextLink(read.doc.data.fulltext, notePath, outPath, deps);
  if (link.kind === "conflict") return link;
  if (link.kind === "linked") return false;

  const patched = patchNote(read.doc, diffFields(read.doc.data, [["fulltext", wikilink(outPath)]]), deps.parse);
  if (!patched.ok) return conflict(`“${notePath}” cannot be updated safely: ${patched.problem} “${outPath}” is in place.`, [notePath]);
  try {
    await deps.vault.replaceText(notePath, text, patched.text);
  } catch (e) {
    const why = e instanceof NoteChangedError ? "the note changed during extraction" : (e as Error).message;
    throw new ExtractError(`“${outPath}” was written, but linking it from “${notePath}” failed: ${why}. Extract again to link it.`);
  }
  return true;
}
