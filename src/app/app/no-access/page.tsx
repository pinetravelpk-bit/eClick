import { T } from '@/components/i18n';
import Link from 'next/link';
import { buttonClass, Card, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { ROLE_LABELS } from '@/server/auth/rbac';

export default async function NoAccessPage() {
  const session = await requireSession();
  const t = await getT();
  return (
    <Card>
      <EmptyState title="Your role does not include this page" action={<Link href="/app" className={buttonClass('secondary')}><T>Back to overview</T></Link>}>
        {t('You are signed in as {role}. Ask an owner or admin of {organization} if you need access.', { role: t(ROLE_LABELS[session.role]), organization: session.orgName })}
      </EmptyState>
    </Card>
  );
}
