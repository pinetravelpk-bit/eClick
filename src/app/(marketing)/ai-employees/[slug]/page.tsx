import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Avatar, Badge, buttonClass } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { templateById } from '@/server/templates';
import { TOOLS } from '@/server/tools/registry';


export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const template = templateById((await params).slug);
  return template ? { title: template.name, description: template.description } : {};
}

export default async function TemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const template = templateById((await params).slug);
  if (!template) notFound();
  const t = await getT();
  return (
    <div className="mx-auto max-w-4xl px-5 py-12">
      <nav aria-label="Breadcrumb" className="mb-6 text-sm text-muted">
        <Link href="/ai-employees" className="hover:text-brand">{t('AI employees')}</Link> <span aria-hidden="true">/</span> {t(template.name)}
      </nav>
      <div className="flex flex-wrap items-start gap-5">
        <Avatar name={template.name} department={template.department} size="lg" />
        <div className="min-w-0 flex-1">
          <Badge>{t(template.department)}</Badge>
          <h1 className="headline mt-2 text-4xl font-bold tracking-tight">{t(template.name)}</h1>
          <p className="mt-3 text-lg text-muted">{t(template.description)}</p>
        </div>
      </div>

      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold tracking-tight">{t('What it does')}</h2>
          <ul className="mt-3 space-y-2.5 text-[15px] text-ink-soft">
            {template.duties.map((duty) => <li key={duty} className="flex gap-2.5"><span aria-hidden="true" className="text-ok">✓</span>{t(duty)}</li>)}
          </ul>
        </section>
        <section className="rounded-2xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold tracking-tight">{t('What it never does')}</h2>
          <ul className="mt-3 space-y-2.5 text-[15px] text-ink-soft">
            {template.boundaries.map((boundary) => <li key={boundary} className="flex gap-2.5"><span aria-hidden="true" className="text-danger">✕</span>{t(boundary.replace(/^Never /, ''))}</li>)}
          </ul>
        </section>
      </div>

      <section className="mt-4 rounded-2xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold tracking-tight">{t('Tools that suit this role')}</h2>
        <p className="mt-1 text-sm text-muted">{t('All tools are off until you enable them, and each can require a person’s approval.')}</p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-3">
          {template.suggestedTools.map((id) => (
            <li key={id} className="rounded-xl border border-line-soft bg-paper/60 p-4">
              <p className="font-medium">{t(TOOLS[id].title)}</p>
              <p className="mt-1 text-sm text-muted">{t(TOOLS[id].description)}</p>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Link href="/register" className={buttonClass('primary', 'lg', 'h-auto! min-h-12 max-w-full py-2.5 text-center whitespace-normal!')}>{t('Create a workspace and configure this role')}</Link>
        <Link href="/ai-employees" className={buttonClass('ghost', 'lg')}>{t('Back to all roles')}</Link>
      </div>
    </div>
  );
}
