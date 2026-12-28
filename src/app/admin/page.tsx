import { T } from '@/components/i18n';
import Link from 'next/link';
import { Badge, buttonClass, Card, CardHeader, EmptyState, Input, Notice, PageHeader, Table } from '@/components/ui';
import { formatDate, formatDay, formatMoney } from '@/lib/format';
import { getLocale, getT } from '@/lib/i18n-server';
import { planOf } from '@/server/plans';
import { listOrganizations, platformOverview } from '@/server/platform';

export const metadata = { title: 'Organizations' };

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? '').slice(0, 100);
  const t = await getT();
  const locale = await getLocale();
  const [overview, organizations] = await Promise.all([platformOverview(), listOrganizations(q)]);
  const due = overview.invoicesDue.length ? overview.invoicesDue.map((row) => formatMoney(row.amountMinor, row.currency)).join(' + ') : t('Nothing');
  const tiles = [
    { label: 'Organizations', value: overview.organizations.toLocaleString('en'), note: t('{n} new in the last 30 days', { n: overview.newOrganizations30d }) },
    { label: 'People', value: overview.users.toLocaleString('en'), note: t('Accounts across all organizations') },
    { label: 'AI replies this month', value: overview.aiRepliesThisMonth.toLocaleString('en'), note: t('{n} customer conversations in 30 days', { n: overview.conversations30d.toLocaleString('en') }) },
    { label: 'Invoices unpaid', value: due, note: t('{n} invoices waiting', { n: overview.invoicesDue.reduce((sum, row) => sum + row.count, 0) }) },
    { label: 'Need attention', value: (overview.suspended + overview.pastDue + overview.planRequests).toLocaleString('en'), note: t('{suspended} suspended · {pastDue} past due · {requests} plan requests', { suspended: overview.suspended, pastDue: overview.pastDue, requests: overview.planRequests }) },
  ];
  return (
    <>
      <PageHeader eyebrow="Whole installation" title="Organizations" description="Plans, payments and status for every organization. Their conversations, knowledge and customer records are not shown here." />
      {overview.billingMode === 'simulation' && (
        <Notice tone="info" title="Organizations can switch plan themselves, free of charge" className="mb-5">
          That is the default. Set BILLING_MODE=invoice on the server to make plan changes yours: organizations then ask for a plan and you set it after payment.
        </Notice>
      )}
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <li key={tile.label} className="rounded-[14px] border border-line bg-surface p-4" data-stat={tile.label}>
            <p className="text-sm text-muted">{t(tile.label)}</p>
            <p className="mt-1 break-words text-2xl font-semibold tracking-tight tabular-nums" data-stat-value>
              {tile.value}
            </p>
            <p className="mt-1 text-xs text-muted">{tile.note}</p>
          </li>
        ))}
      </ul>

      <Card className="mt-5">
        <CardHeader
          title={q ? t('Organizations matching “{q}”', { q }) : t('All organizations')}
          description={t('{n} shown, newest first', { n: `${organizations.length}${organizations.length === 200 ? '+' : ''}` })}
          action={
            <form action="/admin" className="flex gap-2" role="search">
              <label>
                <span className="sr-only"><T>Search by organization name or owner email</T></span>
                <Input name="q" defaultValue={q} placeholder="Name or owner email" className="h-9 w-56" maxLength={100} />
              </label>
              <button type="submit" className={buttonClass('secondary', 'sm')}>
                <T>Search</T>
              </button>
            </form>
          }
        />
        {organizations.length === 0 ? (
          <EmptyState title="No organization matches" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th><T>Organization</T></th>
                <th><T>Plan</T></th>
                <th><T>Paid until</T></th>
                <th className="text-end"><T>Members</T></th>
                <th className="text-end"><T>AI employees</T></th>
                <th className="text-end"><T>Replies this month</T></th>
                <th><T>Created</T></th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((org) => (
                <tr key={org.id}>
                  <td>
                    <Link href={`/admin/organizations/${org.id}`} className="font-medium text-brand hover:underline">
                      {org.name}
                    </Link>
                    <p className="mt-1 flex flex-wrap gap-1">
                      {org.suspended && <Badge tone="danger"><T>Suspended</T></Badge>}
                      {org.planStatus !== 'active' && <Badge tone="warn">{org.planStatus === 'past_due' ? t('Past due') : t('Cancelled')}</Badge>}
                      {org.requestedPlan && <Badge tone="brand">{t('Asked for {plan}', { plan: t(planOf(org.requestedPlan).name) })}</Badge>}
                      {org.invoicesDue > 0 && <Badge>{t('{n} unpaid', { n: org.invoicesDue })}</Badge>}
                    </p>
                  </td>
                  <td>{t(planOf(org.plan).name)}</td>
                  <td className="whitespace-nowrap text-sm">{org.paidUntil ? formatDay(org.paidUntil, locale) : <span className="text-muted">—</span>}</td>
                  <td className="text-end tabular-nums">{org.members}</td>
                  <td className="text-end tabular-nums">
                    {org.employees} <span className="text-xs text-muted">{t('of {n}', { n: planOf(org.plan).employees })}</span>
                  </td>
                  <td className="text-end tabular-nums">
                    {org.repliesThisMonth.toLocaleString('en')} <span className="text-xs text-muted">{t('of {n}', { n: planOf(org.plan).monthlyRequests.toLocaleString('en') })}</span>
                  </td>
                  <td className="whitespace-nowrap text-sm text-muted">{formatDate(org.createdAt, locale)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
