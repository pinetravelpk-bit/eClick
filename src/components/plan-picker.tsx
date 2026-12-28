'use client';

import { T, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Badge, Button, Notice } from './ui';

type Plan = { name: string; priceUsd: number; employees: number; monthlyRequests: number };

export function PlanPicker({ plans, current, canManage, mode = 'simulation', requested = '' }: { plans: Record<string, Plan>; current: string; canManage: boolean; mode?: 'simulation' | 'invoice'; requested?: string }) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending, pending } = useAction();

  async function choose(plan: string) {
    const done = await run(plan, () => api('PATCH', '/billing/plan', { plan }).then(() => true));
    if (done) router.refresh();
  }

  return (
    <div>
      {error && <Notice tone="danger" title={error} className="mb-4" />}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(plans).map(([id, plan]) => {
          const active = id === current;
          return (
            <li key={id} className={`flex flex-col rounded-xl border p-4 ${active ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface'}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">{t(plan.name)}</p>
                {active && <Badge tone="brand"><T>Current</T></Badge>}
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums">
                ${plan.priceUsd}
                <span className="text-sm font-normal text-muted"> <T>/month list price</T></span>
              </p>
              <ul className="mt-3 flex-1 space-y-1 text-sm text-muted">
                <li>{t(plan.employees === 1 ? '{n} active AI employee' : '{n} active AI employees', { n: plan.employees.toLocaleString('en') })}</li>
                <li>{t('{n} AI replies per month', { n: plan.monthlyRequests.toLocaleString('en') })}</li>
              </ul>
              {mode === 'invoice' && requested === id && (
                <p className="mt-4 text-sm font-medium text-brand-dark">
                  {t('Requested. You will get an invoice.')}{' '}
                  {canManage && (
                    <button type="button" className="underline" onClick={() => choose(current)} disabled={pending !== null}>
                      <T>Withdraw</T>
                    </button>
                  )}
                </p>
              )}
              {canManage && !active && !(mode === 'invoice' && requested === id) && (
                <Button variant="secondary" size="sm" className="mt-4" busy={isPending(id)} disabled={pending !== null} onClick={() => choose(id)}>
                  {mode === 'invoice' ? t('Ask for this plan') : t('Switch — no charge')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
