import { badRequest } from '../errors';

/**
 * Turns an uploaded file into plain text. The original file is not kept: only the text is stored
 * and indexed. Files come from signed-in managers, but their contents are still untrusted data
 * (a PDF can be malformed on purpose), so every reader has limits.
 */
export type Extracted = { text: string; kind: 'text' | 'pdf' | 'docx' | 'xlsx' | 'html'; note: string };

export const SUPPORTED_EXTENSIONS = ['txt', 'md', 'markdown', 'csv', 'html', 'htm', 'pdf', 'docx', 'xlsx'] as const;
const MAX_PDF_PAGES = 500;
const MAX_CELLS = 200_000;

const clean = (text: string) =>
  text
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+\n/g, '\n')
    .replace(/[ \t\u00a0]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®' };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Readable text of an HTML page: no scripts, styles, menus or footers; headings and list items on their own lines. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  let body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
  if (main && main[2].replace(/<[^>]+>/g, '').trim().length > 200) body = main[2];
  const text = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template|iframe|nav|footer|header|form|aside|select|button)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|ul|ol|tr|table|h[1-6]|blockquote|pre|dd|dt|figcaption)>/gi, '\n')
    .replace(/<(li)\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  return { title, text: clean(decodeEntities(text).replace(/[ \t]*\n[ \t]*/g, '\n')) };
}

async function readPdf(bytes: Uint8Array): Promise<Extracted> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // The library takes ownership of the bytes it is given, so it gets its own copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0 });
  try {
    let document: Awaited<typeof task.promise>;
    try {
      document = await task.promise;
    } catch (error) {
      if ((error as { name?: string }).name === 'PasswordException') throw badRequest('This PDF is password-protected. Remove the password and upload it again.');
      throw badRequest('This file could not be read as a PDF. It may be damaged.');
    }
    if (document.numPages > MAX_PDF_PAGES) throw badRequest(`This PDF has ${document.numPages} pages; the limit is ${MAX_PDF_PAGES}. Split it into smaller files.`);
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        text += item.str + (item.hasEOL ? '\n' : '');
      }
      pages.push(text);
      page.cleanup();
    }
    const text = clean(pages.join('\n\n'));
    if (text.replace(/\s/g, '').length < 20) {
      throw badRequest('No readable text was found in this PDF. It looks like scanned pages (pictures of text); reading those needs text recognition (OCR), which is not built.');
    }
    return { text, kind: 'pdf', note: `${document.numPages} ${document.numPages === 1 ? 'page' : 'pages'}` };
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function readDocx(bytes: Uint8Array): Promise<Extracted> {
  const mammoth = await import('mammoth');
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return { text: clean(result.value), kind: 'docx', note: 'Word document' };
  } catch {
    throw badRequest('This file could not be read as a Word document (.docx). Old .doc files are not supported: save it as .docx or PDF.');
  }
}

async function readXlsx(bytes: Uint8Array): Promise<Extracted> {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as never);
  } catch {
    throw badRequest('This file could not be read as an Excel workbook (.xlsx). Old .xls files are not supported: save it as .xlsx or .csv.');
  }
  const parts: string[] = [];
  let cells = 0;
  const cellText = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'object') {
      const v = value as { text?: string; result?: unknown; richText?: Array<{ text: string }>; hyperlink?: string; error?: string };
      if (v.richText) return v.richText.map((part) => part.text).join('');
      if (v.result !== undefined) return cellText(v.result);
      if (v.text !== undefined) return String(v.text);
      return v.error ? '' : '';
    }
    return String(value);
  };
  workbook.eachSheet((sheet) => {
    const rows: string[] = [];
    sheet.eachRow((row) => {
      const values = (row.values as unknown[]).slice(1).map((value) => cellText(value).replace(/\s+/g, ' ').trim());
      cells += values.length;
      if (cells > MAX_CELLS) throw badRequest(`This workbook has more than ${MAX_CELLS.toLocaleString('en')} cells. Split it into smaller files.`);
      while (values.length && !values[values.length - 1]) values.pop();
      if (values.some(Boolean)) rows.push(values.join(' | '));
    });
    if (rows.length) parts.push(`Sheet: ${sheet.name}\n${rows.join('\n')}`);
  });
  return { text: clean(parts.join('\n\n')), kind: 'xlsx', note: `${parts.length} ${parts.length === 1 ? 'sheet' : 'sheets'}` };
}

const decodeText = (bytes: Uint8Array) => {
  // UTF-8 with a fallback for old Windows files, so "£" or "é" do not turn into question marks.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
};

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

export async function extractText(fileName: string, bytes: Uint8Array): Promise<Extracted> {
  const extension = extensionOf(fileName);
  const startsWith = (signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  let result: Extracted;
  // The content decides, not only the name: a ".txt" that is really a PDF is read as a PDF.
  if (startsWith([0x25, 0x50, 0x44, 0x46])) result = await readPdf(bytes);
  else if (extension === 'pdf') throw badRequest('This file is named .pdf but is not a PDF.');
  else if (extension === 'docx' || extension === 'xlsx') {
    if (!startsWith([0x50, 0x4b])) throw badRequest(`This file is named .${extension} but is not a ${extension === 'docx' ? 'Word document' : 'Excel workbook'}.`);
    result = extension === 'docx' ? await readDocx(bytes) : await readXlsx(bytes);
  } else if (extension === 'html' || extension === 'htm') {
    result = { text: htmlToText(decodeText(bytes)).text, kind: 'html', note: 'Web page file' };
  } else if (['txt', 'md', 'markdown', 'csv'].includes(extension)) {
    if (bytes.subarray(0, 8000).includes(0)) throw badRequest('This file does not look like plain text.');
    result = { text: clean(decodeText(bytes)), kind: 'text', note: 'Text file' };
  } else {
    throw badRequest(`This kind of file cannot be imported. Supported: ${SUPPORTED_EXTENSIONS.map((item) => `.${item}`).join(', ')}.`);
  }
  if (!result.text.trim()) throw badRequest('No readable text was found in this file.');
  return result;
}

/** Splits long text into parts that each fit in one knowledge source, cutting between paragraphs. */
export function splitForSources(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let current = '';
  for (const paragraph of text.split(/\n{2,}/)) {
    for (let i = 0; i < paragraph.length || i === 0; i += limit) {
      const piece = paragraph.slice(i, i + limit);
      if (current && current.length + piece.length + 2 > limit) {
        parts.push(current);
        current = '';
      }
      current = current ? `${current}\n\n${piece}` : piece;
      if (paragraph.length === 0) break;
    }
  }
  if (current) parts.push(current);
  return parts;
}
