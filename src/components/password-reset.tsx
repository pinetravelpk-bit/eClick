'use client';

import { T, useT } from './i18n';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Button, buttonClass, Field, Input, Notice } from './ui';

type Delivery = 'smtp' | 'log' | 'none';

/** Step 1: ask for a link. The result text depends on how this server delivers email, never on whether the account exists. */
export function ForgotPasswordForm() {
  const t = useT();
  const { run, error, pending } = useAction();
  const [email, setEmail] = useState('');
  const [delivery, setDelivery] = useState<Delivery | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await run('submit', () => api<{ delivery: Delivery }>('POST', '/auth/password-reset/request', { email }));
    if (result) setDelivery(result.delivery);
  }

  if (delivery) {
    const [before, after = ''] = t('If an account exists for {email}, a reset link is on its way. It works once and expires in 60 minutes.').split('{email}');
    return (
      <div className="space-y-4" data-reset-result={delivery}>
        {delivery === 'smtp' && (
          <Notice tone="ok" title="Check your email">
            {before}<strong>{email}</strong>{after}
          </Notice>
        )}
        {delivery === 'log' && (
          <Notice tone="warn" title="Email is not set up on this server">
            No email was sent. This is a development setup: if the account exists, the reset link was printed in the server log.
          </Notice>
        )}
        {delivery === 'none' && (
          <Notice tone="warn" title="Email is not set up on this server">
            No reset link can be sent. Ask an owner or admin of your organization to create a reset link for you from the Team page.
          </Notice>
        )}
        <Link href="/login" className={buttonClass('secondary')}><T>Back to sign in</T></Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Notice tone="danger" title={error} />}
      <Field label="Email" hint="The address you sign in with.">
        <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" inputMode="email" required />
      </Field>
      <Button type="submit" size="lg" className="w-full" busy={pending === 'submit'}>
        <T>Send reset link</T>
      </Button>
      <p className="text-center text-sm text-muted">
        {t('Remembered it?')} <Link href="/login" className="font-medium text-brand hover:underline"><T>Sign in</T></Link>
      </p>
    </form>
  );
}

/** Step 2: choose the new password with a valid link. */
export function ResetPasswordForm({ token }: { token: string }) {
  const { run, error, pending } = useAction();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== repeat) return setMismatch(true);
    setMismatch(false);
    const ok = await run('submit', async () => {
      await api('POST', `/auth/password-reset/confirm/${token}`, { password });
      return true;
    });
    if (ok) setDone(true);
  }

  if (done) {
    return (
      <div className="space-y-4" data-reset-done>
        <Notice tone="ok" title="Your password has been changed">
          You have been signed out everywhere. Sign in with the new password.
        </Notice>
        <Link href="/login" className={buttonClass('primary')}><T>Sign in</T></Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Notice tone="danger" title={error} />}
      {mismatch && <Notice tone="danger" title="The two passwords are not the same." />}
      <Field label="New password" hint="At least 10 characters.">
        <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="Repeat new password">
        <Input type="password" value={repeat} onChange={(event) => setRepeat(event.target.value)} autoComplete="new-password" required minLength={10} />
      </Field>
      <Button type="submit" size="lg" className="w-full" busy={pending === 'submit'}>
        <T>Change password</T>
      </Button>
    </form>
  );
}

/** Signed-in change, shown in Settings. */
export function ChangePasswordForm() {
  const { run, error, pending } = useAction();
  const [values, setValues] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => {
    setDone(false);
    setValues((current) => ({ ...current, [key]: event.target.value }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (values.newPassword !== values.repeat) return setMismatch(true);
    setMismatch(false);
    const ok = await run('submit', async () => {
      await api('POST', '/me/password', { currentPassword: values.currentPassword, newPassword: values.newPassword });
      return true;
    });
    if (ok) {
      setValues({ currentPassword: '', newPassword: '', repeat: '' });
      setDone(true);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4" noValidate data-change-password>
      {error && <Notice tone="danger" title={error} />}
      {mismatch && <Notice tone="danger" title="The two new passwords are not the same." />}
      {done && <Notice tone="ok" title="Password changed. Your other devices have been signed out." />}
      <Field label="Current password">
        <Input type="password" value={values.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" required />
      </Field>
      <Field label="New password" hint="At least 10 characters.">
        <Input type="password" value={values.newPassword} onChange={set('newPassword')} autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="Repeat new password">
        <Input type="password" value={values.repeat} onChange={set('repeat')} autoComplete="new-password" required minLength={10} />
      </Field>
      <Button type="submit" busy={pending === 'submit'}><T>Change password</T></Button>
    </form>
  );
}
