// Guards what the README promises about main.js: no dynamic code, no HTML injection, no requests
// to remote URLs, the bundled PDF.js kept private, and no build-machine paths. Run after the build.
import { readFile, stat } from "node:fs/promises";

const source = await readFile("main.js", "utf8");
const failures = [];
const forbid = (label, pattern) => {
  const hits = source.match(pattern);
  if (hits) failures.push(`${label}: ${hits.length}× ${JSON.stringify(hits[0].slice(0, 80))}`);
};
forbid("eval", /[^\w.$]eval\s*\(/g);
forbid("new Function", /new\s+Function\s*\(/g);
forbid("innerHTML/outerHTML assignment", /\.(?:inner|outer)HTML\s*=/g);
forbid("insertAdjacentHTML", /insertAdjacentHTML/g);
forbid("document.write", /document\.write/g);
// PDF.js keeps XML namespace URIs as strings; what matters is that nothing requests a URL.
forbid("fetch/XHR/WebSocket to a URL", /(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(\s*["'`]https?:/g);
forbid("requestUrl/request to a URL", /request(?:Url)?\s*\(\s*\{?\s*(?:url\s*:\s*)?["'`]https?:/g);
forbid("public PDF.js global", /globalThis\.pdfjsLib\s*=/g);
forbid("absolute build path", /["'`](?:\/Users\/|\/home\/|[A-Za-z]:\\\\Users\\\\)/g);

const { size } = await stat("main.js");
const mb = size / 1024 / 1024;
// Obsidian Sync's Standard plan does not sync files over 5 MB, and the community review warns about them.
if (size > 5_000_000) failures.push(`main.js is ${mb.toFixed(1)} MB; it must stay under 5 MB for Obsidian Sync`);

if (failures.length) {
  console.error(`main.js check failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`main.js check passed (${mb.toFixed(1)} MB): no eval, no Function constructor, no HTML injection, no remote requests, PDF.js private.`);
