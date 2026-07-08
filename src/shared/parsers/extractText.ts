// ── extractText ─────────────────────────────────────────────────────────────
// Programmatic text extraction from PDF and DOCX files. ZERO network calls.
// Used by both the resume parser and the candidate-info parser.
//
// PDF path  — uses pdfjs-dist (Mozilla's PDF.js) with the worker DISABLED.
//             Running on the main thread is slightly slower (~1-3s per resume)
//             but keeps the build simple — no separate worker file to register.
// DOCX path — uses native browser APIs only (DataView for ZIP local headers,
//             DecompressionStream for deflate-raw). No third-party dependency.
// DOC  path — legacy binary format; we reject with a clear error.

import * as pdfjsLib from "pdfjs-dist";

// Disable the worker — we run PDF.js on the main thread. This avoids the
// complexity of bundling pdf.worker.mjs as a separate file and registering it
// via chrome.runtime.getURL(). One-time parse cost ≈ 1-3 seconds is acceptable.
(pdfjsLib as { GlobalWorkerOptions: { workerSrc: string } }).GlobalWorkerOptions.workerSrc = "";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ── Public entry: takes base64 + mime type, returns plain text ─────────────
export async function extractTextFromFile(base64: string, mimeType: string, fileName = ""): Promise<string> {
  if (mimeType === "application/pdf" || /\.pdf$/i.test(fileName)) {
    return pdfBase64ToText(base64);
  }
  if (mimeType === DOCX_MIME || /\.docx$/i.test(fileName)) {
    return docxBase64ToText(base64);
  }
  if (mimeType === "application/msword" || /\.doc$/i.test(fileName)) {
    throw new Error("Legacy .doc files aren't supported. Please save as .docx or .pdf.");
  }
  if (mimeType.startsWith("text/")) {
    return atob(base64);
  }
  throw new Error(`Unsupported file type: ${mimeType || fileName || "(unknown)"}. Use PDF or DOCX.`);
}

// ── PDF → text ──────────────────────────────────────────────────────────────
// We use Y-coordinate clustering so multi-column resumes don't interleave their
// columns into garbled text. Items with the same Y are joined with spaces;
// different Y groups are separated by newlines (sorted top→bottom).
async function pdfBase64ToText(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true }).promise;
  const pageTexts: string[] = [];

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();

    // Group items by approximate Y position so we can preserve line breaks.
    interface TextItem { str: string; transform: number[] }
    const lineMap = new Map<number, { x: number; str: string }[]>();
    for (const raw of content.items) {
      const item = raw as TextItem;
      if (!item.str) continue;
      // Round Y to nearest integer so items on the "same" line cluster.
      const y = Math.round(item.transform[5]);
      const x = item.transform[4];
      const arr = lineMap.get(y) ?? [];
      arr.push({ x, str: item.str });
      lineMap.set(y, arr);
    }
    // Y axis in PDF is bottom-up, so sort descending for top→bottom reading.
    const sortedYs = [...lineMap.keys()].sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = lineMap.get(y) ?? [];
      // Sort by X (left→right) within a line.
      items.sort((a, b) => a.x - b.x);
      pageTexts.push(items.map((it) => it.str).join(" "));
    }
  }

  return pageTexts.join("\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// ── DOCX → text ─────────────────────────────────────────────────────────────
// A .docx is a ZIP archive where word/document.xml holds the body. We scan
// local file headers manually, find that entry, decompress with native
// DecompressionStream("deflate-raw"), then extract <w:t>...</w:t> contents
// while preserving paragraph breaks at </w:p>, tabs at <w:tab/>, and breaks
// at <w:br/>. No external dependency.
async function docxBase64ToText(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const view = new DataView(bytes.buffer);
  let pos = 0;
  while (pos < bytes.length - 30) {
    // Local file header signature: 'PK\x03\x04' = 0x04034b50 (little endian)
    if (view.getUint32(pos, true) !== 0x04034b50) { pos++; continue; }
    const compressionMethod = view.getUint16(pos + 8, true);
    const compressedSize    = view.getUint32(pos + 18, true);
    const fileNameLength    = view.getUint16(pos + 26, true);
    const extraFieldLength  = view.getUint16(pos + 28, true);
    const fileName = new TextDecoder().decode(bytes.slice(pos + 30, pos + 30 + fileNameLength));

    if (fileName === "word/document.xml") {
      const dataStart = pos + 30 + fileNameLength + extraFieldLength;
      const compressedData = bytes.slice(dataStart, dataStart + compressedSize);

      let xml: string;
      if (compressionMethod === 0) {
        xml = new TextDecoder().decode(compressedData);
      } else if (compressionMethod === 8) {
        const stream = new Blob([compressedData]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const buf = await new Response(stream).arrayBuffer();
        xml = new TextDecoder().decode(buf);
      } else {
        throw new Error(`Unsupported DOCX compression method ${compressionMethod}`);
      }

      const out: string[] = [];
      const re = /<w:tab\/>|<w:br\/?>|<\/w:p>|<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(xml)) !== null) {
        if (m[0].startsWith("<w:tab")) out.push("\t");
        else if (m[0].startsWith("<w:br")) out.push("\n");
        else if (m[0].startsWith("</w:p")) out.push("\n");
        else if (m[1] !== undefined) {
          const decoded = m[1]
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
            .replace(/&amp;/g, "&");
          out.push(decoded);
        }
      }
      return out.join("").replace(/\n{3,}/g, "\n\n").trim();
    }

    pos += 30 + fileNameLength + extraFieldLength + compressedSize;
  }
  throw new Error("DOCX: word/document.xml not found in archive");
}
