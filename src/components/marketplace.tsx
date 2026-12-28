'use client';

import { T, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import type { Template } from '@/server/templates';
import { Avatar, Button, Input, Notice } from './ui';

export function Marketplace({ templates, canCreate, slotsLeft, planName }: { templates: Template[]; canCreate: boolean; slotsLeft: number; planName: string }) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending } = useAction();
  const [query, setQuery] = useState('');
  // A search matches the role as written here and as shown in the visitor's language.
  const visible = templates.filter((template) =>
    [`${template.name} ${template.department} ${template.description}`, `${t(template.name)} ${t(template.department)} ${t(template.description)}`].some((text) => text.toLowerCase().includes(query.toLowerCase())),
  );

  async function configure(templateId: string) {
    const agent = await run(templateId, () => api<{ id: string }>('POST', '/agents', { templateId }));
    if (agent) router.push(`/app/employees/${agent.id}`);
  }

  return (
    <>
      {error && <Notice tone="danger" title={error} className="mb-4" />}
      {canCreate && slotsLeft <= 0 && (
        <Notice tone="warn" title={t('Your {plan} plan has no free employee slots', { plan: t(planName) })} className="mb-4">
          Archive an employee or change the plan under Usage & plan to add another.
        </Notice>
      )}
      <label className="mb-4 block max-w-sm">
        <span className="sr-only"><T>Search roles</T></span>
        <Input type="search" placeholder="Search roles…" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {visible.length === 0 && <p className="py-10 text-center text-sm text-muted">{t('No role matches “{query}”.', { query })}</p>}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map((template) => (
          <li key={template.id} className="flex flex-col rounded-[14px] border border-line bg-surface p-5">
            <div className="flex items-start gap-3">
              <Avatar name={template.name} department={template.department} />
              <div className="min-w-0">
                <h2 className="font-semibold tracking-tight">{t(template.name)}</h2>
                <p className="text-xs text-muted">{t(template.department)}</p>
              </div>
            </div>
            <p className="mt-3 flex-1 text-sm text-muted">{t(template.description)}</p>
            {canCreate && (
              <Button variant="secondary" size="sm" className="mt-4 self-start" busy={isPending(template.id)} disabled={slotsLeft <= 0} onClick={() => configure(template.id)}>
                <T>Configure</T>
              </Button>
            )}
          </li>
        ))}
        {canCreate && (
          <li className="flex flex-col rounded-[14px] border border-dashed border-ink/25 p-5">
            <h2 className="font-semibold tracking-tight"><T>Blank employee</T></h2>
            <p className="mt-2 flex-1 text-sm text-muted"><T>Start without a template and write the role yourself.</T></p>
            <Button variant="secondary" size="sm" className="mt-4 self-start" busy={isPending('custom')} disabled={slotsLeft <= 0} onClick={() => configure('custom')}>
              <T>Start blank</T>
            </Button>
          </li>
        )}
      </ul>
    </>
  );
}
