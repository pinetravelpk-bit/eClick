import { T } from '@/components/i18n';
import { AccountSecurity, DataControls } from '@/components/account-security';
import { AvailabilitySettings } from '@/components/availability-settings';
import { OrgSettings } from '@/components/org-settings';
import { ChangePasswordForm } from '@/components/password-reset';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Table } from '@/components/ui';
import type { Translate } from '@/lib/i18n';
import { getLocale, getT } from '@/lib/i18n-server';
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

// Audit details the server writes as fixed words (a role, a plan, a stage…), not names or other stored text.
const FIXED_DETAILS = new Set(['lead.created', 'lead.stage_changed', 'calendar.link_created', 'calendar.link_removed', 'organization.opening_hours_updated', 'member.removed', 'member.reset_link_created', 'member.deleted_own_account', 'invitation.created', 'invitation.accepted', 'billing.plan_simulated', 'billing.plan_requested']);

const NOTE_OPENINGS = ['Connected for this organization.', 'Not connected. An owner or admin connects it under Channels with the organization’s own account.', 'Not switched on for any employee.'];

/** Some notes in the catalogue are put together from a first sentence that varies and a fixed rest: each part is looked up on its own. */
function integrationNote(t: Translate, note: string) {
  const model = /^Using model "(.+)"\.$/.exec(note);
  if (model) return t('Using model "{model}".', { model: model[1] });
  const live = /^On for (\d+) employees?\. (.+)$/.exec(note);
  if (live) return `${t(live[1] === '1' ? 'On for {n} employee.' : 'On for {n} employees.', { n: live[1] })} ${t(live[2])}`;
  const opening = NOTE_OPENINGS.find((text) => note.startsWith(`${text} `));
  return opening ? `${t(opening)} ${t(note.slice(opening.length + 1))}` : t(note);
}

export default async function SettingsPage() {
  const session = await requireSession('org:read');
  const t = await getT();
  const locale = await getLocale();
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
          <CardHeader title="Organization" description={can(session.role, 'org:manage') ? undefined : t('Only an owner or admin can change these.')} />
          <OrgSettings name={session.orgName} timezone={session.timezone} timezones={timezones} canManage={can(session.role, 'org:manage')} />
        </Card>

        <Card>
          <CardHeader title="Opening hours and calendar" description="When appointments can be requested, and a link for your own calendar app." />
          <AvailabilitySettings openingHours={availability.openingHours} slotMinutes={availability.slotMinutes} timezone={session.timezone} canManage={can(session.role, 'org:manage')} hasCalendarLink={availability.hasCalendarLink} />
        </Card>

        <Card>
          <CardHeader title="Your password" description={t('For {email}. Changing it signs you out on your other devices.', { email: session.email })} />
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
                    {t(item.name)} <span className="ms-1 text-xs font-normal text-muted">{t(item.category)}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-muted">{integrationNote(t, item.note)}</p>
                  <p className="mt-0.5 text-xs text-muted">{t('Cost: {cost}', { cost: t(item.cost) })}</p>
                </div>
                <Badge tone={STATUS[item.status].tone} dot={item.status === 'active'}>
                  {t(STATUS[item.status].label)}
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
                    <th><T>When</T></th>
                    <th><T>Who</T></th>
                    <th><T>Action</T></th>
                    <th><T>Detail</T></th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap text-sm text-muted">{formatDateTime(entry.createdAt, session.timezone, locale)}</td>
                      <td className="text-sm">{entry.actorName ?? (entry.actorType === 'agent' ? t('AI employee') : entry.actorType === 'system' ? t('System') : t('Removed user'))}</td>
                      <td className="text-sm font-medium">{t(titleCase(entry.action))}</td>
                      <td className="text-sm text-muted">{FIXED_DETAILS.has(entry.action) ? t(entry.summary) : entry.summary}</td>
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
