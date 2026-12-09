// Resolved by esbuild.config.mjs to the text of pdfjs-dist's minified legacy worker.
declare module "pdfjs-worker-source" {
  const source: string;
  export default source;
}
