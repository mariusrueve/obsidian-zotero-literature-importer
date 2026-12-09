import { test } from "node:test";
import assert from "node:assert/strict";
import { citekeyProblem, creatorNames, libraryIdentity, paperFields, parseYear, renderNewNote } from "../src/metadata.ts";
import { item } from "./fakes.ts";

void test("citekey safety", () => {
  for (const ok of ["doe2021", "doeSynthetic2021", "doe-2021_a.b", "müller2020"]) assert.equal(citekeyProblem(ok), null, ok);
  for (const bad of [undefined, "", " doe", "doe ", "doe:2021", "a/b", "a\\b", "x#y", "x^y", "[x]", "x|y", ".hidden", "trail.", "a\u0007b", "x".repeat(201)]) {
    assert.ok(citekeyProblem(bad), String(bad));
  }
});

void test("My Library identity ignores the account id; other libraries are refused", () => {
  assert.equal(libraryIdentity(item()), "user");
  assert.equal(libraryIdentity({ ...item(), library: { type: "user", id: 0 } }), "user");
  assert.equal(libraryIdentity({ ...item(), library: { type: "group", id: 5 } }), null);
});

void test("creators keep order and organization names; non-authors only as fallback", () => {
  assert.deepEqual(creatorNames(item().data.creators!), ["Doe, Jane", "Example Consortium"]);
  assert.deepEqual(creatorNames([{ creatorType: "editor", lastName: "Ed" }, { creatorType: "editor", firstName: "Solo" }]), ["Ed", "Solo"]);
});

void test("year only when unambiguous", () => {
  assert.equal(parseYear("2021-05-01", undefined), 2021);
  assert.equal(parseYear("2021", undefined), 2021);
  assert.equal(parseYear("", "Spring 2019"), 2019);
  assert.equal(parseYear("", "2019/2020"), undefined);
  assert.equal(parseYear(undefined, "n.d."), undefined);
});

void test("fields: allowlist, omission, DOI from Extra", () => {
  const f = paperFields(item({ DOI: undefined, extra: "tex.foo: bar\nDOI: 10.9/xyz", url: "  ", abstractNote: undefined }), "user");
  assert.equal(f.doi, "10.9/xyz");
  assert.equal(f.url, undefined);
  assert.equal(f.abstract, undefined);
  assert.equal(f.publication, "Journal of Tests");
  assert.equal(f.year, 2021);
  assert.equal(f.zotero_item_key, "ITEMAAAA");
});

void test("rendered note is quoted YAML with identity, pdf link, empty relation", () => {
  const text = renderNewNote(paperFields(item(), "user"), { vaultPath: "paper/attachments/pdf/doeSynthetic2021.pdf", attachmentKey: "ATT1" });
  assert.equal(
    text,
    [
      "---",
      "type: paper",
      'citekey: "doeSynthetic2021"',
      'title: "A Synthetic Paper"',
      "authors:",
      '  - "Doe, Jane"',
      '  - "Example Consortium"',
      "year: 2021",
      'item_type: "journalArticle"',
      'publication: "Journal of Tests"',
      'doi: "10.1234/test.5678"',
      'url: "https://example.org/paper"',
      'abstract: "Line one.\\nLine \\"two\\"."',
      'zotero_library: "user"',
      'zotero_item_key: "ITEMAAAA"',
      'zotero_attachment_key: "ATT1"',
      'pdf: "[[paper/attachments/pdf/doeSynthetic2021.pdf]]"',
      "relation: []",
      "---",
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(renderNewNote(paperFields(item(), "user"), null), /pdf:|zotero_attachment_key/);
});
