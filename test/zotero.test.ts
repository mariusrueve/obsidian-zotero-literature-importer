import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { pathToFileURL } from "node:url";
import { ZoteroClient, ZoteroError, checkReadablePdf, loopbackTransport, type HttpResponse, type Transport } from "../src/zotero.ts";

const ok = (body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status: 200,
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const entry = (key: string, citationKey: string, itemType = "journalArticle") => ({
  key,
  library: { type: "user", id: 1 },
  meta: {},
  data: { key, itemType, citationKey, title: `T ${key}` },
});

/** Fake top-items endpoint that pages a fixed result list. */
function pagedTransport(all: object[], seen: string[] = []): Transport {
  return async (path) => {
    seen.push(path);
    const u = new URL(path, "http://x/");
    const start = Number(u.searchParams.get("start") ?? 0);
    const limit = Number(u.searchParams.get("limit") ?? 25);
    return ok(all.slice(start, start + limit), { "total-results": String(all.length) });
  };
}

async function rejectsKind(p: Promise<unknown>, kind: string) {
  await assert.rejects(p, (e: unknown) => e instanceof ZoteroError && e.kind === kind);
}

void test("search pages past the first page and ranks exact citekey first", async () => {
  const all = Array.from({ length: 7 }, (_, i) => entry(`K${i}`, i === 6 ? "smith2020" : `smith2020${i}`));
  const seen: string[] = [];
  const client = new ZoteroClient(pagedTransport(all, seen), { pageSize: 3 });
  const res = await client.search("smith2020");
  assert.equal(seen.length, 3);
  assert.match(seen[0], /^users\/0\/items\/top\?q=smith2020&limit=3&start=0$/);
  assert.equal(res.items.length, 7);
  assert.equal(res.items[0].key, "K6");
  assert.equal(res.truncated, false);
});

void test("findByCitekey is exact and case-sensitive", async () => {
  const all = [entry("A", "Smith2020"), entry("B", "smith2020a"), entry("C", "smith2020")];
  const client = new ZoteroClient(pagedTransport(all), { pageSize: 2 });
  assert.deepEqual((await client.findByCitekey("smith2020")).map((i) => i.key), ["C"]);
});

void test("search excludes standalone attachments and notes", async () => {
  const all = [entry("A", "a"), entry("N", "", "note"), entry("P", "", "attachment")];
  const client = new ZoteroClient(pagedTransport(all));
  assert.deepEqual((await client.search("x")).items.map((i) => i.key), ["A"]);
});

void test("search stops at maxPages and reports truncation", async () => {
  const all = Array.from({ length: 10 }, (_, i) => entry(`K${i}`, `k${i}`));
  const res = await new ZoteroClient(pagedTransport(all), { pageSize: 2, maxPages: 2 }).search("k");
  assert.equal(res.items.length, 4);
  assert.equal(res.truncated, true);
});

void test("distinct errors: disabled, not found, http, malformed", async () => {
  const mk = (r: HttpResponse) => new ZoteroClient(async () => r);
  await rejectsKind(mk({ status: 403, headers: {}, body: "Local API is not enabled" }).ping(), "disabled");
  await rejectsKind(mk({ status: 404, headers: {}, body: "" }).getItem("X"), "not-found");
  await rejectsKind(mk({ status: 500, headers: {}, body: "boom" }).ping(), "http");
  await rejectsKind(mk(ok("<html>")).search("x"), "malformed");
  await rejectsKind(mk(ok({ not: "a list" })).search("x"), "malformed");
  await rejectsKind(mk(ok([{ key: 1 }])).search("x"), "malformed");
  await rejectsKind(mk(ok([], { "total-results": "abc" })).search("x"), "malformed");
});

void test("offline: connection refused on loopback", async () => {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  await new Promise<void>((r) => srv.close(() => r()));
  await rejectsKind(new ZoteroClient(loopbackTransport({ port })).ping(), "offline");
});

void test("children keep only PDF attachments with local link modes", async () => {
  const kids = [
    { ...entry("P1", ""), data: { key: "P1", itemType: "attachment", contentType: "application/pdf", linkMode: "imported_url", title: "Full Text PDF", filename: "a.pdf" } },
    { ...entry("P2", ""), data: { key: "P2", itemType: "attachment", contentType: "application/pdf", linkMode: "linked_file", title: "Linked" } },
    { ...entry("H", ""), data: { key: "H", itemType: "attachment", contentType: "text/html", linkMode: "imported_url" } },
    { ...entry("U", ""), data: { key: "U", itemType: "attachment", contentType: "application/pdf", linkMode: "linked_url" } },
    { ...entry("N", ""), data: { key: "N", itemType: "note" } },
  ];
  const pdfs = await new ZoteroClient(async () => ok(kids)).getPdfAttachments("PARENT");
  assert.deepEqual(pdfs.map((p) => [p.key, p.linkMode]), [["P1", "imported_url"], ["P2", "linked_file"]]);
});

const urlClient = (url: string) => new ZoteroClient(async () => ({ status: 200, headers: { "content-type": "text/plain" }, body: url + "\n" }));

void test("file URL decodes spaces and non-ASCII; non-file URLs are rejected", async () => {
  const path = join(tmpdir(), "Linked Te\u0308st Paper.pdf"); // NFD, as Zotero on macOS returns it
  assert.equal(await urlClient(pathToFileURL(path).href).resolveAttachmentPath("A"), path);
  await rejectsKind(new ZoteroClient(async () => ok("https://example.org/x.pdf")).resolveAttachmentPath("A"), "malformed");
});

void test("Windows file URLs: drive letters and UNC shares", { skip: process.platform !== "win32" }, async () => {
  assert.equal(await urlClient("file:///C:/Users/x/T%C3%ABst%20Paper.pdf").resolveAttachmentPath("A"), "C:\\Users\\x\\T\u00ebst Paper.pdf");
  assert.equal(await urlClient("file://server/share/Papers/a.pdf").resolveAttachmentPath("A"), "\\\\server\\share\\Papers\\a.pdf");
});

void test("POSIX file URLs: a host other than localhost is malformed", { skip: process.platform === "win32" }, async () => {
  await rejectsKind(urlClient("file://server/share/a.pdf").resolveAttachmentPath("A"), "malformed");
});

void test("checkReadablePdf distinguishes missing, directory, non-PDF, and PDF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zli-"));
  try {
    await writeFile(join(dir, "ok.pdf"), "%PDF-1.4\n");
    await writeFile(join(dir, "junk-prefix.pdf"), "garbage\n%PDF-1.4\n");
    await writeFile(join(dir, "fake.pdf"), "<html>");
    await mkdir(join(dir, "folder.pdf"));
    await checkReadablePdf(join(dir, "ok.pdf"));
    await checkReadablePdf(join(dir, "junk-prefix.pdf"));
    await rejectsKind(checkReadablePdf(join(dir, "missing.pdf")), "file-missing");
    await rejectsKind(checkReadablePdf(join(dir, "fake.pdf")), "not-pdf");
    await rejectsKind(checkReadablePdf(join(dir, "folder.pdf")), "file-unreadable");
  } finally {
    await rm(dir, { recursive: true });
  }
});
