// PDF.js adapter for the extraction port. The plugin passes its bundled worker; Node tests pass none.
import { getDocument, version, type PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PdfReadError, type PdfDocument, type PdfTextReader, type TextRun } from "./extract.ts";

export function pdfjsReader(worker?: () => PDFWorker): PdfTextReader {
  return {
    converter: "pdf.js",
    version,
    async open(data: ArrayBuffer): Promise<PdfDocument> {
      const task = getDocument({
        // PDF.js transfers the buffer to its worker; keep the caller's copy intact.
        data: new Uint8Array(data.slice(0)),
        ...(worker ? { worker: worker() } : {}),
        useWorkerFetch: false,
        useWasm: false,
        disableFontFace: true,
        stopAtErrors: false,
        verbosity: 0,
      });
      let doc;
      try {
        doc = await task.promise;
      } catch (e) {
        await task.destroy().catch(() => undefined);
        const name = (e as Error)?.name;
        if (name === "PasswordException") throw new PdfReadError("encrypted", "The PDF is password-protected.");
        const why = name === "InvalidPDFException" ? "it is not a valid PDF" : String((e as Error)?.message ?? e);
        throw new PdfReadError("unreadable", `PDF.js could not open it: ${why}.`);
      }
      return {
        numPages: doc.numPages,
        async pageText(n: number): Promise<TextRun[]> {
          const content = await (await doc.getPage(n)).getTextContent();
          return content.items.flatMap((i) => ("str" in i ? [{ str: i.str, hasEOL: i.hasEOL }] : []));
        },
        close: () => task.destroy(),
      };
    },
  };
}
