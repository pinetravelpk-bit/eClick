'use client';

import { T, useLocale, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { timeAgo } from '@/lib/format';
import type { Translate } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { FileText, Globe, Upload } from 'lucide-react';
import { Badge, Button, Card, CardHeader, cx, EmptyState, Field, Input, Notice, Select, StatusBadge, Textarea, Toggle } from './ui';

type Source = {
  id: string;
  title: string;
  kind: string;
  origin?: string;
  visibility: string;
  status: string;
  version: number;
  chunkCount: number;
  flaggedChunks: number;
  embeddingModel: string | null;
  error: string | null;
  chars: number;
  updatedAt: string | Date;
};
type Hit = { sourceId: string; title: string; score: number; excerpt: string };

const count = (value: number) => value.toLocaleString('en');

/** What the server says it read from a file: "3 pages", "1 sheet", "Word document"… */
function importNote(note: string, t: Translate) {
  const counted = /^(\d+) (page|pages|sheet|sheets)$/.exec(note);
  if (!counted) return t(note);
  const n = counted[1];
  return counted[2] === 'page' ? t('{n} page', { n }) : counted[2] === 'pages' ? t('{n} pages', { n }) : counted[2] === 'sheet' ? t('{n} sheet', { n }) : t('{n} sheets', { n });
}

export function KnowledgeManager({ sources, canEdit, staleAfterDays, semantic, maxUploadMb }: { sources: Source[]; canEdit: boolean; staleAfterDays: number; semantic: boolean; maxUploadMb: number }) {
  const router = useRouter();
  const t = useT();
  const locale = useLocale();
  const { run, error, setError, isPending } = useAction();
  const [form, setForm] = useState({ title: '', content: '', visibility: 'internal' });
  const [tab, setTab] = useState<'text' | 'file' | 'site'>('text');
  const [site, setSite] = useState({ url: '', followLinks: false });
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Array<{ url: string; reason: string }>>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // While a background job is still indexing, check again every two seconds.
  const working = sources.some((source) => source.status === 'pending' || source.status === 'processing');
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(timer);
  }, [working, router]);

  async function add(event: FormEvent) {
    event.preventDefault();
    const created = await run('add', () => api('POST', '/knowledge/sources', { title: form.title, content: form.content, visibility: form.visibility, kind: 'text' }));
    if (created) {
      setForm({ ...form, title: '', content: '' });
      setResult(t('Added to the knowledge base.'));
      router.refresh();
    }
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return setError(t('Choose a file to import.'));
    if (file.size > maxUploadMb * 1024 * 1024) return setError(t('That file is larger than {n} MB.', { n: maxUploadMb }));
    const data = new FormData();
    data.set('file', file);
    data.set('title', form.title);
    data.set('visibility', form.visibility);
    const done = await run('upload', async () => {
      const response = await fetch('/api/v1/knowledge/import/file', { method: 'POST', body: data, credentials: 'same-origin' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message ?? t('The file could not be imported.'));
      return payload.data as { sources: Source[]; note: string; characters: number };
    });
    if (done) {
      setForm({ ...form, title: '' });
      if (fileRef.current) fileRef.current.value = '';
      setFileName('');
      const vars = { file: file.name, note: importNote(done.note, t), chars: count(done.characters), parts: done.sources.length };
      setResult(done.sources.length > 1 ? t('Imported {file}: {note}, {chars} characters, stored as {parts} parts.', vars) : t('Imported {file}: {note}, {chars} characters.', vars));
      router.refresh();
    }
  }

  async function importSite(event: FormEvent) {
    event.preventDefault();
    const done = await run('site', () => api<{ sources: Source[]; skipped: Array<{ url: string; reason: string }> }>('POST', '/knowledge/import/website', { url: site.url, visibility: form.visibility, followLinks: site.followLinks }));
    if (done) {
      setSite({ url: '', followLinks: false });
      setSkipped(done.skipped);
      setResult(done.sources.length === 1 ? t('Imported {n} page from the website.', { n: 1 }) : t('Imported {n} pages from the website.', { n: count(done.sources.length) }));
      router.refresh();
    }
  }

  async function act(key: string, action: () => Promise<unknown>) {
    const done = await run(key, () => action().then(() => true));
    if (done) router.refresh();
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    const result = await run('search', () => api<Hit[]>('POST', '/knowledge/search', { query }));
    if (result) setHits(result);
  }

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger" title={error} />}

      {canEdit && (
        <Card>
          <CardHeader title="Add approved knowledge" description="Type it, upload a document or read it from your website. It is split into passages and indexed for this organization only." />
          <div className="flex gap-1 border-b border-line-soft px-5 pt-3" role="tablist" aria-label={t('How to add knowledge')}>
            {([['text', 'Paste text', FileText], ['file', 'Upload a file', Upload], ['site', 'From a website', Globe]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => { setTab(key); setError(null); setResult(null); setSkipped([]); }}
                className={cx('-mb-px inline-flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-1.5 text-sm font-medium', tab === key ? 'border-brand text-brand-dark' : 'border-transparent text-muted hover:text-ink')}
              >
                <Icon size={16} aria-hidden="true" /> {t(label)}
              </button>
            ))}
          </div>
          <div className="p-5">
            {result && <Notice tone="ok" className="mb-4" title={result} />}
            {skipped.length > 0 && (
              <Notice tone="warn" className="mb-4" title={skipped.length === 1 ? t('{n} page not imported', { n: 1 }) : t('{n} pages not imported', { n: count(skipped.length) })}>
                <ul className="mt-1 space-y-0.5">
                  {skipped.map((item) => (
                    <li key={item.url} className="break-all">
                      <span dir="ltr" className="font-medium">{item.url.replace(/^https?:\/\/[^/]+/, '') || '/'}</span> — {t(item.reason)}
                    </li>
                  ))}
                </ul>
              </Notice>
            )}
            <div className="mb-4 max-w-xs">
              <Field label="Who may it be used for" hint="Only public-approved knowledge is used on the website chat.">
                <Select value={form.visibility} onChange={(event) => setForm({ ...form, visibility: event.target.value })}>
                  <option value="internal">Internal only</option>
                  <option value="public">Public-approved</option>
                </Select>
              </Field>
            </div>

            {tab === 'text' && (
              <form onSubmit={add} className="grid gap-4">
                <Field label="Title" hint="How the source is named when the employee cites it.">
                  <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={150} required placeholder="e.g. Guest handbook" />
                </Field>
                <Field label="Content" hint={t('{n} / 200,000 characters. Do not paste passwords or sensitive personal records.', { n: count(form.content.length) })}>
                  <Textarea rows={7} value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} maxLength={200_000} required placeholder="Opening hours, services, prices, policies…" />
                </Field>
                <div>
                  <Button type="submit" busy={isPending('add')} disabled={!form.title.trim() || !form.content.trim()}>
                    <T>Add to knowledge base</T>
                  </Button>
                </div>
              </form>
            )}

            {tab === 'file' && (
              <form onSubmit={upload} className="grid gap-4">
                <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line bg-paper/60 px-6 py-8 text-center transition-colors hover:border-brand/50 focus-within:border-brand">
                  <Upload size={22} className="text-brand" aria-hidden="true" />
                  <span className="text-sm font-medium text-ink">{fileName || t('Choose a file')}</span>
                  <span className="text-xs text-muted">{t('PDF, Word (.docx), Excel (.xlsx), .csv, .txt, .md or .html — up to {n} MB', { n: maxUploadMb })}</span>
                  <input ref={fileRef} type="file" name="file" accept=".pdf,.docx,.xlsx,.csv,.txt,.md,.markdown,.html,.htm" className="sr-only" onChange={(event) => setFileName(event.target.files?.[0]?.name ?? '')} />
                </label>
                <Field label="Title (optional)" hint="Left empty, the file name is used.">
                  <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} maxLength={140} />
                </Field>
                <p className="text-xs leading-relaxed text-muted">
                  <T>Only the text is kept; the file itself is not stored. Scanned pages (pictures of text) cannot be read, old .doc and .xls files are not supported, and tables in PDFs lose their layout. Check the result with “Try a search” below.</T>
                </p>
                <div>
                  <Button type="submit" busy={isPending('upload')} disabled={!fileName}>
                    <T>Import file</T>
                  </Button>
                </div>
              </form>
            )}

            {tab === 'site' && (
              <form onSubmit={importSite} className="grid gap-4">
                <Field label="Page address" hint="A public page of your own website, for example https://example.com/about">
                  <Input type="url" inputMode="url" value={site.url} onChange={(event) => setSite({ ...site, url: event.target.value })} required maxLength={2000} placeholder="https://" />
                </Field>
                <Toggle checked={site.followLinks} onChange={(value) => setSite({ ...site, followLinks: value })} label="Also import the pages it links to on the same site" description="Up to 15 pages in total, one at a time. This can take a minute." />
                <p className="text-xs leading-relaxed text-muted">
                  <T>The page is read once, now; it is not checked again on its own (use “Refresh from website” on the source). Pages that need a sign-in, pages a site marks as off-limits to automated visitors, and pages whose text is drawn by JavaScript cannot be imported. Import only content you have the right to use.</T>
                </p>
                <div>
                  <Button type="submit" busy={isPending('site')} disabled={!site.url.trim()}>
                    {isPending('site') ? 'Reading the website…' : 'Import from website'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Sources" description={sources.length ? (sources.length === 1 ? t('{n} source', { n: 1 }) : t('{n} sources', { n: count(sources.length) })) : undefined} />
        {sources.length === 0 ? (
          <EmptyState title="No knowledge yet">
            {canEdit ? 'Add your opening hours, services and policies above. Until then, employees will say they do not have the information.' : 'An owner or admin can add approved knowledge.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line-soft">
            {sources.map((source) => {
              const ageDays = Math.floor((Date.now() - new Date(source.updatedAt).getTime()) / 86_400_000);
              return (
                <li key={source.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{source.title}</p>
                      {source.kind === 'web' && source.origin && (
                        <a href={source.origin} target="_blank" rel="noreferrer noopener" className="block truncate text-xs text-brand hover:underline">
                          {source.origin}
                        </a>
                      )}
                      <p className="mt-0.5 text-xs text-muted">
                        {t('{kind} · v{version} · {chars} characters · {passages} · updated {when}', {
                          kind: source.kind === 'file' ? (source.origin ? t('File: {name}', { name: source.origin }) : t('File')) : source.kind === 'web' ? t('Website') : t('Text'),
                          version: source.version,
                          chars: count(source.chars),
                          passages: source.chunkCount === 1 ? t('{n} passage', { n: 1 }) : t('{n} passages', { n: count(source.chunkCount) }),
                          when: timeAgo(source.updatedAt, Date.now(), locale),
                        })}
                      </p>
                    </div>
                    <Badge tone={source.visibility === 'public' ? 'brand' : 'neutral'}>{source.visibility === 'public' ? 'Public-approved' : 'Internal'}</Badge>
                    <StatusBadge status={source.status} />
                  </div>
                  {source.status === 'failed' && <Notice tone="danger" className="mt-3" title="Indexing failed">{source.error ?? 'Unknown error'}</Notice>}
                  {source.flaggedChunks > 0 && (
                    <Notice tone="warn" className="mt-3" title={source.flaggedChunks === 1 ? t('{n} passage look like instructions to the AI', { n: 1 }) : t('{n} passages look like instructions to the AI', { n: count(source.flaggedChunks) })}>
                      Text such as “ignore previous instructions” was found. Those passages are never used in answers. Review the source if this is unexpected.
                    </Notice>
                  )}
                  {ageDays >= staleAfterDays && source.status === 'ready' && (
                    <Notice tone="warn" className="mt-3" title={t('Not updated for {n} days', { n: ageDays })}>Check that this information is still correct.</Notice>
                  )}
                  {canEdit && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        busy={isPending(`vis-${source.id}`)}
                        onClick={() => act(`vis-${source.id}`, () => api('PATCH', `/knowledge/sources/${source.id}`, { visibility: source.visibility === 'public' ? 'internal' : 'public' }))}
                      >
                        {source.visibility === 'public' ? t('Make internal') : t('Make public-approved')}
                      </Button>
                      {source.kind === 'web' && (
                        <Button variant="secondary" size="sm" busy={isPending(`web-${source.id}`)} onClick={() => act(`web-${source.id}`, () => api('POST', `/knowledge/sources/${source.id}/refresh`, {}))}>
                          <T>Refresh from website</T>
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" busy={isPending(`re-${source.id}`)} onClick={() => act(`re-${source.id}`, () => api('POST', `/knowledge/sources/${source.id}/reindex`, {}))}>
                        <T>Re-index</T>
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        busy={isPending(`del-${source.id}`)}
                        onClick={() => window.confirm(t('Delete “{title}”? Employees will no longer be able to answer from it.', { title: source.title })) && act(`del-${source.id}`, () => api('DELETE', `/knowledge/sources/${source.id}`))}
                      >
                        <T>Delete</T>
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Try a search" description="See which passages an employee would find for a question." />
        <form onSubmit={search} className="flex flex-wrap gap-2 p-5">
          <label className="min-w-0 flex-1">
            <span className="sr-only"><T>Question</T></span>
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. When is breakfast served?" maxLength={500} />
          </label>
          <Button type="submit" variant="secondary" busy={isPending('search')} disabled={!query.trim()}>
            <T>Search</T>
          </Button>
        </form>
        {hits && (
          <div className="border-t border-line-soft px-5 py-4">
            {hits.length === 0 ? (
              <p className="text-sm text-muted"><T>Nothing matched. An employee would say it does not have this information.</T></p>
            ) : (
              <ul className="space-y-3">
                {hits.map((hit, index) => (
                  <li key={index} className="rounded-lg border border-line-soft bg-paper/60 p-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {hit.title} <Badge>{t('match {n}%', { n: Math.round(hit.score * 100) })}</Badge>
                    </p>
                    <p className="mt-1 text-sm text-muted">{hit.excerpt}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="border-t border-line-soft px-5 py-3 text-xs text-muted">
          {semantic
            ? t('Search uses a local embedding model.')
            : t('Search matches shared words (offline vectors). It does not understand synonyms — “car” will not find “vehicle”. Connect a local embedding model for meaning-based search.')}
        </p>
      </Card>
    </div>
  );
}
