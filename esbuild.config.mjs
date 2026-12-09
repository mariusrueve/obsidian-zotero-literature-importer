import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const require = createRequire(import.meta.url);

// Embeds the PDF.js worker as a string; src/pdfjs.ts starts it from a blob URL.
const pdfjsWorkerSource = {
  name: "pdfjs-worker-source",
  setup(b) {
    // A package-relative path keeps absolute paths out of main.js.
    const spec = "pdfjs-dist/build/pdf.worker.min.mjs";
    b.onResolve({ filter: /^pdfjs-worker-source$/ }, () => ({ path: spec, namespace: "pdfjs-worker-source" }));
    b.onLoad({ filter: /.*/, namespace: "pdfjs-worker-source" }, async () => ({
      contents: await readFile(require.resolve(spec), "utf8"),
      loader: "text",
    }));
  },
};

// pdf.mjs publishes itself as globalThis.pdfjsLib, which is where Obsidian keeps its own PDF.js
// for the PDF viewer. Keep the bundled copy private; fail the build if the pattern moves.
const GLOBALS = ["globalThis.pdfjsLib = {", "globalThis._pdfjsTestingUtils = {"];
const pdfjsPrivate = {
  name: "pdfjs-private",
  setup(b) {
    b.onLoad({ filter: /pdfjs-dist[\\/]build[\\/]pdf\.mjs$/ }, async (args) => {
      let contents = await readFile(args.path, "utf8");
      for (const g of GLOBALS) {
        if (contents.split(g).length !== 2) throw new Error(`pdfjs-private: expected one “${g}” in ${args.path}`);
        contents = contents.replace(g, "void {");
      }
      return { contents, loader: "js" };
    });
  },
};

const options = {
  entryPoints: ["src/main.ts"],
  outfile: "main.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2022",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", "@napi-rs/canvas"],
  plugins: [pdfjsWorkerSource, pdfjsPrivate],
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

if (watch) {
  const builder = await context(options);
  await builder.watch();
} else {
  await build(options);
}
