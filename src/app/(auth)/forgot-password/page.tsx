import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/password-reset';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Forgot your password?</h1>
      <p className="mb-6 mt-2 text-muted">Enter your email and we will send a link to choose a new one.</p>
      <ForgotPasswordForm />
    </>
  );
}
