import { T } from '@/components/i18n';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthForm } from '@/components/auth-form';
import { buttonClass, Notice } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { ROLE_LABELS, type Role } from '@/server/auth/rbac';
import { describeInvitation } from '@/server/orgs';

export const metadata: Metadata = { title: 'Join a workspace' };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invitation = await describeInvitation(token).catch(() => null);
  if (!invitation) {
    return (
      <>
        <h1 className="text-3xl font-semibold tracking-tight"><T>This invitation is no longer valid</T></h1>
        <Notice tone="warn" className="my-6" title="The link has expired, been used or been withdrawn.">
          Ask the person who invited you to send a new link.
        </Notice>
        <Link href="/login" className={buttonClass('secondary')}><T>Go to sign in</T></Link>
      </>
    );
  }
  const t = await getT();
  const [before, after = ''] = t('You have been invited as {role}.').split('{role}');
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">{t('Join {organization}', { organization: invitation.organization })}</h1>
      <p className="mb-6 mt-2 text-muted">
        {before}<strong className="text-ink">{t(ROLE_LABELS[invitation.role as Role] ?? invitation.role)}</strong>{after}
      </p>
      <AuthForm mode="invite" token={token} email={invitation.email} organization={invitation.organization} role={invitation.role} hasAccount={invitation.hasAccount} />
    </>
  );
}
