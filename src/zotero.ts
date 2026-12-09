// Read-only client for Zotero's local API (loopback only).
import { request } from "node:http";
import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const ZOTERO_API_ROOT = "/api/";
const HOST = "127.0.0.1";
export const ZOTERO_PORT = 23119;

export type ZoteroErrorKind =
  | "disabled"
  | "offline"
  | "timeout"
  | "http"
  | "malformed"
  | "not-found"
  | "file-missing"
  | "file-unreadable"
  | "not-pdf";

export class ZoteroError extends Error {
  readonly kind: ZoteroErrorKind;
  constructor(kind: ZoteroErrorKind, message: string) {
    super(message);
    this.name = "ZoteroError";
    this.kind = kind;
  }
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Fetches a path relative to the API root, e.g. `users/0/items/top?limit=1`. */
export type Transport = (path: string) => Promise<HttpResponse>;

export function loopbackTransport(options: { port?: number; timeoutMs?: number } = {}): Transport {
  const port = options.port ?? ZOTERO_PORT;
  const timeoutMs = options.timeoutMs ?? 10_000;
  return (path) =>
    new Promise((resolve, reject) => {
      const req = request(
        { host: HOST, port, path: ZOTERO_API_ROOT + path, method: "GET", headers: { Accept: "application/json" } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
            }
            resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") });
          });
          res.on("error", (e) => reject(connectionError(e, port)));
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy(new ZoteroError("timeout", `Zotero did not answer within ${timeoutMs / 1000} s. Check that Zotero is responsive, then try again.`));
      });
      req.on("error", (e) => reject(e instanceof ZoteroError ? e : connectionError(e, port)));
      req.end();
    });
}

function connectionError(e: Error, port: number): ZoteroError {
  const code = (e as NodeJS.ErrnoException).code ?? "";
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH") {
    return new ZoteroError("offline", `Zotero is not reachable at ${HOST}:${port} (${code}). Start Zotero Desktop, then try again.`);
  }
  return new ZoteroError("offline", `Could not talk to Zotero at ${HOST}:${port}: ${e.message}. Start Zotero Desktop, then try again.`);
}

const DISABLED_HELP =
  "Zotero's local API is disabled. In Zotero, open Settings → Advanced, enable “Allow other applications on this computer to communicate with Zotero”, then try again.";

export interface ZoteroCreator {
  creatorType: string;
  firstName?: string;
  lastName?: string;
  name?: string;
}

export interface ZoteroItemData {
  key: string;
  itemType: string;
  title?: string;
  creators?: ZoteroCreator[];
  citationKey?: string;
  [field: string]: unknown;
}

export interface ZoteroItem {
  key: string;
  library: { type: string; id: number };
  meta: { creatorSummary?: string; parsedDate?: string; numChildren?: number };
  data: ZoteroItemData;
}

export interface PdfAttachment {
  key: string;
  title: string;
  filename: string;
  linkMode: "imported_file" | "imported_url" | "linked_file";
}

export interface SearchResult {
  items: ZoteroItem[];
  total: number;
  truncated: boolean;
}

const NON_BIBLIOGRAPHIC = new Set(["attachment", "note", "annotation"]);
const PDF_LINK_MODES = new Set(["imported_file", "imported_url", "linked_file"]);

export class ZoteroClient {
  private readonly transport: Transport;
  private readonly pageSize: number;
  private readonly maxPages: number;

  constructor(transport: Transport = loopbackTransport(), options: { pageSize?: number; maxPages?: number } = {}) {
    this.transport = transport;
    this.pageSize = options.pageSize ?? 100;
    this.maxPages = options.maxPages ?? 20;
  }

  async ping(): Promise<void> {
    await this.get("");
  }

  /**
   * Searches My Library parent items. Zotero's `titleCreatorYear` mode covers
   * title, creator names, and the citation key, so every page is fetched and
   * exact citekey matches are ranked first.
   */
  async search(query: string): Promise<SearchResult> {
    const q = query.trim();
    if (!q) return { items: [], total: 0, truncated: false };
    const items: ZoteroItem[] = [];
    let total = 0;
    let start = 0;
    let truncated = false;
    for (let page = 0; ; page++) {
      if (page >= this.maxPages) {
        truncated = true;
        break;
      }
      const res = await this.get(`users/0/items/top?q=${encodeURIComponent(q)}&limit=${this.pageSize}&start=${start}`);
      const batch = parseItems(res.body);
      total = parseTotal(res.headers, total);
      items.push(...batch);
      start += batch.length;
      if (batch.length === 0 || start >= total) break;
    }
    const bib = items.filter((i) => !NON_BIBLIOGRAPHIC.has(i.data.itemType));
    const exact = bib.filter((i) => i.data.citationKey === q);
    const rest = bib.filter((i) => i.data.citationKey !== q);
    return { items: [...exact, ...rest], total, truncated };
  }

  /** Exact, case-sensitive citation key lookup. */
  async findByCitekey(citekey: string): Promise<ZoteroItem[]> {
    const { items } = await this.search(citekey);
    return items.filter((i) => i.data.citationKey === citekey);
  }

  async getItem(itemKey: string): Promise<ZoteroItem> {
    const res = await this.get(`users/0/items/${encodeURIComponent(itemKey)}`);
    return checkItem(parseJson(res.body), "item");
  }

  async getPdfAttachments(parentKey: string): Promise<PdfAttachment[]> {
    const res = await this.get(`users/0/items/${encodeURIComponent(parentKey)}/children`);
    return parseItems(res.body)
      .filter(
        (c) =>
          c.data.itemType === "attachment" &&
          c.data.contentType === "application/pdf" &&
          PDF_LINK_MODES.has(String(c.data.linkMode)),
      )
      .map((c) => ({
        key: c.key,
        title: typeof c.data.title === "string" ? c.data.title : "",
        filename: typeof c.data.filename === "string" ? c.data.filename : "",
        linkMode: c.data.linkMode as PdfAttachment["linkMode"],
      }));
  }

  /** Returns the local path Zotero resolves for an attachment, as Zotero spells it. */
  async resolveAttachmentPath(attachmentKey: string): Promise<string> {
    const res = await this.get(`users/0/items/${encodeURIComponent(attachmentKey)}/file/view/url`);
    const url = res.body.trim();
    if (!url.startsWith("file:")) {
      throw new ZoteroError("malformed", "Zotero returned an attachment location that is not a local file URL.");
    }
    try {
      return fileURLToPath(url);
    } catch (e) {
      throw new ZoteroError("malformed", `Zotero returned an unusable file URL: ${(e as Error).message}`);
    }
  }

  private async get(path: string): Promise<HttpResponse> {
    const res = await this.transport(path);
    if (res.status === 200) return res;
    if (res.status === 403 && /not enabled/i.test(res.body)) throw new ZoteroError("disabled", DISABLED_HELP);
    if (res.status === 404) {
      throw new ZoteroError("not-found", "Zotero could not find that item or file. It may have been deleted or its file is missing; check it in Zotero.");
    }
    throw new ZoteroError("http", `Zotero answered HTTP ${res.status}${res.body ? `: ${res.body.slice(0, 200)}` : ""}.`);
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new ZoteroError("malformed", "Zotero returned a response that is not valid JSON. Restart Zotero and try again.");
  }
}

function parseItems(body: string): ZoteroItem[] {
  const json = parseJson(body);
  if (!Array.isArray(json)) throw new ZoteroError("malformed", "Zotero returned an unexpected response (expected a list of items).");
  return json.map((x) => checkItem(x, "list entry"));
}

function checkItem(x: unknown, what: string): ZoteroItem {
  const o = x as Partial<ZoteroItem> | null;
  const ok =
    !!o &&
    typeof o.key === "string" &&
    !!o.library &&
    typeof o.library.type === "string" &&
    typeof o.library.id === "number" &&
    !!o.data &&
    typeof o.data.itemType === "string";
  if (!ok) throw new ZoteroError("malformed", `Zotero returned an unexpected ${what} shape.`);
  return { ...(o as ZoteroItem), meta: o.meta ?? {} };
}

function parseTotal(headers: Record<string, string>, fallback: number): number {
  const raw = headers["total-results"];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new ZoteroError("malformed", "Zotero returned an invalid Total-Results header.");
  return n;
}

export function hasPdfSignature(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 1024)).includes("%PDF-", 0, "latin1");
}

/** Confirms a regular, readable file with a PDF signature. */
export async function checkReadablePdf(path: string): Promise<void> {
  let handle;
  try {
    handle = await open(path, "r");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new ZoteroError("file-missing", "The attachment file does not exist where Zotero expects it. Relink or restore it in Zotero.");
    }
    throw new ZoteroError("file-unreadable", `The attachment file cannot be opened (${code ?? "error"}). Check its permissions.`);
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new ZoteroError("file-unreadable", "The attachment path is not a regular file.");
    // Readers accept the signature anywhere in the first 1024 bytes.
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buf, 0, 1024, 0);
    if (!hasPdfSignature(buf.subarray(0, bytesRead))) {
      throw new ZoteroError("not-pdf", "The attachment file is not a PDF (no %PDF- signature).");
    }
  } catch (e) {
    if (e instanceof ZoteroError) throw e;
    throw new ZoteroError("file-unreadable", `The attachment file cannot be read: ${(e as Error).message}`);
  } finally {
    await handle.close();
  }
}
