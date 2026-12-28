import Link from 'next/link';
import { Badge, buttonClass, Card, CardHeader, EmptyState, Input, Notice, PageHeader, Table } from '@/components/ui';
import { formatDate, formatDay, formatMoney } from '@/lib/format';
import { planOf } from '@/server/plans';
import { listOrganizations, platformOverview } from '@/server/platform';

export const metadata = { title: 'Organizations' };

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? '').slice(0, 100);
  const [overview, organizations] = await Promise.all([platformOverview(), listOrganizations(q)]);
  const due = overview.invoicesDue.length ? overview.invoicesDue.map((row) => formatMoney(row.amountMinor, row.currency)).join(' + ') : 'Nothing';
  const tiles = [
    { label: 'Organizations', value: overview.organizations.toLocaleString('en'), note: `${overview.newOrganizations30d} new in the last 30 days` },
    { label: 'People', value: overview.users.toLocaleString('en'), note: 'Accounts across all organizations' },
    { label: 'AI replies this month', value: overview.aiRepliesThisMonth.toLocaleString('en'), note: `${overview.conversations30d.toLocaleString('en')} customer conversations in 30 days` },
    { label: 'Invoices unpaid', value: due, note: `${overview.invoicesDue.reduce((sum, row) => sum + row.count, 0)} invoices waiting` },
    { label: 'Need attention', value: (overview.suspended + overview.pastDue + overview.planRequests).toLocaleString('en'), note: `${overview.suspended} suspended · ${overview.pastDue} past due · ${overview.planRequests} plan requests` },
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
            <p className="text-sm text-muted">{tile.label}</p>
            <p className="mt-1 break-words text-2xl font-semibold tracking-tight tabular-nums" data-stat-value>
              {tile.value}
            </p>
            <p className="mt-1 text-xs text-muted">{tile.note}</p>
          </li>
        ))}
      </ul>

      <Card className="mt-5">
        <CardHeader
          title={q ? `Organizations matching “${q}”` : 'All organizations'}
          description={`${organizations.length}${organizations.length === 200 ? '+' : ''} shown, newest first`}
          action={
            <form action="/admin" className="flex gap-2" role="search">
              <label>
                <span className="sr-only">Search by organization name or owner email</span>
                <Input name="q" defaultValue={q} placeholder="Name or owner email" className="h-9 w-56" maxLength={100} />
              </label>
              <button type="submit" className={buttonClass('secondary', 'sm')}>
                Search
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
                <th>Organization</th>
                <th>Plan</th>
                <th>Paid until</th>
                <th className="text-right">Members</th>
                <th className="text-right">AI employees</th>
                <th className="text-right">Replies this month</th>
                <th>Created</th>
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
                      {org.suspended && <Badge tone="danger">Suspended</Badge>}
                      {org.planStatus !== 'active' && <Badge tone="warn">{org.planStatus === 'past_due' ? 'Past due' : 'Cancelled'}</Badge>}
                      {org.requestedPlan && <Badge tone="brand">Asked for {planOf(org.requestedPlan).name}</Badge>}
                      {org.invoicesDue > 0 && <Badge>{org.invoicesDue} unpaid</Badge>}
                    </p>
                  </td>
                  <td>{planOf(org.plan).name}</td>
                  <td className="whitespace-nowrap text-sm">{org.paidUntil ? formatDay(org.paidUntil) : <span className="text-muted">—</span>}</td>
                  <td className="text-right tabular-nums">{org.members}</td>
                  <td className="text-right tabular-nums">
                    {org.employees} <span className="text-xs text-muted">of {planOf(org.plan).employees}</span>
                  </td>
                  <td className="text-right tabular-nums">
                    {org.repliesThisMonth.toLocaleString('en')} <span className="text-xs text-muted">of {planOf(org.plan).monthlyRequests.toLocaleString('en')}</span>
                  </td>
                  <td className="whitespace-nowrap text-sm text-muted">{formatDate(org.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
