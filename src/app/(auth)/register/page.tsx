import { T } from '@/components/i18n';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { getPageSession } from '@/lib/page-session';

export const metadata: Metadata = { title: 'Create a workspace' };

export default async function RegisterPage() {
  if (await getPageSession()) redirect('/app');
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight"><T>Create a workspace</T></h1>
      <p className="mb-6 mt-2 text-muted"><T>You become the owner of a new organization. No card is needed and nothing is charged.</T></p>
      <AuthForm mode="register" />
    </>
  );
}
