import { audit } from '../audit';
import { config } from '../config';
import { ApiError, badRequest } from '../errors';
import { extensionOf, extractText, htmlToText, splitForSources } from './extract';
import { allowedByRobots, fetchPublicPage, sameSiteLinks } from './fetch-page';
import { createSource, getSource, MAX_SOURCE_CHARS, updateSource } from './index';

type Visibility = 'internal' | 'public';
/** One file or page may become at most this many sources. */
const MAX_PARTS = 12;
export const MAX_CRAWL_PAGES = 15;

type Created = Awaited<ReturnType<typeof createSource>>;

async function storeParts(orgId: string, userId: string, input: { title: string; text: string; kind: 'file' | 'web'; visibility: Visibility; origin: string }) {
  const parts = splitForSources(input.text, MAX_SOURCE_CHARS);
  if (parts.length > MAX_PARTS) {
    throw badRequest(`This holds about ${Math.round(input.text.length / 1000).toLocaleString('en')} thousand characters, more than can be imported at once (${((MAX_PARTS * MAX_SOURCE_CHARS) / 1000).toLocaleString('en')} thousand). Split it into smaller files.`);
  }
  const sources: Created[] = [];
  for (const [index, content] of parts.entries()) {
    const title = (parts.length > 1 ? `${input.title} (part ${index + 1} of ${parts.length})` : input.title).slice(0, 150);
    sources.push(await createSource(orgId, userId, { title, content, kind: input.kind, visibility: input.visibility, origin: input.origin }));
  }
  return sources;
}

export async function importFile(orgId: string, userId: string, input: { fileName: string; bytes: Uint8Array; title?: string; visibility: Visibility }) {
  const limit = config.maxUploadMb * 1024 * 1024;
  if (input.bytes.length > limit) throw new ApiError(413, 'too_large', `That file is larger than ${config.maxUploadMb} MB.`);
  if (!input.bytes.length) throw badRequest('That file is empty.');
  const fileName = input.fileName.replace(/[\\/\u0000-\u001f]/g, '').slice(-200) || 'file';
  const extracted = await extractText(fileName, input.bytes);
  const title = (input.title?.trim() || fileName.replace(/\.[^.]+$/, '')).slice(0, 140) || 'Imported file';
  const sources = await storeParts(orgId, userId, { title, text: extracted.text, kind: 'file', visibility: input.visibility, origin: fileName });
  return { sources, kind: extracted.kind, note: extracted.note, characters: extracted.text.length };
}

async function readPage(url: string) {
  if (!(await allowedByRobots(url))) throw new ApiError(400, 'robots_disallowed', 'That website asks automated visitors not to read this page (robots.txt), so it was not imported. Copy the text and paste it instead.');
  const page = await fetchPublicPage(url);
  if (page.contentType === 'application/pdf') {
    const extracted = await extractText('page.pdf', page.body);
    return { finalUrl: page.finalUrl, title: decodeURIComponent(new URL(page.finalUrl).pathname.split('/').pop() ?? '').replace(/\.pdf$/i, '') || new URL(page.finalUrl).hostname, text: extracted.text, html: '' };
  }
  const raw = page.body.toString('utf8');
  if (page.contentType === 'text/plain') return { finalUrl: page.finalUrl, title: new URL(page.finalUrl).hostname, text: raw.trim(), html: '' };
  const { title, text } = htmlToText(raw);
  return { finalUrl: page.finalUrl, title: title || new URL(page.finalUrl).hostname, text, html: raw };
}

/**
 * Imports one page, and optionally the pages it links to on the same site. Pages that only work
 * with JavaScript (the text is drawn by the browser) come back empty and are reported as such.
 */
export async function importWebsite(orgId: string, userId: string, input: { url: string; visibility: Visibility; followLinks: boolean }) {
  const first = await readPage(input.url);
  if (first.text.replace(/\s/g, '').length < 40) {
    throw badRequest('Almost no text was found on that page. It may be drawn by JavaScript in the browser, which this importer does not run. Copy the text and paste it instead.');
  }
  const imported: Created[] = [];
  const skipped: Array<{ url: string; reason: string }> = [];
  const store = async (page: Awaited<ReturnType<typeof readPage>>) => {
    try {
      imported.push(...(await storeParts(orgId, userId, { title: page.title.slice(0, 140), text: page.text, kind: 'web', visibility: input.visibility, origin: page.finalUrl })));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'duplicate_source') skipped.push({ url: page.finalUrl, reason: 'Already in the knowledge base' });
      else throw error;
    }
  };
  await store(first);
  if (input.followLinks && first.html) {
    const deadline = Date.now() + 60_000;
    for (const link of sameSiteLinks(first.html, first.finalUrl, MAX_CRAWL_PAGES - 1)) {
      if (Date.now() > deadline) {
        skipped.push({ url: link, reason: 'Stopped after one minute' });
        continue;
      }
      try {
        const page = await readPage(link);
        if (page.text.replace(/\s/g, '').length < 40) skipped.push({ url: link, reason: 'Almost no text on the page' });
        else await store(page);
      } catch (error) {
        skipped.push({ url: link, reason: error instanceof ApiError ? error.message : 'Could not be read' });
      }
      // A short pause between pages, so a small website is not hammered.
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!imported.length && skipped.length) throw new ApiError(409, 'duplicate_source', 'That page is already in the knowledge base.');
  await audit(orgId, { type: 'user', userId }, 'knowledge.website_imported', { type: 'knowledge_source', summary: `${new URL(first.finalUrl).hostname}: ${imported.length} added` });
  return { sources: imported, skipped };
}

/** Reads a website source again and stores the new text if it changed. */
export async function refreshWebSource(orgId: string, userId: string, sourceId: string) {
  const source = await getSource(orgId, sourceId);
  if (source.kind !== 'web' || !source.origin) throw badRequest('Only sources imported from a website can be refreshed.');
  const page = await readPage(source.origin);
  if (page.text.replace(/\s/g, '').length < 40) throw badRequest('Almost no text was found on that page now. The source was left as it is.');
  const text = page.text.slice(0, MAX_SOURCE_CHARS);
  const changed = text !== source.content;
  const updated = await updateSource(orgId, userId, sourceId, { content: text });
  return { changed, source: updated };
}

export const isSupportedUpload = (name: string) => ['txt', 'md', 'markdown', 'csv', 'html', 'htm', 'pdf', 'docx', 'xlsx'].includes(extensionOf(name));
