import type { Metadata } from 'next';
import { ConfirmEmail } from '@/components/account-security';

export const metadata: Metadata = { title: 'Confirm your email', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Confirm your email address</h1>
      <p className="mb-6 mt-2 text-muted">One click confirms that this address belongs to you.</p>
      <ConfirmEmail token={token} />
    </>
  );
}
