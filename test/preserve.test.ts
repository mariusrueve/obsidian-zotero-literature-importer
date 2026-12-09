// Refresh, adoption, and Add PDF on existing notes ("Preserve existing work").
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { DEFAULT_LAYOUT } from "../src/settings.ts";
import { ImportError, addPdf, importPaper, type PdfCandidate } from "../src/importer.ts";
import { FakeSource, FakeVault, item, pdfBytes, prompts } from "./fakes.ts";

const NOTE = "paper/doeSynthetic2021.md";
const PDF = "paper/attachments/pdf/doeSynthetic2021.pdf";
const A: PdfCandidate = { attachmentKey: "ATTA", label: "a.pdf", sourcePath: "/src/a.pdf" };
const B: PdfCandidate = { attachmentKey: "ATTB", label: "b.pdf", sourcePath: "/src/b.pdf" };
const source = () => new FakeSource({ "/src/a.pdf": pdfBytes("A"), "/src/b.pdf": pdfBytes("B") });
const deps = (vault: FakeVault, p = prompts().prompts) => ({ vault, source: source(), parse, layout: DEFAULT_LAYOUT, prompts: p });
const bytesOf = (v: unknown) => Buffer.from(v as ArrayBuffer).toString();

/** Lines of `after` that are not in `before`, and vice versa. */
function lineDiff(before: string, after: string) {
  const a = before.split("\n");
  const b = after.split("\n");
  return { removed: a.filter((l) => !b.includes(l)), added: b.filter((l) => !a.includes(l)) };
}

const BODY = "\n# My notes\n\nProse that must survive.   \n\n---\n\n- [ ] task\n";
const IDENTIFIED = [
  "---",
  "type: paper",
  'citekey: "oldKey2021"',
  'title: "A Synthetic Paper"',
  "authors:",
  '  - "Doe, Jane"',
  '  - "Example Consortium"',
  "year: 2021",
  'item_type: "journalArticle"',
  'publication: "Journal of Tests"',
  'doi: "10.1234/test.5678"',
  "url: https://my.own/link # kept: Zotero has no URL",
  'abstract: "Line one.\\nLine \\"two\\"."',
  'zotero_library: "user"',
  'zotero_item_key: "ITEMAAAA"',
  "relation:",
  '  - "[[WP1]]"',
  '  - "[[WP2]]"',
  "tags: [reading, ml]",
  "status: draft",
  "custom:",
  "  nested: true",
  "---",
].join("\n") + BODY;

const zoteroNow = () => item({ citationKey: "doeSynthetic2021", url: "" });

void test("refresh: unchanged identified note gets no prompt and no writes", async () => {
  const vault = new FakeVault({ "lit/moved.md": IDENTIFIED.replace('"oldKey2021"', '"doeSynthetic2021"') });
  const before = vault.snapshot();
  const { prompts: p, calls } = prompts({ update: () => true });
  assert.deepEqual(await importPaper(zoteroNow(), [A], deps(vault, p)), { kind: "existing", notePath: "lit/moved.md" });
  assert.deepEqual(calls, []);
  assert.equal(vault.snapshot(), before);
});

void test("refresh: a moved note with a changed citekey is found by identity; decline changes nothing", async () => {
  const vault = new FakeVault({ "lit/moved.md": IDENTIFIED, "paper/attachments/pdf/oldKey2021.pdf": pdfBytes("A") });
  const before = vault.snapshot();
  const { prompts: p, reviews } = prompts({ update: () => false });
  assert.deepEqual(await importPaper(zoteroNow(), [A], deps(vault, p)), { kind: "cancelled" });
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].kind, "refresh");
  assert.equal(reviews[0].notePath, "lit/moved.md");
  assert.deepEqual(reviews[0].changes, [{ key: "citekey", before: "oldKey2021", after: "doeSynthetic2021" }]);
  assert.equal(vault.snapshot(), before);
});

void test("refresh: accepting changes only the previewed fields and keeps the path", async () => {
  const vault = new FakeVault({ "lit/moved.md": IDENTIFIED });
  const changed = zoteroNow();
  changed.data.title = "A Revised Title";
  const { prompts: p, reviews } = prompts({ update: () => true });
  const out = await importPaper(changed, [A], deps(vault, p));
  assert.equal(out.kind, "updated");
  assert.deepEqual(reviews[0].changes.map((c) => c.key), ["citekey", "title"]);
  const after = vault.files.get("lit/moved.md") as string;
  assert.deepEqual(lineDiff(IDENTIFIED, after), {
    removed: ['citekey: "oldKey2021"', 'title: "A Synthetic Paper"'],
    added: ['citekey: "doeSynthetic2021"', 'title: "A Revised Title"'],
  });
  assert.ok(after.endsWith(BODY));
  assert.deepEqual([...vault.files.keys()], ["lit/moved.md"], "no file at the new citekey path");
  assert.deepEqual(vault.log, ["modify lit/moved.md"]);
});

void test("refresh: an edit between preview and confirmation requires a fresh preview", async () => {
  const vault = new FakeVault({ "lit/moved.md": IDENTIFIED });
  const edited = IDENTIFIED + "typed during preview\n";
  const { prompts: p } = prompts({
    update: () => {
      vault.files.set("lit/moved.md", edited);
      return true;
    },
  });
  const out = await importPaper(zoteroNow(), [A], deps(vault, p));
  assert.equal(out.kind, "conflict");
  assert.match(out.kind === "conflict" ? out.message : "", /changed after the preview/);
  assert.equal(vault.files.get("lit/moved.md"), edited);

  // Running again previews against the current text.
  const again = prompts({ update: () => true });
  assert.equal((await importPaper(zoteroNow(), [A], deps(vault, again.prompts))).kind, "updated");
  assert.ok((vault.files.get("lit/moved.md") as string).endsWith("typed during preview\n"));
});

void test("refresh: a failed write reports an error and leaves the note", async () => {
  const vault = new FakeVault({ "lit/moved.md": IDENTIFIED });
  vault.failReplace = new Error("disk full");
  const before = vault.snapshot();
  await assert.rejects(importPaper(zoteroNow(), [A], deps(vault, prompts({ update: () => true }).prompts)), (e) => e instanceof ImportError && /disk full/.test(e.message));
  assert.equal(vault.snapshot(), before);
});

const SPARSE = "---\ntags: [to-read]\ndoi: https://doi.org/10.1234/TEST.5678\nrelation:\n  - \"[[WP1]]\"\n---\n" + BODY;

void test("adopt: a sparse same-citekey note is previewed with identity; decline changes nothing", async () => {
  const vault = new FakeVault({ [NOTE]: SPARSE });
  const before = vault.snapshot();
  const { prompts: p, reviews, calls } = prompts({ update: () => false });
  assert.deepEqual(await importPaper(item(), [A], deps(vault, p)), { kind: "cancelled" });
  assert.deepEqual(calls, ["review:adopt"], "no PDF prompt during adoption");
  assert.equal(reviews[0].notePath, NOTE);
  assert.deepEqual(reviews[0].record, { citekey: "doeSynthetic2021", title: "A Synthetic Paper", itemKey: "ITEMAAAA" });
  const keys = reviews[0].changes.map((c) => c.key);
  assert.deepEqual(keys, ["type", "citekey", "title", "authors", "year", "item_type", "publication", "doi", "url", "abstract", "zotero_library", "zotero_item_key"]);
  assert.equal(vault.snapshot(), before);
});

void test("adopt: acceptance adds identity, keeps the body, and creates no attachments", async () => {
  const vault = new FakeVault({ [NOTE]: SPARSE });
  const out = await importPaper(item(), [A], deps(vault, prompts({ update: () => true }).prompts));
  assert.equal(out.kind, "updated");
  assert.equal(out.kind === "updated" && out.adopted, true);
  const text = vault.files.get(NOTE) as string;
  assert.ok(text.endsWith(BODY));
  assert.match(text, /^---\ntags: \[to-read\]\ndoi: "10\.1234\/test\.5678"\nrelation:\n {2}- "\[\[WP1\]\]"\ntype: "paper"\n/);
  assert.match(text, /zotero_library: "user"\nzotero_item_key: "ITEMAAAA"\n---\n/);
  assert.deepEqual([...vault.files.keys()], [NOTE]);
  assert.ok(!vault.folders.has("paper/attachments"));

  // Adopted notes are then refreshed by identity.
  assert.deepEqual(await importPaper(item(), [A], deps(vault)), { kind: "existing", notePath: NOTE });
});

void test("adopt: a note without frontmatter gains it; the body stays byte-for-byte", async () => {
  const vault = new FakeVault({ [NOTE]: BODY.trimStart() });
  const out = await importPaper(item(), [A], deps(vault, prompts({ update: () => true }).prompts));
  assert.equal(out.kind, "updated");
  const text = vault.files.get(NOTE) as string;
  assert.ok(text.startsWith('---\ntype: "paper"\ncitekey: "doeSynthetic2021"\n'));
  assert.ok(text.endsWith(`---\n${BODY.trimStart()}`));
});

void test("adopt: a conflicting DOI stops before any prompt", async () => {
  const vault = new FakeVault({ [NOTE]: "---\ndoi: 10.9999/other\n---\nbody" });
  const before = vault.snapshot();
  const { prompts: p, calls } = prompts({ update: () => true });
  const out = await importPaper(item(), [A], deps(vault, p));
  assert.equal(out.kind, "conflict");
  assert.match(out.kind === "conflict" ? out.message : "", /DOI/);
  assert.deepEqual(calls, []);
  assert.equal(vault.snapshot(), before);
});

void test("adopt: ambiguous YAML stops safely", async () => {
  for (const text of ["---\na: 1\na: 2\n---\n", "---\nbase: &b {x: 1}\n<<: *b\n---\n", "---\nno closing fence\n"]) {
    const vault = new FakeVault({ [NOTE]: text });
    const before = vault.snapshot();
    const out = await importPaper(item(), [A], deps(vault, prompts({ update: () => true }).prompts));
    assert.equal(out.kind, "conflict", text);
    assert.equal(vault.snapshot(), before);
  }
});

const METADATA_ONLY = async () => {
  const vault = new FakeVault();
  await importPaper(item(), [], deps(vault, prompts({ metadataOnly: true }).prompts));
  vault.files.set(NOTE, (vault.files.get(NOTE) as string) + "My prose.\n");
  vault.log = [];
  return vault;
};

void test("Add PDF: copies the chosen file, links it, keeps the body", async () => {
  const vault = await METADATA_ONLY();
  const before = vault.files.get(NOTE) as string;
  const { prompts: p, calls } = prompts({ choose: (c) => c[1] });
  const out = await addPdf(NOTE, item(), [A, B], deps(vault, p));
  assert.deepEqual(out, { kind: "added", notePath: NOTE, pdfPath: PDF, reusedPdf: false });
  assert.deepEqual(calls, ["choose:ATTA,ATTB"]);
  assert.equal(bytesOf(vault.files.get(PDF)), bytesOf(pdfBytes("B")));
  assert.deepEqual(lineDiff(before, vault.files.get(NOTE) as string), {
    removed: [],
    added: ['zotero_attachment_key: "ATTB"', `pdf: "[[${PDF}]]"`],
  });
  assert.ok((vault.files.get(NOTE) as string).endsWith("My prose.\n"));

  // Running it again finds the linked PDF and writes nothing.
  const snap = vault.snapshot();
  assert.deepEqual(await addPdf(NOTE, item(), [A, B], deps(vault)), { kind: "present", notePath: NOTE, pdfPath: PDF });
  assert.equal(vault.snapshot(), snap);
});

void test("Add PDF: an adopted note elsewhere names the PDF after its basename", async () => {
  const vault = new FakeVault({ "notes/Doe 2021.md": '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\n---\nbody' });
  const out = await addPdf("notes/Doe 2021.md", item(), [A], deps(vault));
  assert.equal(out.kind, "added");
  assert.ok(vault.files.has("paper/attachments/pdf/Doe 2021.pdf"));
  assert.match(vault.files.get("notes/Doe 2021.md") as string, /pdf: "\[\[paper\/attachments\/pdf\/Doe 2021\.pdf\]\]"\n---\nbody$/);
});

void test("Add PDF: refuses unidentified notes, foreign links, and unrelated targets", async () => {
  const cases: Record<string, string | ArrayBuffer>[] = [
    { [NOTE]: "---\ntitle: x\n---\n" },
    { [NOTE]: '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\npdf: "[[elsewhere.pdf]]"\n---\n', "elsewhere.pdf": pdfBytes("X") },
    { [NOTE]: '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\npdf: "[[gone.pdf]]"\n---\n' },
    { [NOTE]: '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\n---\n', [PDF]: pdfBytes("unrelated") },
    { [NOTE]: '---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\n---\n', "paper/attachments/pdf/DoeSynthetic2021.pdf": pdfBytes("A") },
  ];
  for (const init of cases) {
    const vault = new FakeVault(init);
    const before = vault.snapshot();
    const out = await addPdf(NOTE, item(), [A], deps(vault));
    assert.equal(out.kind, "conflict", Object.keys(init).join());
    assert.equal(vault.snapshot(), before);
  }
});

void test("Add PDF: a dangling link to the target is kept and the file restored", async () => {
  const text = `---\nzotero_library: "user"\nzotero_item_key: "ITEMAAAA"\npdf: "[[${PDF}]]"\n---\n`;
  const vault = new FakeVault({ [NOTE]: text });
  assert.equal((await addPdf(NOTE, item(), [A], deps(vault))).kind, "added");
  assert.equal(vault.files.get(NOTE), text.replace(`]]"\n---`, `]]"\nzotero_attachment_key: "ATTA"\n---`));
});

void test("Add PDF: no readable PDF or a cancelled choice writes nothing", async () => {
  const vault = await METADATA_ONLY();
  const before = vault.snapshot();
  const broken: PdfCandidate = { attachmentKey: "X", label: "x", problem: "missing" };
  assert.equal((await addPdf(NOTE, item(), [broken], deps(vault))).kind, "no-pdf");
  assert.deepEqual(await addPdf(NOTE, item(), [A, B], deps(vault)), { kind: "cancelled" });
  assert.equal(vault.snapshot(), before);
});

void test("Add PDF: a note edit during the choice stops before copying", async () => {
  const vault = await METADATA_ONLY();
  const { prompts: p } = prompts({
    choose: (c) => {
      vault.files.set(NOTE, (vault.files.get(NOTE) as string) + "more\n");
      return c[0];
    },
  });
  assert.equal((await addPdf(NOTE, item(), [A, B], deps(vault, p))).kind, "conflict");
  assert.ok(!vault.files.has(PDF));
});

void test("Add PDF: a note write failure rolls back the copy; retry after a failed rollback reuses it", async () => {
  const vault = await METADATA_ONLY();
  const before = vault.snapshot();
  vault.failReplace = new Error("disk full");
  await assert.rejects(addPdf(NOTE, item(), [A], deps(vault)), (e) => e instanceof ImportError && /removed/.test(e.message));
  assert.equal(vault.snapshot(), before);

  vault.failRemove = true;
  await assert.rejects(addPdf(NOTE, item(), [A], deps(vault)), /Could not remove/);
  assert.ok(vault.files.has(PDF));
  vault.failReplace = null;
  vault.failRemove = false;
  assert.deepEqual(await addPdf(NOTE, item(), [A], deps(vault)), { kind: "added", notePath: NOTE, pdfPath: PDF, reusedPdf: true });
  assert.match(vault.files.get(NOTE) as string, /pdf: /);
});
