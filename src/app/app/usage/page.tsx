import { T } from '@/components/i18n';
import { PlanPicker } from '@/components/plan-picker';
import Link from 'next/link';
import { Badge, Card, CardHeader, EmptyState, Notice, PageHeader, Table } from '@/components/ui';
import { getLocale, getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { formatDate, formatDay, formatMoney } from '@/lib/format';
import { can } from '@/server/auth/rbac';
import { PLANS, planOf } from '@/server/plans';
import { billingState, listInvoices } from '@/server/platform';
import { usageSummary } from '@/server/usage';

export const metadata = { title: 'Usage & plan' };

const PROVIDER_LABELS: Record<string, string> = { offline: 'Offline extractive mode', ollama: 'Ollama (local model)' };

export default async function UsagePage() {
  const session = await requireSession('usage:read');
  const t = await getT();
  const locale = await getLocale();
  const [usage, billing, invoices] = await Promise.all([usageSummary(session.orgId, session.plan), billingState(session.orgId), listInvoices(session.orgId)]);
  const plan = planOf(session.plan);
  const percent = Math.min(100, Math.round((usage.used / usage.limit) * 100));
  const tone = percent >= 100 ? 'bg-danger' : percent >= 80 ? 'bg-warn' : 'bg-brand';

  return (
    <>
      <PageHeader eyebrow="Billing" title="Usage & plan" description="AI replies counted this calendar month, and the limits your plan sets." />
      <div className="space-y-5">
        {billing.mode === 'invoice' ? (
          <Notice tone="info" title="Plans are paid by invoice">
            No card or wallet payment is taken inside the product. Ask for a plan below; the platform operator sends an invoice and switches the plan on when the payment arrives.
          </Notice>
        ) : (
          <Notice tone="info" title="Plans are a no-charge simulation in this build">
            No payment provider is connected and no money is collected. Choosing a plan only changes the limits the server enforces. List prices are the proposed prices from the product plan.
          </Notice>
        )}
        {billing.planStatus === 'past_due' && (
          <Notice tone="warn" title="A payment is overdue">
            Please pay the open invoice below. The platform operator may suspend the organization if it stays unpaid.
          </Notice>
        )}
        {billing.planStatus === 'cancelled' && <Notice tone="warn" title="This plan has been cancelled by the platform operator" />}

        <Card className="p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted">{t('AI replies since {date}', { date: formatDate(usage.periodStart, locale) })}</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums">
                {usage.used.toLocaleString('en')} <span className="text-base font-normal text-muted">{t('of {n}', { n: usage.limit.toLocaleString('en') })}</span>
              </p>
            </div>
            <p className="text-sm text-muted">
              {billing.paidUntil
                ? t('{plan} plan · {percent}% used · paid until {date}', { plan: t(plan.name), percent, date: formatDay(billing.paidUntil, locale) })
                : t('{plan} plan · {percent}% used', { plan: t(plan.name), percent })}
            </p>
          </div>
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-line-soft" role="progressbar" aria-valuemin={0} aria-valuemax={usage.limit} aria-valuenow={Math.min(usage.used, usage.limit)} aria-label={t('Monthly AI replies used')}>
            <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
          </div>
          {percent >= 100 && <p className="mt-3 text-sm text-danger"><T>The monthly limit is reached. Employees stop replying until next month or a larger plan.</T></p>}
          <p className="mt-3 text-xs text-muted"><T>Sandbox tests in the builder count too. Local and offline models have no per-reply fee; the cost is the machine they run on.</T></p>
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="By model" />
            {usage.byProvider.length === 0 ? (
              <EmptyState title="No replies this month" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th><T>Model</T></th>
                    <th><T>Channel</T></th>
                    <th className="text-end"><T>Replies</T></th>
                    <th className="text-end"><T>Characters in / out</T></th>
                  </tr>
                </thead>
                <tbody>
                  {usage.byProvider.map((row, index) => (
                    <tr key={index}>
                      <td>
                        <p className="font-medium">{t(PROVIDER_LABELS[row.provider] ?? row.provider)}</p>
                        <p className="text-xs text-muted">{row.model}</p>
                      </td>
                      <td className="capitalize">{t(row.channel === 'internal' ? 'Live' : row.channel)}</td>
                      <td className="text-end tabular-nums">{row.requests.toLocaleString('en')}</td>
                      <td className="text-end tabular-nums">
                        {row.inputChars.toLocaleString('en')} / {row.outputChars.toLocaleString('en')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card>
            <CardHeader title="By AI employee" />
            {usage.byAgent.length === 0 ? (
              <EmptyState title="No replies this month" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th><T>Employee</T></th>
                    <th className="text-end"><T>Replies</T></th>
                  </tr>
                </thead>
                <tbody>
                  {usage.byAgent.map((row, index) => (
                    <tr key={index}>
                      <td className="font-medium">{row.name ?? t('Deleted employee')}</td>
                      <td className="text-end tabular-nums">{row.requests.toLocaleString('en')}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        <Card>
          <CardHeader title="Plan" description={can(session.role, 'billing:manage') ? t('Switching takes effect immediately.') : t('Only an owner or a billing member can change the plan.')} />
          <div className="p-5">
            <PlanPicker plans={PLANS} current={session.plan} canManage={can(session.role, 'billing:manage')} mode={billing.mode} requested={billing.requestedPlan} />
          </div>
        </Card>

        {(invoices.length > 0 || billing.mode === 'invoice') && (
          <Card>
            <CardHeader title="Invoices" description="Issued by the platform operator. Open one to print it or to see how to pay." />
            {invoices.length === 0 ? (
              <EmptyState title="No invoices yet" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th><T>Number</T></th>
                    <th><T>Plan and period</T></th>
                    <th className="text-end"><T>Amount</T></th>
                    <th><T>Status</T></th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td className="whitespace-nowrap">
                        <Link href={`/app/usage/invoices/${invoice.id}`} className="font-medium text-brand hover:underline">
                          {invoice.number}
                        </Link>
                      </td>
                      <td className="text-sm">
                        {t(planOf(invoice.plan).name)}
                        <span className="block text-xs text-muted">
                          {formatDay(invoice.periodStart, locale)} – {formatDay(invoice.periodEnd, locale)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-end tabular-nums">{formatMoney(invoice.amountMinor, invoice.currency)}</td>
                      <td>{invoice.status === 'paid' ? <Badge tone="ok"><T>Paid</T></Badge> : invoice.status === 'void' ? <Badge><T>Cancelled</T></Badge> : <Badge tone="warn"><T>Unpaid</T></Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
