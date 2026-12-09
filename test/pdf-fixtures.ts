// Synthetic PDFs built in code: Helvetica text pages, drawing-only "scanned" pages, empty pages,
// and optional RC4 40-bit encryption (Standard security handler, revision 2).
import { createHash } from "node:crypto";

/** Lines of text, "image" for a page with graphics but no text, or null for an empty page. */
export type FixturePage = string[] | "image" | null;

const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const md5 = (...parts: Buffer[]) => createHash("md5").update(Buffer.concat(parts)).digest();
const padded = (pw: string) => Buffer.concat([Buffer.from(pw, "latin1"), PAD]).subarray(0, 32);
const pdfString = (s: string) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;

function content(page: FixturePage): string {
  if (page === null) return "";
  if (page === "image") return "q 0.5 g 72 72 400 600 re f Q\n";
  return `BT /F1 12 Tf 14 TL 72 720 Td ${page.map((l) => `${pdfString(l)} Tj T*`).join(" ")} ET\n`;
}

export function buildPdf(pages: FixturePage[], opts: { userPassword?: string } = {}): ArrayBuffer {
  const n = pages.length;
  const pageObj = (i: number) => 4 + 2 * i;
  const objects: (string | { dict: string; stream: Buffer })[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((p, i) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`);
    objects.push({ dict: "", stream: Buffer.from(content(p), "latin1") });
  });

  const id = createHash("md5").update(JSON.stringify(pages)).digest();
  let key: Buffer | null = null;
  let encrypt = "";
  if (opts.userPassword !== undefined) {
    const o = rc4(md5(padded(opts.userPassword + "-owner")).subarray(0, 5), padded(opts.userPassword));
    const p = Buffer.alloc(4);
    p.writeInt32LE(-4);
    key = md5(padded(opts.userPassword), o, p, id).subarray(0, 5);
    const u = rc4(key, PAD);
    objects.push(`<< /Filter /Standard /V 1 /R 2 /O <${o.toString("hex")}> /U <${u.toString("hex")}> /P -4 >>`);
    encrypt = ` /Encrypt ${objects.length} 0 R`;
  }

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = chunks[0].length;
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    const num = i + 1;
    let bytes: Buffer;
    if (typeof obj === "string") {
      bytes = Buffer.from(`${num} 0 obj\n${obj}\nendobj\n`, "latin1");
    } else {
      const data = key ? rc4(md5(key, Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0])).subarray(0, 10), obj.stream) : obj.stream;
      bytes = Buffer.concat([
        Buffer.from(`${num} 0 obj\n<< /Length ${data.length} >>\nstream\n`, "latin1"),
        data,
        Buffer.from("\nendstream\nendobj\n", "latin1"),
      ]);
    }
    offsets.push(offset);
    chunks.push(bytes);
    offset += bytes.length;
  });

  const xref = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n", ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} /ID [<${id.toString("hex")}> <${id.toString("hex")}>] >>\nstartxref\n${offset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, "latin1"));
  const all = Buffer.concat(chunks);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}
