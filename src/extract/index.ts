/**
 * Syllabus file → text the model can read (T3, T10). Runs in the content script, on the page's own thread.
 *
 * pdf.js normally parses in a Worker, and a content script cannot start one from a
 * chrome-extension:// URL. Importing the worker module sets globalThis.pdfjsWorker, which
 * makes pdf.js run that code in this thread instead: no worker file, no network, no eval.
 *
 * The legacy build is deliberate. The default build of pdf.js 5.6 calls APIs that Chrome 136
 * does not have and that Node 22 (vitest) does not have; there it fails on every PDF.
 */
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { getDocument, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { strFromU8, unzipSync } from 'fflate';

export interface Extracted {
  /** Text per page, in order; '' for a page with none. Files without pages (Word, HTML, text) are one page. */
  pages: string[];
  /** JPEG data URLs of the pages, only when the text is unusable (a scan, a screenshot). */
  images: string[];
}

/** A syllabus is never this long. Stops a mis-linked textbook from freezing the page. */
const MAX_PAGES = 50;
/** Fewer letters and digits than this per page, on average, means a scan. A page of a real syllabus has over a thousand. */
const MIN_CHARS_PER_PAGE = 50;
/** Page images are heavy: about 200 kB each, and a vision model charges for every one. */
const MAX_IMAGES = 20;
/** Longest edge of a page image, in pixels. A Letter page at about twice its size, where body text is still sharp. */
const MAX_EDGE = 1568;
const JPEG_QUALITY = 0.8;

/** Throws Error('unreadable') for anything it cannot turn into text or page images. */
export async function extractFile(file: { name: string; type: string; bytes: Uint8Array }): Promise<Extracted> {
  let cause: unknown;
  try {
    const out = await read(file);
    if (out.images.length || out.pages.some((p) => p.trim())) return out;
  } catch (e) {
    // Broken, encrypted or unsupported: all the same to the student. The reason stays on the error for whoever debugs it.
    cause = e;
  }
  throw new Error('unreadable', { cause });
}

async function read({ name, type, bytes }: { name: string; type: string; bytes: Uint8Array }): Promise<Extracted> {
  // The first bytes decide where they can. The type may carry parameters ("text/html; charset=UTF-8")
  // and a Brightspace topic often has no extension, so those two are only hints.
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  const mime = type.toLowerCase();
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (magic === '%PDF' || mime.includes('pdf') || ext === 'pdf') return fromPdf(bytes);
  if (magic === 'PK\x03\x04') return { pages: [fromDocx(bytes)], images: [] };
  if (mime.startsWith('image/') || /^(png|jpe?g|webp|gif)$/.test(ext)) return { pages: [''], images: [await fromImage(bytes, mime)] };
  if (mime.includes('html') || /^html?$/.test(ext)) return { pages: [fromHtml(new TextDecoder().decode(bytes))], images: [] };
  if (/^text\/(plain|markdown)/.test(mime) || ext === 'txt' || ext === 'md') return { pages: [new TextDecoder().decode(bytes).trim()], images: [] };
  throw new Error('unsupported');
}

// ───────────────────────── PDF ─────────────────────────

async function fromPdf(bytes: Uint8Array): Promise<Extracted> {
  const task = getDocument({
    // pdf.js takes the buffer it is given and leaves the caller's array empty, so it gets a copy.
    data: new Uint8Array(bytes),
    // Errors only: keeps "Setting up fake worker" and font warnings out of the Brightspace console.
    verbosity: 0,
    // Extension content scripts may not eval; pdf.js would only use it to speed up colour functions.
    isEvalSupported: false,
    // Draw glyphs as paths rather than registering the PDF's fonts on the Brightspace document.
    disableFontFace: true,
  });
  try {
    const doc = await task.promise;
    const count = Math.min(doc.numPages, MAX_PAGES);
    const pages: string[] = [];
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(pageText(items.filter((it): it is TextItem => 'str' in it)));
      await pause();
    }
    const words = new Set(pages.join('\n').toLowerCase().match(/\p{L}+/gu));
    const text = pages.map((p) => joinHyphens(p, words));
    const chars = text.join('').match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    if (chars >= MIN_CHARS_PER_PAGE * count) return { pages: text, images: [] };

    const images: string[] = [];
    for (let n = 1; n <= Math.min(count, MAX_IMAGES); n++) {
      try {
        images.push(await pageImage(await doc.getPage(n)));
      } catch {
        // Could not be drawn, or came out blank: leave the page out rather than show the model nothing.
      }
      await pause();
    }
    if (!images.length) throw new Error('nothing to show');
    return { pages: text, images };
  } finally {
    await task.destroy();
  }
}

/** Hands the thread back between pages. pdf.js running in this thread never does, so a whole file would freeze Brightspace as one long task. */
const pause = () => globalThis.scheduler?.yield?.();

/**
 * One string per visual line. Items stay in the order the PDF draws them (its reading order,
 * which keeps columns apart); a line ends where the baseline moves. Within a line, items are
 * put in left-to-right order and separated by a space wherever there is a gap.
 */
function pageText(items: TextItem[]): string {
  const lines: string[] = [];
  let line: { str: string; at: number; end: number; size: number }[] = [];
  let base = 0;
  let size = 0;

  const flush = () => {
    let out = '';
    let end = -Infinity;
    for (const run of line.sort((p, q) => p.at - q.at)) {
      if (out && !out.endsWith(' ') && run.at - end > run.size * 0.2) out += ' ';
      out += run.str;
      end = Math.max(end, run.end);
    }
    if (out.trim()) lines.push(out.replace(/\s+/g, ' ').trim());
    line = [];
  };

  for (const it of items) {
    if (it.str.trim()) {
      // Measured along and across the baseline, so rotated pages group the same way as upright ones.
      const [a, b, , , e, f] = it.transform as number[];
      const scale = Math.hypot(a, b) || 1;
      const y = (a * f - b * e) / scale;
      if (line.length && Math.abs(y - base) > Math.max(size, it.height) / 2) flush();
      base = y;
      size = it.height;
      const at = (a * e + b * f) / scale;
      line.push({ str: it.str, at, end: at + it.width, size });
    } else if (it.str && line.length) {
      // pdf.js reports a gap between two runs as a separate " " item.
      line[line.length - 1].str += ' ';
    }
    if (it.hasEOL) flush();
  }
  flush();
  return lines.join('\n');
}

/**
 * Rejoins words broken across lines. A typed hyphen is dropped only when the document uses the
 * joined word somewhere else ("distri-\nbution" → "distribution"); otherwise it is kept, so a
 * real compound ("take-\nhome") stays one. U+2010 at a line end is automatic hyphenation and always goes.
 */
function joinHyphens(text: string, words: Set<string>): string {
  return text.replace(/(\p{L}+)([-\u2010])\n(\p{Ll}+)/gu, (_, head: string, hyphen: string, tail: string) =>
    hyphen !== '-' || words.has((head + tail).toLowerCase()) ? head + tail : `${head}-${tail}`,
  );
}

async function pageImage(page: PDFPageProxy): Promise<string> {
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, MAX_EDGE / Math.max(width, height)) });
  // 'print' renders straight through; 'display' waits on requestAnimationFrame, which never fires in a background tab.
  return jpeg(viewport.width, viewport.height, (canvas) => page.render({ canvas, viewport, intent: 'print' }).promise);
}

// ───────────────────────── Images ─────────────────────────

async function fromImage(bytes: Uint8Array, type: string): Promise<string> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type }));
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  return jpeg(bitmap.width * scale, bitmap.height * scale, (canvas) => {
    const ctx = canvas.getContext('2d')!;
    // JPEG has no transparency; without this a transparent PNG comes out black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
  });
}

async function jpeg(width: number, height: number, draw: (canvas: HTMLCanvasElement) => unknown): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  await draw(canvas);
  // Pure white means nothing was drawn, and a blank page would only invite the model to guess.
  // shortcut: JPEG 2000 scans end up here, because pdf.js cannot decode them without its openjpeg.wasm;
  // ship pdfjs-dist/wasm/*.wasm as web-accessible files and pass getDocument a wasmUrl if such scans turn up
  // (tested recipe in reference/pdf-notes.md).
  const pixels = new Uint32Array(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  if (pixels.every((p) => p === 0xffffffff)) throw new Error('blank');
  const url = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  canvas.width = canvas.height = 0;
  return url;
}

// ───────────────────────── Word, HTML ─────────────────────────

/** The text runs of word/document.xml: one line per paragraph, and one per table row with its cells tab-separated. */
function fromDocx(bytes: Uint8Array): string {
  const xml = strFromU8(unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' })['word/document.xml']);
  // Only <w:t> holds visible text; stripping every tag would let drawing offsets and field codes through.
  const token = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)\b[^>]*>|<w:tr[\s>]|<\/w:(?:p|tc|tr)>/g;
  let out = '';
  let rows = 0;
  for (const [tok, text] of xml.matchAll(token)) {
    if (text !== undefined) out += text;
    else if (tok === '<w:tab/>' || tok === '</w:tc>') out += '\t';
    else if (tok.startsWith('<w:tr')) rows++;
    else {
      // The end of a row, a paragraph or a line. Inside a table row the last two are only a space, so the row stays one line.
      if (tok === '</w:tr>') rows--;
      out += rows ? ' ' : '\n';
    }
  }
  const entity: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  return tidy(
    out.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex?: string, dec?: string, name?: string) =>
      name ? (entity[name] ?? m) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)),
    ),
  );
}

const BLOCKS =
  'address,article,aside,blockquote,br,caption,dd,div,dl,dt,figcaption,figure,footer,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,tr,ul';

/** The visible text of an HTML document: one line per block, table cells tab-separated. */
function fromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,template,noscript,[hidden]').forEach((el) => el.remove());
  // Line breaks in the source mean nothing (outside <pre>); only the ones added below do.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement?.closest('pre')) node.textContent = node.textContent!.replace(/\s+/g, ' ');
  }
  doc.querySelectorAll('td,th').forEach((el) => el.after('\t'));
  doc.querySelectorAll(BLOCKS).forEach((el) => {
    el.before('\n');
    el.after('\n');
  });
  return tidy(doc.body.textContent ?? '');
}

/** Single spaces, no blank lines, nothing but a tab between table cells. */
function tidy(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/[^\S\t]+/g, ' ').replace(/ ?\t ?/g, '\t').trim())
    .filter(Boolean)
    .join('\n');
}
