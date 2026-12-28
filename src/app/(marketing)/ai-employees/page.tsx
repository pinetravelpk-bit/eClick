import type { Metadata } from 'next';
import Link from 'next/link';
import { Avatar } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { TEMPLATES } from '@/server/templates';

export const metadata: Metadata = {
  title: 'AI employee role templates',
  description: 'Twenty role templates — receptionist, sales, appointments, support, HR and more — each a starting configuration you adapt to your business.',
};

export default async function EmployeesPage() {
  const t = await getT();
  const departments = [...new Set(TEMPLATES.map((template) => template.department))];
  return (
    <>
      <section className="relative isolate overflow-hidden bg-ink text-white">
        <div className="bg-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div className="glow-brand absolute -top-64 left-1/2 -z-10 h-[560px] w-[900px] -translate-x-1/2 blur-2xl" aria-hidden="true" />
        <div className="mx-auto max-w-6xl px-5 py-14 lg:py-20">
          <p className="font-mono text-[0.7rem] uppercase tracking-[0.12em] text-white/55">{t('Role templates')}</p>
          <h1 className="headline mt-3 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">{t('Twenty roles to start from')}</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/70">
            {t('Each template is a job description with instructions and limits for the same underlying engine. None of them can do anything outside the chat until you switch a tool on.')}
          </p>
          <ul className="mt-7 flex flex-wrap gap-2">
            {departments.map((department) => (
              <li key={department}>
                <a href={`#dept-${department}`} className="inline-flex rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-sm font-medium text-white/85 transition-colors hover:bg-white/15">
                  {t(department)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <div className="mx-auto max-w-6xl px-5 pb-16">
        {departments.map((department) => (
          <section key={department} className="scroll-mt-20 pt-12" id={`dept-${department}`} aria-labelledby={`dept-title-${department}`}>
            <h2 id={`dept-title-${department}`} className="text-xl font-semibold tracking-tight">
              {t(department)}
            </h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {TEMPLATES.filter((template) => template.department === department).map((template) => (
                <li key={template.id}>
                  <Link href={`/ai-employees/${template.id}`} className="card-lift flex h-full gap-3.5 rounded-2xl border border-line bg-surface p-5">
                    <Avatar name={template.name} department={template.department} />
                    <span>
                      <span className="block font-semibold tracking-tight">{t(template.name)}</span>
                      <span className="mt-1 block text-sm leading-relaxed text-muted">{t(template.description)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
