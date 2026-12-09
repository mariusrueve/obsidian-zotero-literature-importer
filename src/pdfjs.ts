// The bundled PDF.js worker, embedded in main.js and started from a blob URL: no network fetch.
import { PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSource from "pdfjs-worker-source";
import type { PdfTextReader } from "./extract.ts";
import { pdfjsReader } from "./pdf-reader.ts";

let shared: { worker: PDFWorker; port: Worker; url: string } | null = null;

// Passing our own Worker as `port` keeps PDF.js from falling back to a main-thread
// "fake worker", which would import workerSrc instead of failing visibly.
function bundledWorker(): PDFWorker {
  if (shared && !shared.worker.destroyed) return shared.worker;
  const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  const port = new Worker(url, { type: "module", name: "zotero-literature-importer-pdfjs" });
  // The bundled typings declare `port` as null-only; the runtime accepts a Worker.
  shared = { worker: new PDFWorker({ port } as unknown as ConstructorParameters<typeof PDFWorker>[0]), port, url };
  return shared.worker;
}

export function bundledReader(): PdfTextReader {
  return pdfjsReader(bundledWorker);
}

export function disposePdfWorker(): void {
  if (!shared) return;
  shared.worker.destroy();
  shared.port.terminate();
  URL.revokeObjectURL(shared.url);
  shared = null;
}
