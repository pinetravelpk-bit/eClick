import { AccountSecurity, DataControls } from '@/components/account-security';
import { AvailabilitySettings } from '@/components/availability-settings';
import { OrgSettings } from '@/components/org-settings';
import { ChangePasswordForm } from '@/components/password-reset';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table } from '@/components/ui';
import { requireSession } from '@/lib/page-session';
import { formatDateTime, titleCase } from '@/lib/format';
import { listAudit } from '@/server/audit';
import { can } from '@/server/auth/rbac';
import { enabledChannels } from '@/server/channels';
import { getAvailabilitySettings } from '@/server/availability';
import { integrationCatalogue } from '@/server/integrations';
import { countLiveWidgets } from '@/server/widget';

export const metadata = { title: 'Settings' };

const STATUS = { active: { label: 'Active', tone: 'ok' }, available: { label: 'Available, not configured', tone: 'brand' }, not_built: { label: 'Not built', tone: 'neutral' } } as const;

export default async function SettingsPage() {
  const session = await requireSession('org:read');
  const canAudit = can(session.role, 'audit:read');
  const [integrations, audit] = [integrationCatalogue(await countLiveWidgets(session.orgId), await enabledChannels(session.orgId)), canAudit ? await listAudit(session.orgId, 100) : []];
  const availability = await getAvailabilitySettings(session.orgId);
  const zones = Intl.supportedValuesOf('timeZone');
  const timezones = zones.includes(session.timezone) ? zones : [session.timezone, ...zones];

  return (
    <>
      <PageHeader eyebrow="Organization" title="Settings" description="Organization details, what is connected, and a record of who changed what." />
      <div className="space-y-5">
        <Card>
          <CardHeader title="Organization" description={can(session.role, 'org:manage') ? undefined : 'Only an owner or admin can change these.'} />
          <OrgSettings name={session.orgName} timezone={session.timezone} timezones={timezones} canManage={can(session.role, 'org:manage')} />
        </Card>

        <Card>
          <CardHeader title="Opening hours and calendar" description="When appointments can be requested, and a link for your own calendar app." />
          <AvailabilitySettings openingHours={availability.openingHours} slotMinutes={availability.slotMinutes} timezone={session.timezone} canManage={can(session.role, 'org:manage')} hasCalendarLink={availability.hasCalendarLink} />
        </Card>

        <Card>
          <CardHeader title="Your password" description={`For ${session.email}. Changing it signs you out on your other devices.`} />
          <div className="p-5">
            <ChangePasswordForm />
          </div>
        </Card>

        <Card>
          <CardHeader title="Sign-in security" description="Confirm your email address and add a second step to sign-in." />
          <AccountSecurity />
        </Card>

        <Card>
          <CardHeader title="Models, channels and integrations" description="What is running in this installation, what could be switched on, and what has not been built. Paid services are never activated on their own." />
          <ul className="divide-y divide-line-soft">
            {integrations.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 px-5 py-3.5">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium">
                    {item.name} <span className="ml-1 text-xs font-normal text-muted">{item.category}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-muted">{item.note}</p>
                  <p className="mt-0.5 text-xs text-muted">Cost: {item.cost}</p>
                </div>
                <Badge tone={STATUS[item.status].tone} dot={item.status === 'active'}>
                  {STATUS[item.status].label}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>

        {canAudit && (
          <Card>
            <CardHeader title="Audit log" description="The latest 100 changes. Message text and contact details are not stored here." />
            {audit.length === 0 ? (
              <EmptyState title="Nothing recorded yet" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>Action</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap text-sm text-muted">{formatDateTime(entry.createdAt, session.timezone)}</td>
                      <td className="text-sm">{entry.actorName ?? (entry.actorType === 'agent' ? 'AI employee' : entry.actorType === 'system' ? 'System' : 'Removed user')}</td>
                      <td className="text-sm font-medium">{titleCase(entry.action)}</td>
                      <td className="text-sm text-muted">{entry.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}

        <Card>
          <CardHeader title="Your data" description="Take a copy of everything, or delete it." />
          <DataControls orgName={session.orgName} isOwner={session.role === 'owner'} />
        </Card>
      </div>
    </>
  );
}
