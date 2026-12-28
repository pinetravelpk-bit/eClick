import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminOrganization } from '@/components/admin-organization';
import { Badge, Card, CardHeader, PageHeader, Table } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { ROLE_LABELS, type Role } from '@/server/auth/rbac';
import { config } from '@/server/config';
import { ApiError } from '@/server/errors';
import { PLANS } from '@/server/plans';
import { getOrganizationForAdmin } from '@/server/platform';

export const metadata = { title: 'Organization' };

export default async function AdminOrganizationPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) notFound();
  const org = await getOrganizationForAdmin(orgId).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const stats = [
    { label: 'AI employees', value: `${org.counts.employees} of ${org.limits.employees}` },
    { label: 'AI replies this month', value: `${org.counts.repliesThisMonth.toLocaleString('en')} of ${org.limits.monthlyRequests.toLocaleString('en')}` },
    { label: 'Customer conversations, 30 days', value: org.counts.conversations30d.toLocaleString('en') },
    { label: 'Knowledge sources', value: org.counts.knowledgeSources.toLocaleString('en') },
  ];
  return (
    <>
      <p className="mb-3 text-sm">
        <Link href="/admin" className="font-medium text-brand hover:underline">
          ← All organizations
        </Link>
      </p>
      <PageHeader
        eyebrow={`Created ${formatDate(org.createdAt)} · ${org.timezone}`}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {org.name}
            {org.suspended && <Badge tone="danger">Suspended</Badge>}
          </span>
        }
        description="Counts only. This organization’s conversations, knowledge and customer records are not visible from here."
      />
      <dl className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-[14px] border border-line bg-surface p-4">
            <dt className="text-sm text-muted">{stat.label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>
      <AdminOrganization
        organization={{ id: org.id, name: org.name, plan: org.plan, planStatus: org.planStatus, paidUntil: org.paidUntil ? org.paidUntil.toISOString().slice(0, 10) : '', requestedPlan: org.requestedPlan, suspended: org.suspended, suspendedReason: org.suspendedReason }}
        invoices={org.invoices.map((invoice) => ({ ...invoice, periodStart: invoice.periodStart.toISOString(), periodEnd: invoice.periodEnd.toISOString(), paidAt: invoice.paidAt?.toISOString() ?? null, createdAt: invoice.createdAt.toISOString() }))}
        plans={PLANS}
        hasPaymentInstructions={Boolean(config.billingInstructions)}
      />
      <Card className="mt-5">
        <CardHeader title="Members" description="Who can sign in to this organization" />
        <Table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Two-step sign-in</th>
              <th>Joined</th>
            </tr>
          </thead>
          <tbody>
            {org.members.map((member) => (
              <tr key={member.email}>
                <td className="font-medium">{member.name}</td>
                <td className="break-all text-sm">{member.email}</td>
                <td>{ROLE_LABELS[member.role as Role] ?? member.role}</td>
                <td>{member.twoFactor ? 'On' : <span className="text-muted">Off</span>}</td>
                <td className="whitespace-nowrap text-sm text-muted">{formatDate(member.joinedAt)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
