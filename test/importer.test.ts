import { test } from "node:test";
import assert from "node:assert/strict";
import { ImportError, Serializer, foldCollision, importPaper, type PdfCandidate } from "../src/importer.ts";
import { parse } from "yaml";
import { DEFAULT_LAYOUT } from "../src/settings.ts";
import { FakeSource, FakeVault, item, pdfBytes, prompts } from "./fakes.ts";

const NOTE = "paper/doeSynthetic2021.md";
const PDF = "paper/attachments/pdf/doeSynthetic2021.pdf";
const A: PdfCandidate = { attachmentKey: "ATTA", label: "Linked Tëst Paper.pdf", sourcePath: "/src/a.pdf" };
const B: PdfCandidate = { attachmentKey: "ATTB", label: "Other.pdf", sourcePath: "/src/b.pdf" };
const source = () => new FakeSource({ "/src/a.pdf": pdfBytes("A"), "/src/b.pdf": pdfBytes("B") });
const bytesOf = (v: unknown) => Buffer.from(v as ArrayBuffer).toString();

void test("single readable PDF: copies byte-for-byte, links it, writes identity", async () => {
  const vault = new FakeVault({ "Welcome.md": "hi" });
  const { prompts: p, calls } = prompts();
  const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
  assert.deepEqual(out, { kind: "created", notePath: NOTE, pdfPath: PDF, reusedPdf: false });
  assert.deepEqual(calls, []);
  assert.equal(bytesOf(vault.files.get(PDF)), bytesOf(pdfBytes("A")));
  const note = vault.files.get(NOTE) as string;
  assert.match(note, /pdf: "\[\[paper\/attachments\/pdf\/doeSynthetic2021\.pdf\]\]"/);
  assert.match(note, /zotero_attachment_key: "ATTA"/);
  assert.match(note, /zotero_library: "user"/);
  assert.deepEqual(vault.log.filter((l) => l.startsWith("write")), [`write ${PDF}`, `write ${NOTE}`]);
});

void test("multiple PDFs prompt and copy only the chosen one", async () => {
  const vault = new FakeVault();
  const { prompts: p, calls } = prompts({ choose: (c) => c[1] });
  const out = await importPaper(item(), [A, B], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
  assert.equal(out.kind, "created");
  assert.deepEqual(calls, ["choose:ATTA,ATTB"]);
  assert.equal(bytesOf(vault.files.get(PDF)), bytesOf(pdfBytes("B")));
  assert.equal([...vault.files.keys()].filter((k) => k.endsWith(".pdf")).length, 1);
});

void test("cancelling the PDF choice leaves the vault untouched", async () => {
  const vault = new FakeVault({ "Welcome.md": "hi" });
  const before = vault.snapshot();
  const out = await importPaper(item(), [A, B], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.deepEqual(out, { kind: "cancelled" });
  assert.equal(vault.snapshot(), before);
});

void test("no readable PDF: decline leaves vault untouched; accept writes note without link", async () => {
  const broken: PdfCandidate = { attachmentKey: "ATTX", label: "gone.pdf", problem: "missing" };
  const vault = new FakeVault();
  const before = vault.snapshot();
  assert.deepEqual(await importPaper(item(), [broken], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts }), { kind: "cancelled" });
  assert.equal(vault.snapshot(), before);

  const { prompts: p, calls } = prompts({ metadataOnly: true });
  const out = await importPaper(item(), [broken], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
  assert.deepEqual(out, { kind: "created", notePath: NOTE, pdfPath: null, reusedPdf: false });
  assert.deepEqual(calls, ["metadata-only"]);
  assert.doesNotMatch(vault.files.get(NOTE) as string, /pdf:/);
  assert.ok(!vault.folders.has("paper/attachments"));
});

void test("missing or unsafe citekey is a conflict with no writes", async () => {
  for (const citationKey of [undefined, "doe:2021"]) {
    const vault = new FakeVault();
    const out = await importPaper(item({ citationKey }), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
    assert.equal(out.kind, "conflict");
    assert.equal(vault.log.length, 0);
  }
});

void test("case and Unicode-normalization collisions are conflicts", async () => {
  for (const existing of ["paper/DoeSynthetic2021.md", "Paper/other.md", "paper/attachments/PDF/x.pdf"]) {
    const vault = new FakeVault({ [existing]: "x" });
    const before = vault.snapshot();
    const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
    assert.equal(out.kind, "conflict", existing);
    assert.equal(vault.snapshot(), before);
  }
  const nfc = "paper/müller2020.md";
  const nfd = nfc.normalize("NFD");
  assert.deepEqual(foldCollision(nfc, [nfd]), { target: nfc, existing: nfd });
  assert.equal(foldCollision(nfc, [nfc]), null);
});

void test("unrelated file at the PDF target is a conflict and survives", async () => {
  const vault = new FakeVault({ [PDF]: pdfBytes("unrelated") });
  const before = vault.snapshot();
  const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(out.kind, "conflict");
  assert.equal(vault.snapshot(), before);
});

void test("existing note: duplicate claims, other identity, or unparseable YAML stop with no writes", async () => {
  const mine = '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\n---\nbody';
  const dup = new FakeVault({ "a.md": mine, "b.md": mine });
  const out = await importPaper(item(), [A], { vault: dup, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(out.kind, "conflict");
  assert.deepEqual(out.kind === "conflict" && out.paths, ["a.md", "b.md"]);

  for (const text of ['---\nzotero_library: "user"\nzotero_item_key: "OTHERKEY"\n---\n', '---\nzotero_item_key: "ITEMAAAA"\n---\n', "---\ntitle: [unclosed\n---\n"]) {
    const vault = new FakeVault({ [NOTE]: text });
    const before = vault.snapshot();
    const { prompts: p, calls } = prompts({ update: () => true });
    const res = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
    assert.equal(res.kind, "conflict", text);
    assert.deepEqual(calls, []);
    assert.equal(vault.snapshot(), before);
  }
});

void test("a partial identity at the target names what is missing and how to recover", async () => {
  const cases: [string, RegExp][] = [
    ['zotero_item_key: "ITEMAAAA"', /incomplete Zotero identity \(zotero_item_key: ITEMAAAA, no zotero_library\)\. If it is this paper, add zotero_library: "user", or remove zotero_item_key/],
    ['zotero_item_key: "OTHERKEY"', /incomplete Zotero identity \(zotero_item_key: OTHERKEY, no zotero_library\)\. Add zotero_library if the note belongs to another item, or remove zotero_item_key/],
    ['zotero_library: "user"', /incomplete Zotero identity \(zotero_library: user, no zotero_item_key\)\. Add zotero_item_key if .*, or remove zotero_library/],
    ['zotero_library: "user"\nzotero_item_key: "OTHERKEY"', /belongs to a different Zotero item \(user OTHERKEY\)/],
  ];
  for (const [identity, expected] of cases) {
    const vault = new FakeVault({ [NOTE]: `---\ntype: paper\n${identity}\n---\nbody` });
    const before = vault.snapshot();
    const { prompts: p, calls } = prompts({ update: () => true });
    const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
    assert.equal(out.kind, "conflict", identity);
    assert.match(out.kind === "conflict" ? out.message : "", expected);
    assert.doesNotMatch(out.kind === "conflict" ? out.message : "", /\?/, "no placeholder for a missing property");
    assert.deepEqual(calls, []);
    assert.equal(vault.snapshot(), before);
  }
});

void test("note write failure after copy rolls back only this attempt's files", async () => {
  const vault = new FakeVault({ "Welcome.md": "hi" });
  const before = vault.snapshot();
  vault.failCreateText = new Error("disk full");
  await assert.rejects(importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts }), (e) => {
    return e instanceof ImportError && /disk full/.test(e.message) && /removed/.test(e.message);
  });
  assert.equal(vault.snapshot(), before);

  vault.failCreateText = null;
  const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(out.kind, "created");
});

void test("retry after a failed rollback reuses the identical PDF and completes the pair", async () => {
  const vault = new FakeVault();
  vault.failCreateText = new Error("crash");
  vault.failRemove = true;
  await assert.rejects(importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts }), /Could not remove/);
  assert.ok(vault.files.has(PDF));
  assert.ok(!vault.files.has(NOTE));

  vault.failCreateText = null;
  vault.failRemove = false;
  const out = await importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.deepEqual(out, { kind: "created", notePath: NOTE, pdfPath: PDF, reusedPdf: true });

  // A different chosen PDF must not adopt the leftover.
  const v2 = new FakeVault({ [PDF]: pdfBytes("A") });
  const res = await importPaper(item(), [B], { vault: v2, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(res.kind, "conflict");
});

void test("overlapping attempts serialize into one note/PDF pair", async () => {
  const vault = new FakeVault();
  const serial = new Serializer();
  const run = () => serial.run(() => importPaper(item(), [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts }));
  const [a, b] = await Promise.all([run(), run()]);
  assert.equal(a.kind, "created");
  assert.deepEqual(b, { kind: "existing", notePath: NOTE });
  assert.deepEqual([...vault.files.keys()].sort(), [PDF, NOTE]);
});

void test("the vault is re-checked after the prompt", async () => {
  const vault = new FakeVault();
  const { prompts: p } = prompts({
    choose: (c) => {
      vault.files.set(NOTE, "appeared meanwhile");
      return c[0];
    },
  });
  const out = await importPaper(item(), [A, B], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
  assert.equal(out.kind, "conflict");
  assert.equal(vault.files.get(NOTE), "appeared meanwhile");
  assert.ok(!vault.files.has(PDF));
});

void test("My Library imports without a signed-in account id; group items are refused", async () => {
  const vault = new FakeVault();
  const signedOut = { ...item(), library: { type: "user", id: 0 } };
  const out = await importPaper(signedOut, [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(out.kind, "created");
  assert.match(vault.files.get(NOTE) as string, /zotero_library: "user"/);

  const signedIn = { ...item(), library: { type: "user", id: 4242 } };
  assert.deepEqual(await importPaper(signedIn, [A], { vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts }), { kind: "existing", notePath: NOTE });

  const group = new FakeVault();
  const res = await importPaper({ ...item(), library: { type: "group", id: 5 } }, [A], { vault: group, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: prompts().prompts });
  assert.equal(res.kind, "conflict");
  assert.equal(group.log.length, 0);
});
