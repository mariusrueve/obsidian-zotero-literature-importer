// Pure rules: citekey safety, Zotero item → frontmatter fields, note rendering.
import { renderEntry, type FieldValue } from "./frontmatter.ts";
import type { ZoteroCreator, ZoteroItem } from "./zotero.ts";

export const PAPER_DIR = "paper";
export const PDF_DIR = "paper/attachments/pdf";

export interface PaperFields {
  citekey: string;
  title?: string;
  authors?: string[];
  year?: number;
  item_type: string;
  publication?: string;
  doi?: string;
  url?: string;
  abstract?: string;
  zotero_library: string;
  zotero_item_key: string;
}

export interface PdfLink {
  vaultPath: string;
  attachmentKey: string;
}

// Characters Obsidian rejects in file names or that break wikilinks.
export const UNSAFE_CHARS = /[\\/:*?"<>|#^[\]]/;
const MAX_CITEKEY = 200;

/** Returns why a citekey cannot name vault files, or null when it is safe. */
/** Returns why a note basename cannot name a PDF or be linked, or null when it is safe. */
export function basenameProblem(name: string): string | null {
  const bad = name.match(UNSAFE_CHARS);
  if (bad) return `The note name “${name}” contains “${bad[0]}”, which is unsafe in vault file names or links. Rename the note, then try again.`;
  if (name.startsWith(".") || name !== name.trim()) return `The note name “${name}” cannot name a PDF. Rename the note, then try again.`;
  return null;
}

export function citekeyProblem(citekey: unknown): string | null {
  if (typeof citekey !== "string" || citekey === "") {
    return "The item has no Citation Key. Let Better BibTeX generate or pin one in Zotero, then import again.";
  }
  const fix = "Change it in Zotero (Better BibTeX), then import again.";
  if (citekey !== citekey.trim()) return `The Citation Key “${citekey}” has leading or trailing whitespace. ${fix}`;
  if (/[\u0000-\u001f\u007f]/.test(citekey)) return `The Citation Key contains control characters. ${fix}`;
  const bad = citekey.match(UNSAFE_CHARS);
  if (bad) return `The Citation Key “${citekey}” contains “${bad[0]}”, which is unsafe in vault file names or links. ${fix}`;
  if (citekey.startsWith(".")) return `The Citation Key “${citekey}” starts with a dot, which would make a hidden file. ${fix}`;
  if (citekey.endsWith(".")) return `The Citation Key “${citekey}” ends with a dot. ${fix}`;
  if (citekey.length > MAX_CITEKEY) return `The Citation Key is longer than ${MAX_CITEKEY} characters. ${fix}`;
  return null;
}

/**
 * Stable library identity. My Library is "user": its numeric id is the signed-in
 * account, which is absent offline and changes on sign-in, while item keys do not.
 */
export function libraryIdentity(item: ZoteroItem): string | null {
  return item.library.type === "user" ? "user" : null;
}

export function notePath(citekey: string): string {
  return `${PAPER_DIR}/${citekey}.md`;
}

export function pdfPath(citekey: string): string {
  return `${PDF_DIR}/${citekey}.pdf`;
}

const PUBLICATION_FIELDS = [
  "publicationTitle",
  "proceedingsTitle",
  "bookTitle",
  "conferenceName",
  "websiteTitle",
  "blogTitle",
  "forumTitle",
  "encyclopediaTitle",
  "dictionaryTitle",
  "programTitle",
  "seriesTitle",
] as const;

export function paperFields(item: ZoteroItem, library: string): PaperFields {
  const d = item.data;
  const fields: PaperFields = {
    citekey: String(d.citationKey),
    item_type: d.itemType,
    zotero_library: library,
    zotero_item_key: item.key,
  };
  const title = str(d.title);
  if (title) fields.title = title;
  const authors = creatorNames(d.creators ?? []);
  if (authors.length) fields.authors = authors;
  const year = parseYear(item.meta.parsedDate, str(d.date));
  if (year !== undefined) fields.year = year;
  const publication = PUBLICATION_FIELDS.map((f) => str(d[f])).find(Boolean);
  if (publication) fields.publication = publication;
  const doi = str(d.DOI) ?? doiFromExtra(str(d.extra));
  if (doi) fields.doi = doi;
  const url = str(d.url);
  if (url) fields.url = url;
  const abstract = str(d.abstractNote);
  if (abstract) fields.abstract = abstract;
  return fields;
}

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

/** Authors in Zotero order; falls back to all creators when none is typed `author`. */
export function creatorNames(creators: ZoteroCreator[]): string[] {
  const authors = creators.filter((c) => c.creatorType === "author");
  return (authors.length ? authors : creators)
    .map((c) => {
      if (c.name !== undefined) return c.name.trim();
      const last = (c.lastName ?? "").trim();
      const first = (c.firstName ?? "").trim();
      return last && first ? `${last}, ${first}` : last || first;
    })
    .filter((n) => n !== "");
}

/** A numeric year only when the source is unambiguous. */
export function parseYear(parsedDate: string | undefined, date: string | undefined): number | undefined {
  const m = parsedDate?.match(/^(\d{4})(?:-|$)/);
  if (m) return Number(m[1]);
  if (!date) return undefined;
  const years = new Set(date.match(/(?<!\d)\d{4}(?!\d)/g) ?? []);
  return years.size === 1 ? Number([...years][0]) : undefined;
}

function doiFromExtra(extra: string | undefined): string | undefined {
  const m = extra?.match(/^\s*DOI:\s*(\S+)\s*$/im);
  return m?.[1];
}

export function wikilink(vaultPath: string): string {
  return `[[${vaultPath}]]`;
}

const BIBLIOGRAPHIC: (keyof PaperFields)[] = ["citekey", "title", "authors", "year", "item_type", "publication", "doi", "url", "abstract"];
const IDENTITY: (keyof PaperFields)[] = ["zotero_library", "zotero_item_key"];

/** Zotero-derived fields in note order; undefined where Zotero has no value. */
export function bibliographicEntries(fields: PaperFields): [string, FieldValue | undefined][] {
  return BIBLIOGRAPHIC.map((k) => [k, fields[k]]);
}

export function identityEntries(fields: PaperFields): [string, FieldValue][] {
  return IDENTITY.map((k) => [k, fields[k] as string]);
}

/** Case-insensitive DOI without resolver or "doi:" prefix. */
export function normalizeDoi(doi: string): string {
  return doi
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .toLowerCase();
}

export function renderNewNote(fields: PaperFields, pdf: PdfLink | null): string {
  const lines = ["---", "type: paper"];
  for (const [key, value] of [...bibliographicEntries(fields), ...identityEntries(fields)]) {
    if (value !== undefined) lines.push(...renderEntry(key, value));
  }
  if (pdf) {
    lines.push(...renderEntry("zotero_attachment_key", pdf.attachmentKey));
    lines.push(...renderEntry("pdf", wikilink(pdf.vaultPath)));
  }
  lines.push("relation: []", "---", "");
  return lines.join("\n");
}
