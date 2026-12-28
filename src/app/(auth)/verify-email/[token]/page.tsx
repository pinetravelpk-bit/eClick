import { T } from '@/components/i18n';
import type { Metadata } from 'next';
import { ConfirmEmail } from '@/components/account-security';

export const metadata: Metadata = { title: 'Confirm your email', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight"><T>Confirm your email address</T></h1>
      <p className="mb-6 mt-2 text-muted"><T>One click confirms that this address belongs to you.</T></p>
      <ConfirmEmail token={token} />
    </>
  );
}
