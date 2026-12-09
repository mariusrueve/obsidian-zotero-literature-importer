// Extract PDF text with real PDF.js (Node fake worker) on synthetic PDFs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parse } from "yaml";
import { DEFAULT_LAYOUT } from "../src/settings.ts";
import { ExtractError, extractPdfText, pageMarker, runsToText, type ExtractDeps, type ReplaceRequest } from "../src/extract.ts";
import { readNote } from "../src/frontmatter.ts";
import { pdfjsReader } from "../src/pdf-reader.ts";
import { FakeVault } from "./fakes.ts";
import { buildPdf } from "./pdf-fixtures.ts";

const NOTE = "paper/doeSynthetic2021.md";
const PDF = "paper/attachments/pdf/doeSynthetic2021.pdf";
const OUT = "paper/attachments/md/doeSynthetic2021.fulltext.md";
const BODY = "\n# My notes\n\nProse that must survive.   \n";
const NOTE_TEXT = ["---", "type: paper", 'citekey: "doeSynthetic2021"', 'pdf: "[[paper/attachments/pdf/doeSynthetic2021.pdf]]"', "relation: []", "---", BODY].join(
  "\n",
);
const MULTI = buildPdf([["Alpha zebrafinch one", "line two of page one"], ["Beta okapi two"], ["Gamma quokka three", "<!-- sneaky -->"]]);
const reader = pdfjsReader();
const sha = (b: ArrayBuffer) => createHash("sha256").update(new Uint8Array(b)).digest("hex");

function setup(pdf: ArrayBuffer = MULTI, note = NOTE_TEXT, extra: Record<string, string | ArrayBuffer> = {}) {
  const vault = new FakeVault({ [NOTE]: note, [PDF]: pdf, ...extra });
  const asked: ReplaceRequest[] = [];
  let answer = false;
  const deps: ExtractDeps = {
    vault,
    reader,
    parse,
    layout: DEFAULT_LAYOUT,
    confirmReplace: async (r) => {
      asked.push(r);
      return answer;
    },
  };
  return { vault, deps, asked, answerWith: (a: boolean) => (answer = a) };
}

const text = (vault: FakeVault, p: string) => vault.files.get(p) as string;
const fm = (s: string) => {
  const r = readNote(s, parse);
  assert.ok(r.ok);
  return r.doc.data;
};

/** Text between a page marker and the next marker. */
function pageSection(doc: string, page: number): string {
  const start = doc.indexOf(pageMarker(page));
  assert.ok(start >= 0, `marker for page ${page}`);
  const next = doc.indexOf("<!-- PDF page ", start + 1);
  return doc.slice(start, next === -1 ? undefined : next);
}

void test("runsToText joins runs at line ends and neutralizes comments and control characters", () => {
  const runs = [
    { str: "a\u0001b", hasEOL: false },
    { str: " c   ", hasEOL: true },
    { str: "", hasEOL: true },
    { str: "", hasEOL: true },
    { str: "", hasEOL: true },
    { str: "<!-- PDF page 9 -->", hasEOL: false },
  ];
  assert.equal(runsToText(runs), "ab c\n\n<\\!-- PDF page 9 -->");
  assert.equal(runsToText([{ str: "  ", hasEOL: true }]), "");
});

void test("extracts each page under its one-based marker with provenance, then links the note", async () => {
  const { vault, deps } = setup();
  const out = await extractPdfText(NOTE, deps);
  assert.equal(out.kind, "extracted");
  assert.ok(out.kind === "extracted" && out.write === "created" && out.linked && out.pages === 3);

  const doc = text(vault, OUT);
  assert.match(pageSection(doc, 1), /Alpha zebrafinch one\nline two of page one/);
  assert.match(pageSection(doc, 2), /Beta okapi two/);
  assert.match(pageSection(doc, 3), /Gamma quokka three/);
  assert.doesNotMatch(pageSection(doc, 1), /okapi|quokka/);
  assert.equal(doc.split("<!-- PDF page ").length - 1, 3, "the PDF's own comment text is not a marker");

  const data = fm(doc);
  assert.equal(data.generated_by, "zotero-literature-importer");
  assert.equal(data.source_pdf, PDF);
  assert.equal(data.source_sha256, sha(MULTI));
  assert.equal(data.converter, "pdf.js");
  assert.equal(data.converter_version, reader.version);
  assert.equal(data.pages, 3);
  assert.equal(data.extraction, "complete");

  const note = text(vault, NOTE);
  assert.equal(fm(note).fulltext, `[[${OUT}]]`);
  assert.ok(note.endsWith(BODY), "body kept byte-for-byte");
  assert.deepEqual(
    note.split("\n").filter((l) => !NOTE_TEXT.split("\n").includes(l)),
    [`fulltext: "[[${OUT}]]"`],
  );
});

void test("re-extracting an unchanged PDF writes nothing", async () => {
  const { vault, deps } = setup();
  await extractPdfText(NOTE, deps);
  const before = vault.snapshot();
  vault.log = [];
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted" && out.write === "unchanged" && !out.linked);
  assert.equal(vault.snapshot(), before);
  assert.deepEqual(vault.log, []);
});

void test("an edited derivative is replaced only after confirmation", async () => {
  const { vault, deps, asked, answerWith } = setup();
  await extractPdfText(NOTE, deps);
  const edited = text(vault, OUT).replace("Beta okapi two", "Beta okapi two (my edit)");
  vault.files.set(OUT, edited);
  const before = vault.snapshot();

  assert.deepEqual(await extractPdfText(NOTE, deps), { kind: "cancelled" });
  assert.equal(vault.snapshot(), before);
  assert.deepEqual(asked[0], { path: OUT, reasons: ["Its text was edited after it was generated."] });

  answerWith(true);
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted" && out.write === "replaced");
  assert.doesNotMatch(text(vault, OUT), /my edit/);
});

void test("a changed PDF names the reason before replacing", async () => {
  const { vault, deps, asked, answerWith } = setup();
  await extractPdfText(NOTE, deps);
  vault.files.set(PDF, buildPdf([["Alpha zebrafinch one"], ["Delta changed"]]));
  answerWith(true);
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted" && out.write === "replaced" && !out.linked);
  assert.deepEqual(asked[0].reasons, ["The PDF has changed since the last extraction."]);
  assert.match(text(vault, OUT), /Delta changed/);
});

void test("a human file at the target is a conflict and survives", async () => {
  const human = "# My own fulltext notes\n";
  const { vault, deps, asked } = setup(MULTI, NOTE_TEXT, { [OUT]: human });
  const before = vault.snapshot();
  const out = await extractPdfText(NOTE, deps);
  assert.equal(out.kind, "conflict");
  assert.deepEqual(asked, []);
  assert.equal(vault.snapshot(), before);
});

void test("blank pages are reported and marked, not represented as complete", async () => {
  const { vault, deps } = setup(buildPdf([["Page one words"], null, "image", ["Page four words"]]));
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted");
  assert.deepEqual(out.blankPages, [2, 3]);
  const doc = text(vault, OUT);
  const data = fm(doc);
  assert.equal(data.extraction, "partial");
  assert.deepEqual(data.pages_without_text, [2, 3]);
  assert.match(pageSection(doc, 2), /No embedded text on this page/);
  assert.match(pageSection(doc, 4), /Page four words/);
});

void test("an image-only PDF writes nothing and says so", async () => {
  const { vault, deps } = setup(buildPdf(["image", "image"]));
  const before = vault.snapshot();
  assert.deepEqual(await extractPdfText(NOTE, deps), { kind: "no-text", pdfPath: PDF, pages: 2 });
  assert.equal(vault.snapshot(), before);
});

void test("encrypted and invalid PDFs write nothing", async () => {
  for (const [pdf, reason] of [
    [buildPdf([["Secret words"]], { userPassword: "secret" }), "encrypted"],
    [new TextEncoder().encode("%PDF-1.7\nnot really a pdf\n%%EOF\n").buffer, "unreadable"],
  ] as const) {
    const { vault, deps } = setup(pdf);
    const before = vault.snapshot();
    const out = await extractPdfText(NOTE, deps);
    assert.equal(out.kind, "unreadable");
    assert.equal(out.kind === "unreadable" && out.reason, reason);
    assert.equal(vault.snapshot(), before);
  }
});

void test("a fulltext property pointing elsewhere stops before writing", async () => {
  const note = NOTE_TEXT.replace("relation: []", 'relation: []\nfulltext: "[[my-own-text.md]]"');
  const { vault, deps } = setup(MULTI, note, { "my-own-text.md": "mine\n" });
  const before = vault.snapshot();
  const out = await extractPdfText(NOTE, deps);
  assert.equal(out.kind, "conflict");
  assert.equal(vault.snapshot(), before);
});

void test("an existing dangling link to the target is kept, not duplicated", async () => {
  const note = NOTE_TEXT.replace("relation: []", `relation: []\nfulltext: "[[${OUT}]]"`);
  const { vault, deps } = setup(MULTI, note);
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted" && out.write === "created" && !out.linked);
  assert.equal(text(vault, NOTE), note);
});

void test("a note without a vault PDF is told to run Add PDF", async () => {
  const { deps } = setup(MULTI, NOTE_TEXT.replace(/^pdf: .*\n/m, ""));
  const out = await extractPdfText(NOTE, deps);
  assert.equal(out.kind, "no-pdf");
  const dangling = setup(MULTI, NOTE_TEXT.replace("doeSynthetic2021.pdf", "missing.pdf"));
  assert.equal((await extractPdfText(NOTE, dangling.deps)).kind, "no-pdf");
});

void test("a failed note write after output leaves a derivative that a retry reuses and links", async () => {
  const { vault, deps } = setup();
  vault.failReplace = new Error("disk full");
  await assert.rejects(extractPdfText(NOTE, deps), (e: Error) => e instanceof ExtractError && /Extract again to link it/.test(e.message));
  assert.ok(vault.files.has(OUT));
  assert.equal(text(vault, NOTE), NOTE_TEXT);

  vault.failReplace = null;
  const out = await extractPdfText(NOTE, deps);
  assert.ok(out.kind === "extracted" && out.write === "unchanged" && out.linked);
  assert.equal(fm(text(vault, NOTE)).fulltext, `[[${OUT}]]`);
});

void test("output is named after the resolved PDF basename, not the note", async () => {
  const moved = "elsewhere/Renamed note.md";
  const vault = new FakeVault({ [moved]: NOTE_TEXT, [PDF]: MULTI });
  const out = await extractPdfText(moved, { vault, reader, parse, layout: DEFAULT_LAYOUT, confirmReplace: async () => false });
  assert.ok(out.kind === "extracted" && out.outPath === OUT);
});
