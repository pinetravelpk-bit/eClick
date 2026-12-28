import { and, eq, sql } from 'drizzle-orm';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Shell, type NavKey } from '@/components/shell';
import { Notice } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { can, ROLE_LABELS, type Permission } from '@/server/auth/rbac';
import { config } from '@/server/config';
import { getDb, schema } from '@/server/db/client';
import { listMyOrganizations } from '@/server/orgs';

export const metadata: Metadata = { title: { default: 'Dashboard', template: '%s · Workforce AI' }, robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const NAV_PERMISSIONS: Record<NavKey, Permission> = {
  overview: 'org:read',
  employees: 'agents:read',
  marketplace: 'agents:read',
  knowledge: 'knowledge:read',
  conversations: 'conversations:read',
  tasks: 'tasks:read',
  leads: 'crm:read',
  appointments: 'appointments:read',
  workflows: 'workflows:read',
  analytics: 'analytics:read',
  channels: 'messages:send',
  usage: 'usage:read',
  team: 'members:read',
  settings: 'org:read',
};

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const allowed = (Object.keys(NAV_PERMISSIONS) as NavKey[]).filter((key) => can(session.role, NAV_PERMISSIONS[key]));
  const count = async (table: typeof schema.tasks | typeof schema.conversations, status: string) => {
    const [row] = await getDb()
      .select({ n: sql<number>`count(*)` })
      .from(table)
      .where(and(eq(table.orgId, session.orgId), eq(table.status, status)));
    return Number(row.n);
  };
  const [organizations, awaiting, handovers] = await Promise.all([
    listMyOrganizations(session.userId),
    can(session.role, 'tasks:read') ? count(schema.tasks, 'awaiting_approval') : 0,
    can(session.role, 'conversations:read') ? count(schema.conversations, 'human') : 0,
  ]);

  const suspendedReason = session.suspended
    ? ((await getDb().select({ reason: schema.organizations.suspendedReason }).from(schema.organizations).where(eq(schema.organizations.id, session.orgId)).limit(1))[0]?.reason ?? '')
    : '';
  const t = await getT();
  const [beforeLink, afterLink = ''] = t(
    'Nothing has been deleted. While it is suspended, AI employees do not answer, the website chat is off and the screens of this workspace cannot be used. An owner can still {link}. Contact the platform operator to have it reactivated.',
  ).split('{link}');

  return (
    <Shell
      allowed={session.suspended ? [] : allowed}
      platformAdmin={session.platformAdmin}
      badges={{ tasks: awaiting, conversations: handovers }}
      user={{ name: session.userName, email: session.email, roleLabel: ROLE_LABELS[session.role] }}
      organization={{ id: session.orgId, name: session.orgName }}
      organizations={organizations.map(({ id, name }) => ({ id, name }))}
      aiMode={config.aiProvider}
    >
      {session.suspended ? (
        <div className="mx-auto max-w-2xl py-10">
          <Notice tone="danger" title="This organization has been suspended by the platform operator">
            <p>{suspendedReason ? t('Reason given: {reason}', { reason: suspendedReason }) : t('No reason was given.')}</p>
            <p className="mt-2">
              {beforeLink}
              <a href="/api/v1/organizations/current/export" className="font-medium underline">
                {t('download the organization’s data')}
              </a>
              {afterLink}
            </p>
          </Notice>
        </div>
      ) : (
        children
      )}
    </Shell>
  );
}
