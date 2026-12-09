// Pure frontmatter reading and patching. Untouched bytes, including the body, are spliced through
// unchanged; every patch is re-parsed and verified before it is offered for writing.
import { isDeepStrictEqual } from "node:util";

/** A YAML parser; Obsidian's parseYaml in the plugin. Throws on invalid YAML. */
export type YamlParse = (source: string) => unknown;

export type FieldValue = string | number | string[];

export interface FieldChange {
  key: string;
  /** Present when the key exists in the note. */
  before?: unknown;
  after: FieldValue;
}

interface Entry {
  key: string;
  /** Line indices into NoteDoc.lines, end exclusive. */
  start: number;
  end: number;
}

export interface NoteDoc {
  text: string;
  eol: "\n" | "\r\n";
  hasFrontmatter: boolean;
  /** Offsets of the YAML content: after the opening fence line, before the closing fence line. */
  yamlStart: number;
  yamlEnd: number;
  /** Offset where the body begins (0 without frontmatter). */
  bodyStart: number;
  /** YAML content lines, each with its own terminator. */
  lines: string[];
  entries: Entry[];
  data: Record<string, unknown>;
}

export type ReadResult = { ok: true; doc: NoteDoc } | { ok: false; problem: string };

const FENCE = /^---[ \t]*$/;

export function readNote(text: string, parse: YamlParse): ReadResult {
  if (text.startsWith("﻿")) return fail("The note starts with a byte-order mark, so its frontmatter is ambiguous.");
  const firstEnd = text.indexOf("\n");
  const firstLine = stripCr(firstEnd === -1 ? text : text.slice(0, firstEnd));

  if (!FENCE.test(firstLine)) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    return { ok: true, doc: { text, eol, hasFrontmatter: false, yamlStart: 0, yamlEnd: 0, bodyStart: 0, lines: [], entries: [], data: {} } };
  }
  if (firstEnd === -1) return fail("The frontmatter is not closed with a “---” line.");

  const eol = text[firstEnd - 1] === "\r" ? "\r\n" : "\n";
  const yamlStart = firstEnd + 1;
  let pos = yamlStart;
  let yamlEnd = -1;
  let bodyStart = -1;
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const line = stripCr(nl === -1 ? text.slice(pos) : text.slice(pos, nl));
    if (FENCE.test(line)) {
      yamlEnd = pos;
      bodyStart = nl === -1 ? text.length : nl + 1;
      break;
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (yamlEnd === -1) return fail("The frontmatter is not closed with a “---” line.");

  const yaml = text.slice(yamlStart, yamlEnd);
  const lines = yaml.match(/[^\n]*\n|[^\n]+$/g) ?? [];

  let parsed: unknown;
  try {
    parsed = parse(yaml);
  } catch (e) {
    return fail(`The frontmatter is not valid YAML (${firstLineOf(e)}).`);
  }
  if (parsed === null || parsed === undefined) parsed = {};
  if (typeof parsed !== "object" || Array.isArray(parsed)) return fail("The frontmatter is not a list of properties.");
  const data = parsed as Record<string, unknown>;

  const segmented = segment(lines);
  if (typeof segmented === "string") return fail(segmented);
  const keys = segmented.map((e) => e.key);
  const dataKeys = Object.keys(data);
  if (new Set(keys).size !== keys.length) return fail("The frontmatter repeats a property name.");
  if (keys.length !== dataKeys.length || !keys.every((k) => Object.hasOwn(data, k))) {
    return fail("The frontmatter uses YAML features this plugin cannot edit safely.");
  }

  return { ok: true, doc: { text, eol, hasFrontmatter: true, yamlStart, yamlEnd, bodyStart, lines, entries: segmented, data } };
}

/** Splits YAML lines into top-level entries, or explains why the layout is ambiguous. */
function segment(lines: string[]): Entry[] | string {
  const entries: Entry[] = [];
  let open: Entry | null = null;
  const close = () => {
    if (!open) return;
    // Trailing blank lines separate entries; they are not part of the value.
    while (open.end > open.start + 1 && /^\s*$/.test(lines[open.end - 1])) open.end--;
    entries.push(open);
    open = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = stripCr(lines[i].replace(/\n$/, ""));
    if (/^\s*$/.test(line)) {
      if (open) open.end = i + 1;
      continue;
    }
    if (line.startsWith("#")) {
      close();
      continue;
    }
    if (/^[ \t]/.test(line) || /^-(\s|$)/.test(line)) {
      if (!open) return "The frontmatter has indented or list content outside any property.";
      open.end = i + 1;
      continue;
    }
    const key = keyOf(line);
    if (key === "<<") return "The frontmatter uses a YAML merge key, which this plugin cannot edit safely.";
    if (key === null) return `The frontmatter line “${line.slice(0, 40)}” is not a simple property.`;
    close();
    open = { key, start: i, end: i + 1 };
  }
  close();
  return entries;
}

const PLAIN_KEY = /^([^\s\-?:,[\]{}#&*!|>'"%@`][^#]*?)[ \t]*:(?:[ \t]|$)/;
const DOUBLE_KEY = /^"((?:[^"\\]|\\.)*)"[ \t]*:(?:[ \t]|$)/;
const SINGLE_KEY = /^'((?:[^']|'')*)'[ \t]*:(?:[ \t]|$)/;

function keyOf(line: string): string | null {
  let m = line.match(DOUBLE_KEY);
  if (m) {
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return null;
    }
  }
  m = line.match(SINGLE_KEY);
  if (m) return m[1].replace(/''/g, "'");
  m = line.match(PLAIN_KEY);
  return m ? m[1] : null;
}

/** Changes needed to give each defined desired field its value. Undefined desired values preserve the note. */
export function diffFields(current: Record<string, unknown>, desired: [string, FieldValue | undefined][]): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [key, after] of desired) {
    if (after === undefined) continue;
    const has = Object.hasOwn(current, key);
    if (has && sameValue(current[key], after)) continue;
    changes.push(has ? { key, before: current[key], after } : { key, after });
  }
  return changes;
}

function sameValue(existing: unknown, wanted: FieldValue): boolean {
  if (Array.isArray(wanted)) {
    return Array.isArray(existing) && existing.length === wanted.length && existing.every((x, i) => x === wanted[i]);
  }
  if (typeof wanted === "number") {
    return (typeof existing === "number" || typeof existing === "string") && String(existing).trim() === String(wanted);
  }
  return existing === wanted;
}

/** YAML scalar: JSON strings are valid YAML double-quoted scalars. */
function scalar(v: string | number): string {
  return typeof v === "number" ? String(v) : JSON.stringify(v);
}

export function renderEntry(key: string, value: FieldValue): string[] {
  const name = /^[A-Za-z_][\w-]*$/.test(key) ? key : JSON.stringify(key);
  if (!Array.isArray(value)) return [`${name}: ${scalar(value)}`];
  if (value.length === 0) return [`${name}: []`];
  return [`${name}:`, ...value.map((x) => `  - ${scalar(x)}`)];
}

export type PatchResult = { ok: true; text: string } | { ok: false; problem: string };

/**
 * Applies the changes to the note: existing entries are replaced in place, new keys are appended
 * in the given order, and missing frontmatter is created. Everything else is kept byte-for-byte.
 */
export function patchNote(doc: NoteDoc, changes: FieldChange[], parse: YamlParse): PatchResult {
  if (changes.length === 0) return { ok: true, text: doc.text };
  const { eol } = doc;
  const byKey = new Map(changes.map((c) => [c.key, c]));
  if (byKey.size !== changes.length) return fail("The same property is changed twice.");

  let text: string;
  if (!doc.hasFrontmatter) {
    const block = changes.flatMap((c) => renderEntry(c.key, c.after)).map((l) => l + eol).join("");
    text = `---${eol}${block}---${eol}${doc.text}`;
  } else {
    const out: string[] = [];
    const replaced = new Set<string>();
    let i = 0;
    for (const entry of doc.entries) {
      out.push(...doc.lines.slice(i, entry.start));
      const change = byKey.get(entry.key);
      if (change) {
        out.push(...renderEntry(change.key, change.after).map((l) => l + eol));
        replaced.add(entry.key);
      } else {
        out.push(...doc.lines.slice(entry.start, entry.end));
      }
      i = entry.end;
    }
    out.push(...doc.lines.slice(i));
    const added = changes.filter((c) => !replaced.has(c.key));
    out.push(...added.flatMap((c) => renderEntry(c.key, c.after)).map((l) => l + eol));
    text = doc.text.slice(0, doc.yamlStart) + out.join("") + doc.text.slice(doc.yamlEnd);
  }

  const check = readNote(text, parse);
  if (!check.ok) return fail(`The updated frontmatter would not parse back (${check.problem}).`);
  const next = check.doc;
  if (next.text.slice(next.bodyStart) !== doc.text.slice(doc.bodyStart)) return fail("The update would change the note body.");
  const expectedKeys = new Set([...Object.keys(doc.data), ...byKey.keys()]);
  if (Object.keys(next.data).length !== expectedKeys.size) return fail("The update would add or drop other properties.");
  for (const key of expectedKeys) {
    const want = byKey.has(key) ? byKey.get(key)?.after : doc.data[key];
    if (!isDeepStrictEqual(next.data[key], want)) return fail(`The property “${key}” would not keep its intended value.`);
  }
  return { ok: true, text };
}

function stripCr(s: string): string {
  return s.endsWith("\r") ? s.slice(0, -1) : s;
}

function firstLineOf(e: unknown): string {
  return String((e as Error)?.message ?? e)
    .split("\n")[0]
    .replace(/[\s:]+$/, "");
}

function fail(problem: string): { ok: false; problem: string } {
  return { ok: false, problem };
}
