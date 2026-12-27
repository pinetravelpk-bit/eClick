import type { Metadata } from 'next';
import Link from 'next/link';
import { ResetPasswordForm } from '@/components/password-reset';
import { buttonClass, Notice } from '@/components/ui';
import { describeReset } from '@/server/auth/reset';

// The address contains a one-time secret: keep it out of search engines and out of the Referer header.
export const metadata: Metadata = { title: 'Choose a new password', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { valid } = await describeReset(token).catch(() => ({ valid: false }));
  if (!valid) {
    return (
      <>
        <h1 className="text-3xl font-semibold tracking-tight">This reset link is no longer valid</h1>
        <Notice tone="warn" className="my-6" title="The link has expired or has already been used.">
          Reset links work once and last 60 minutes. Request a new one.
        </Notice>
        <Link href="/forgot-password" className={buttonClass('secondary')}>Request a new link</Link>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mb-6 mt-2 text-muted">After this you will be signed out everywhere and can sign in with the new password.</p>
      <ResetPasswordForm token={token} />
    </>
  );
}
