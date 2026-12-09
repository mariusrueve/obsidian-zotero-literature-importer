// Settings rules, and import / Add PDF / extraction under non-default folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { extractPdfText } from "../src/extract.ts";
import { addPdf, importPaper, type PdfCandidate } from "../src/importer.ts";
import { pdfjsReader } from "../src/pdf-reader.ts";
import {
  DEFAULT_SETTINGS,
  folderChain,
  folderProblem,
  inFolder,
  normalizeFolder,
  portProblem,
  settingsFrom,
  type Layout,
} from "../src/settings.ts";
import { FakeSource, FakeVault, item, pdfBytes, prompts } from "./fakes.ts";
import { buildPdf } from "./pdf-fixtures.ts";

const A: PdfCandidate = { attachmentKey: "ATTA", label: "a.pdf", sourcePath: "/src/a.pdf" };
const source = () => new FakeSource({ "/src/a.pdf": pdfBytes("A") });
const importDeps = (vault: FakeVault, layout: Layout) => ({ vault, source: source(), parse, layout, prompts: prompts().prompts });
const extractDeps = (vault: FakeVault, layout: Layout) => ({ vault, reader: pdfjsReader(), parse, layout, confirmReplace: async () => false });
const PDF_TEXT = buildPdf([["Alpha page one"], ["Beta page two"]]);

void test("normalizeFolder trims, converts backslashes, and drops edge and empty segments", () => {
  assert.equal(normalizeFolder("  Literature\\Papers//2026/ "), "Literature/Papers/2026");
  assert.equal(normalizeFolder("/"), "");
  assert.equal(normalizeFolder(""), "");
});

void test("folderProblem accepts vault folders and the root, rejects escapes and unsafe names", () => {
  for (const ok of ["", "/", "paper", "Literature/Papers", "Zettel Kasten/Quellen", "Lïteratur"]) assert.equal(folderProblem(ok), null, ok);
  for (const bad of ["/abs", "\\abs", "C:\\Users", "c:/x", "a/../b", "./a", ".obsidian", "a/.hidden", "a./b", "a:b", "a#b", "a[b]", "a|b", "a\u0001b"]) {
    assert.ok(folderProblem(bad), bad);
  }
});

void test("portProblem accepts 1–65535 only", () => {
  for (const ok of ["1", "23119", " 65535 "]) assert.equal(portProblem(ok), null, ok);
  for (const bad of ["", "0", "65536", "-1", "80.5", "abc", "1e3"]) assert.ok(portProblem(bad), bad);
});

void test("settingsFrom falls back per entry for missing or invalid saved data", () => {
  assert.deepEqual(settingsFrom(null), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFrom("junk"), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFrom({ notes: " Lit/ ", pdfs: "../x", fulltext: 7, port: 70000 }), { ...DEFAULT_SETTINGS, notes: "Lit" });
  assert.deepEqual(settingsFrom({ notes: "", pdfs: "", fulltext: "", port: 23120 }), { notes: "", pdfs: "", fulltext: "", port: 23120 });
});

void test("folderChain lists each ancestor once, outermost first; inFolder handles the root", () => {
  assert.deepEqual(folderChain("a/b/c", "a/d", ""), ["a", "a/b", "a/b/c", "a/d"]);
  assert.deepEqual(folderChain(""), []);
  assert.equal(inFolder("", "x.md"), "x.md");
  assert.equal(inFolder("a/b", "x.md"), "a/b/x.md");
});

void test("import into nested custom folders creates each folder and links the PDF there", async () => {
  const vault = new FakeVault();
  const layout = { notes: "Lit/Papers", pdfs: "Files/PDF", fulltext: "Files/Text" };
  const out = await importPaper(item(), [A], importDeps(vault, layout));
  assert.deepEqual(out, { kind: "created", notePath: "Lit/Papers/doeSynthetic2021.md", pdfPath: "Files/PDF/doeSynthetic2021.pdf", reusedPdf: false });
  assert.deepEqual(vault.log.filter((l) => l.startsWith("mkdir")), ["mkdir Lit", "mkdir Lit/Papers", "mkdir Files", "mkdir Files/PDF"]);
  assert.match(vault.files.get(out.notePath) as string, /pdf: "\[\[Files\/PDF\/doeSynthetic2021\.pdf\]\]"/);
});

void test("notes, PDFs, and full text all at the vault root", async () => {
  const root = { notes: "", pdfs: "", fulltext: "" };
  const vault = new FakeVault();
  const deps = { ...importDeps(vault, root), source: new FakeSource({ "/src/a.pdf": PDF_TEXT }) };
  const out = await importPaper(item(), [A], deps);
  assert.deepEqual(out, { kind: "created", notePath: "doeSynthetic2021.md", pdfPath: "doeSynthetic2021.pdf", reusedPdf: false });

  const ex = await extractPdfText("doeSynthetic2021.md", extractDeps(vault, root));
  assert.ok(ex.kind === "extracted" && ex.outPath === "doeSynthetic2021.fulltext.md" && ex.linked);
  assert.deepEqual(vault.log.filter((l) => l.startsWith("mkdir")), []);
});

void test("a case-only variant of a configured folder is a conflict", async () => {
  const vault = new FakeVault({ "lit/other.md": "x" });
  const out = await importPaper(item(), [A], importDeps(vault, { ...DEFAULT_SETTINGS, notes: "Lit" }));
  assert.equal(out.kind, "conflict");
  assert.equal(vault.files.size, 1);
});

void test("after the PDF folder changes, Add PDF treats the note's PDF in the old folder as present", async () => {
  const old = "paper/attachments/pdf/doeSynthetic2021.pdf";
  const note = `---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\npdf: "[[${old}]]"\n---\nbody`;
  const vault = new FakeVault({ "paper/doeSynthetic2021.md": note, [old]: pdfBytes("A") });
  const snap = vault.snapshot();
  const out = await addPdf("paper/doeSynthetic2021.md", item(), [A], importDeps(vault, { ...DEFAULT_SETTINGS, pdfs: "New/PDF" }));
  assert.deepEqual(out, { kind: "present", notePath: "paper/doeSynthetic2021.md", pdfPath: old });
  assert.equal(vault.snapshot(), snap);
});

void test("extraction writes to the configured folder, and a linked derivative keeps its place", async () => {
  const pdf = "Files/PDF/doeSynthetic2021.pdf";
  const note = `---\ncitekey: "doeSynthetic2021"\npdf: "[[${pdf}]]"\n---\nbody\n`;
  const vault = new FakeVault({ "Lit/doeSynthetic2021.md": note, [pdf]: PDF_TEXT });
  const first = await extractPdfText("Lit/doeSynthetic2021.md", extractDeps(vault, { notes: "Lit", pdfs: "Files/PDF", fulltext: "Files/Text" }));
  assert.ok(first.kind === "extracted" && first.write === "created" && first.outPath === "Files/Text/doeSynthetic2021.fulltext.md");
  assert.ok(vault.folders.has("Files/Text"));

  // The full-text folder setting changes; re-extraction finds the linked file instead of writing a second one.
  const again = await extractPdfText("Lit/doeSynthetic2021.md", extractDeps(vault, { notes: "Lit", pdfs: "Files/PDF", fulltext: "Elsewhere" }));
  assert.ok(again.kind === "extracted" && again.write === "unchanged" && again.outPath === first.outPath && !again.linked);
  assert.ok(!vault.folders.has("Elsewhere"));
});
