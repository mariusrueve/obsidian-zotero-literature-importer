// Plugin settings: vault folders and the Zotero port. Pure, so the rules run in tests without Obsidian.
import { ZOTERO_PORT } from "./zotero.ts";

export interface Layout {
  /** Folder for literature notes; "" is the vault root. */
  notes: string;
  /** Folder for PDF copies. */
  pdfs: string;
  /** Folder for generated full-text files. */
  fulltext: string;
}

// Characters Obsidian rejects in file names or that break wikilinks.
export const UNSAFE_CHARS = /[\\/:*?"<>|#^[\]]/;

export const DEFAULT_LAYOUT: Layout = {
  notes: "paper",
  pdfs: "paper/attachments/pdf",
  fulltext: "paper/attachments/md",
};

/** Trims, turns backslashes into slashes, and drops empty segments and edge slashes. */
export function normalizeFolder(value: string): string {
  return value
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .join("/");
}

/** Why a typed folder cannot hold plugin files, or null when it can. Checks the raw value. */
export function folderProblem(value: string): string | null {
  const raw = value.trim();
  if (raw === "/") return null; // The folder picker spells the vault root "/".
  if (/^[\\/]/.test(raw) || /^[A-Za-z]:/.test(raw)) return "Use a folder inside the vault, not an absolute path.";
  for (const segment of normalizeFolder(raw).split("/")) {
    if (segment === "") continue;
    if (segment === "." || segment === "..") return "Folder names cannot be “.” or “..”.";
    if (segment.startsWith(".")) return `“${segment}” starts with a dot; Obsidian does not index hidden folders.`;
    if (segment.endsWith(".")) return `“${segment}” ends with a dot, which Windows does not allow.`;
    const bad = segment.match(UNSAFE_CHARS);
    if (bad) return `“${segment}” contains “${bad[0]}”, which is unsafe in vault paths or links.`;
    if (/(?![\u0080-\u009f])\p{Cc}/u.test(segment)) return "Folder names cannot contain control characters.";
  }
  return null;
}

export const DEFAULT_PORT = ZOTERO_PORT;

export interface Settings extends Layout {
  /** Port of Zotero's local API (Zotero's httpServer.port preference). */
  port: number;
}

export const DEFAULT_SETTINGS: Settings = { ...DEFAULT_LAYOUT, port: DEFAULT_PORT };

/** Why a typed port cannot be used, or null when it can. */
export function portProblem(value: string): string | null {
  const v = value.trim();
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535) return "Enter a port number from 1 to 65535.";
  return null;
}

/** Settings read from saved data: unknown or invalid entries fall back to the defaults. */
export function settingsFrom(data: unknown): Settings {
  const saved = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const folder = (key: keyof Layout): string => {
    const v = saved[key];
    return typeof v === "string" && folderProblem(v) === null ? normalizeFolder(v) : DEFAULT_LAYOUT[key];
  };
  const port = saved.port;
  return {
    notes: folder("notes"),
    pdfs: folder("pdfs"),
    fulltext: folder("fulltext"),
    port: typeof port === "number" && portProblem(String(port)) === null ? port : DEFAULT_PORT,
  };
}

/** A file path in a folder; the root folder "" adds no prefix. */
export function inFolder(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** The folder and each of its ancestors, outermost first: "a/b" → ["a", "a/b"]. */
export function folderChain(...folders: string[]): string[] {
  const out: string[] = [];
  for (const folder of folders) {
    const parts = folder.split("/").filter((s) => s !== "");
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join("/");
      if (!out.includes(p)) out.push(p);
    }
  }
  return out;
}
