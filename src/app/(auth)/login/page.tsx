import { T } from '@/components/i18n';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { getPageSession } from '@/lib/page-session';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage() {
  if (await getPageSession()) redirect('/app');
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight"><T>Sign in</T></h1>
      <p className="mb-6 mt-2 text-muted"><T>Welcome back. Enter your details to open your workspace.</T></p>
      <AuthForm mode="login" />
    </>
  );
}
