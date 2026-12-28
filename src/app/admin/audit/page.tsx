import Link from 'next/link';
import { Card, EmptyState, PageHeader, Table } from '@/components/ui';
import { formatDateTime, titleCase } from '@/lib/format';
import { listPlatformAudit } from '@/server/platform';

export const metadata = { title: 'Activity log' };

export default async function AdminAuditPage() {
  const entries = await listPlatformAudit();
  return (
    <>
      <PageHeader eyebrow="Whole installation" title="Activity log" description="Everything platform administrators did, newest first. Each organization also sees the entries about itself in its own audit log." />
      <Card>
        {entries.length === 0 ? (
          <EmptyState title="Nothing has been done yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>When (UTC)</th>
                <th>Who</th>
                <th>What</th>
                <th>Organization</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap text-sm text-muted">{formatDateTime(entry.createdAt, 'UTC')}</td>
                  <td className="text-sm">{entry.actorName ?? 'Command line'}</td>
                  <td className="text-sm font-medium">{titleCase(entry.action.replace('.', ': '))}</td>
                  <td className="text-sm">
                    {entry.orgId && entry.organization ? (
                      <Link href={`/admin/organizations/${entry.orgId}`} className="text-brand hover:underline">
                        {entry.organization}
                      </Link>
                    ) : (
                      <span className="text-muted">{entry.orgId ? 'Deleted organization' : '—'}</span>
                    )}
                  </td>
                  <td className="max-w-sm text-sm text-muted">{entry.summary}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
