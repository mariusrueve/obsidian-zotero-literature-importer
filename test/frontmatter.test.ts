import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { diffFields, patchNote, readNote, type FieldChange, type NoteDoc } from "../src/frontmatter.ts";

const doc = (text: string): NoteDoc => {
  const r = readNote(text, parse);
  assert.ok(r.ok, r.ok ? "" : r.problem);
  return r.doc;
};
const patch = (text: string, changes: FieldChange[]): string => {
  const r = patchNote(doc(text), changes, parse);
  assert.ok(r.ok, r.ok ? "" : r.problem);
  return r.text;
};
const problem = (text: string): string => {
  const r = readNote(text, parse);
  assert.ok(!r.ok, `expected a refusal for ${JSON.stringify(text)}`);
  return r.problem;
};

const RICH = [
  "---",
  "type: paper",
  "# my reading notes setup",
  "citekey: doeSynthetic2021",
  "title: Old   title",
  "authors:",
  "- Doe, Jane",
  "status: reading # inline comment",
  "relation:",
  '  - "[[WP1]]"',
  "  - '[[WP2]]'",
  "tags: [ml, survey]",
  "publication: My hand-entered venue",
  "custom:",
  "  nested: {a: 1}",
  "",
  "abstract: |",
  "  first",
  "",
  "  second",
  "",
  "rating: 4",
  "---",
  "# Heading",
  "",
  "Prose with trailing spaces   ",
  "---",
  "not frontmatter",
  "",
].join("\n");

void test("diff: only defined, differing fields; absent source values preserve the note", () => {
  const d = doc(RICH);
  const changes = diffFields(d.data, [
    ["citekey", "doeSynthetic2021"],
    ["title", "New title"],
    ["authors", ["Doe, Jane", "Example Consortium"]],
    ["year", 2021],
    ["publication", undefined],
    ["rating", 4],
  ]);
  assert.deepEqual(changes, [
    { key: "title", before: "Old   title", after: "New title" },
    { key: "authors", before: ["Doe, Jane"], after: ["Doe, Jane", "Example Consortium"] },
    { key: "year", after: 2021 },
  ]);
  assert.deepEqual(diffFields({ year: "2021" }, [["year", 2021]]), []);
  assert.deepEqual(diffFields({ authors: "Doe" }, [["authors", ["Doe"]]]).length, 1);
});

void test("patch replaces entries in place, appends new keys, and keeps every other byte", () => {
  const out = patch(RICH, [
    { key: "title", before: "Old   title", after: "New title" },
    { key: "authors", before: ["Doe, Jane"], after: ["Doe, Jane", "Example Consortium"] },
    { key: "abstract", before: "first\n\nsecond\n", after: 'Line one.\nLine "two".' },
    { key: "year", after: 2021 },
  ]);
  const expected = RICH.replace("title: Old   title\n", 'title: "New title"\n')
    .replace("authors:\n- Doe, Jane\n", 'authors:\n  - "Doe, Jane"\n  - "Example Consortium"\n')
    .replace("abstract: |\n  first\n\n  second\n", 'abstract: "Line one.\\nLine \\"two\\"."\n')
    .replace("rating: 4\n---", "rating: 4\nyear: 2021\n---");
  assert.equal(out, expected);
  const after = doc(out).data;
  assert.deepEqual(after.relation, ["[[WP1]]", "[[WP2]]"]);
  assert.deepEqual(after.tags, ["ml", "survey"]);
  assert.equal(after.publication, "My hand-entered venue");
  assert.equal(after.abstract, 'Line one.\nLine "two".');
});

void test("no frontmatter: a block is prepended and the body is untouched", () => {
  const body = "# Notes\r\n\r\nSome prose.\r\n";
  const out = patch(body, [
    { key: "zotero_library", after: "user" },
    { key: "zotero_item_key", after: "ITEMAAAA" },
  ]);
  assert.equal(out, `---\r\nzotero_library: "user"\r\nzotero_item_key: "ITEMAAAA"\r\n---\r\n${body}`);
  assert.equal(patch("", [{ key: "a", after: "b" }]), '---\na: "b"\n---\n');
});

void test("empty and CRLF frontmatter are patched with the note's line endings", () => {
  assert.equal(patch("---\n---\nbody", [{ key: "doi", after: "10.1/x" }]), '---\ndoi: "10.1/x"\n---\nbody');
  const crlf = "---\r\ntitle: Old\r\nkeep: 1\r\n---\r\nbody\n";
  assert.equal(patch(crlf, [{ key: "title", before: "Old", after: "New" }]), '---\r\ntitle: "New"\r\nkeep: 1\r\n---\r\nbody\n');
  assert.equal(patch("---\nkeep: 1\n---", [{ key: "t", after: 1 }]), "---\nkeep: 1\nt: 1\n---");
});

void test("no changes return the original text", () => {
  const r = patchNote(doc(RICH), [], parse);
  assert.deepEqual(r, { ok: true, text: RICH });
});

void test("malformed or ambiguous frontmatter is refused", () => {
  assert.match(problem("---\ntitle: x\n"), /not closed/);
  assert.match(problem("---"), /not closed/);
  assert.match(problem("﻿---\na: 1\n---\n"), /byte-order mark/);
  assert.match(problem('---\ntitle: "unterminated\n---\n'), /not valid YAML/);
  assert.match(problem("---\na: 1\na: 2\n---\n"), /not valid YAML|repeats/);
  assert.match(problem("---\n- a\n- b\n---\n"), /not a list of properties/);
  assert.match(problem("---\n  a: 1\n  b: 2\n---\n"), /outside any property/);
  assert.match(problem("---\n{a: 1}\n---\n"), /not a list of properties|not a simple property/);
  assert.match(problem("---\nbase: &b {x: 1}\n<<: *b\n---\n"), /cannot edit safely|not a simple property/);
  assert.match(problem("---\n? complex\n: v\n---\n"), /not a simple property/);
});

void test("quoted keys are recognised and kept", () => {
  const text = "---\n\"my key\": 1\n'it''s': 2\ntitle: a\n---\n";
  assert.deepEqual(Object.keys(doc(text).data), ["my key", "it's", "title"]);
  assert.equal(patch(text, [{ key: "title", before: "a", after: "b" }]), "---\n\"my key\": 1\n'it''s': 2\ntitle: \"b\"\n---\n");
});

void test("a patch that would not round-trip is refused", () => {
  // An alias elsewhere depends on the anchor in the entry being replaced.
  const r = patchNote(doc("---\ntitle: &t Old\ncopy: *t\n---\n"), [{ key: "title", before: "Old", after: "New" }], parse);
  assert.equal(r.ok, false);
});
