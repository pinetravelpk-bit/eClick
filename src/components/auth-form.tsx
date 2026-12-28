'use client';

import { T, useT } from './i18n';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, ApiClientError } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Button, Field, Input, Notice } from './ui';

type Props =
  | { mode: 'login' }
  | { mode: 'register' }
  | { mode: 'invite'; token: string; email: string; organization: string; role: string; hasAccount: boolean };

export function AuthForm(props: Props) {
  const t = useT();
  const { run, error, pending } = useAction();
  const [values, setValues] = useState({ name: '', organization: '', email: props.mode === 'invite' ? props.email : '', password: '' });
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [key]: event.target.value }));

  // Two-step sign-in: after a correct password the server hands back a short-lived token and waits for a code.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    const done = await run('code', async () => {
      try {
        await api('POST', '/auth/login/two-factor', { challenge, code });
        return true;
      } catch (caught) {
        // An expired attempt cannot be retried with another code: go back to the password step.
        if (caught instanceof ApiClientError && caught.code === 'challenge_expired') setChallenge(null);
        throw caught;
      }
    });
    if (done) window.location.assign('/app');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await run('submit', async () => {
      if (props.mode === 'login') {
        const result = await api<{ twoFactor: boolean; challenge?: string }>('POST', '/auth/login', { email: values.email, password: values.password });
        if (result.twoFactor && result.challenge) {
          setChallenge(result.challenge);
          setCode('');
          return false;
        }
      } else if (props.mode === 'register') await api('POST', '/auth/register', values);
      else await api('POST', `/invitations/accept/${props.token}`, { name: values.name || undefined, password: values.password });
      return true;
    });
    // A full navigation makes the server render the dashboard with the new session cookie.
    if (done) window.location.assign('/app');
  }

  const needsName = props.mode === 'register' || (props.mode === 'invite' && !props.hasAccount);
  const newPassword = props.mode === 'register' || (props.mode === 'invite' && !props.hasAccount);

  if (challenge) {
    return (
      <form onSubmit={submitCode} className="space-y-4" noValidate data-step="two-factor">
        {error && <Notice tone="danger" title={error} />}
        <Field label="Code from your authenticator app" hint="Six digits. If you lost your phone, enter one of your recovery codes instead.">
          <Input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" inputMode="text" autoFocus required maxLength={20} className="font-mono tracking-widest" />
        </Field>
        <Button type="submit" size="lg" className="w-full" busy={pending === 'code'}>
          <T>Verify and sign in</T>
        </Button>
        <p className="text-center text-sm">
          <button type="button" className="font-medium text-brand hover:underline" onClick={() => setChallenge(null)}>
            <T>Use a different account</T>
          </button>
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && <Notice tone="danger" title={error} />}
      {needsName && (
        <Field label="Your name">
          <Input value={values.name} onChange={set('name')} autoComplete="name" required maxLength={120} />
        </Field>
      )}
      {props.mode === 'register' && (
        <Field label="Organization name" hint="The business this workspace is for. You can change it later.">
          <Input value={values.organization} onChange={set('organization')} autoComplete="organization" required maxLength={120} />
        </Field>
      )}
      <Field label="Email">
        <Input type="email" value={values.email} onChange={set('email')} autoComplete="email" required disabled={props.mode === 'invite'} inputMode="email" />
      </Field>
      <Field
        label="Password"
        hint={newPassword ? t('At least 10 characters.') : props.mode === 'invite' ? t('You already have an account. Enter its password to join.') : undefined}
      >
        <Input type="password" value={values.password} onChange={set('password')} autoComplete={newPassword ? 'new-password' : 'current-password'} required minLength={newPassword ? 10 : 1} />
      </Field>
      <Button type="submit" size="lg" className="w-full" busy={pending === 'submit'}>
        {props.mode === 'login' ? t('Sign in') : props.mode === 'register' ? t('Create workspace') : t('Join {organization}', { organization: props.organization })}
      </Button>
      {props.mode === 'login' && (
        <p className="text-center text-sm">
          <Link href="/forgot-password" className="font-medium text-brand hover:underline"><T>Forgot your password?</T></Link>
        </p>
      )}
      {props.mode === 'login' && (
        <p className="text-center text-sm text-muted">
          <T>New here?</T> <Link href="/register" className="font-medium text-brand hover:underline"><T>Create a workspace</T></Link>
        </p>
      )}
      {props.mode === 'register' && (
        <p className="text-center text-sm text-muted">
          <T>Already have an account?</T> <Link href="/login" className="font-medium text-brand hover:underline"><T>Sign in</T></Link>
        </p>
      )}
    </form>
  );
}
