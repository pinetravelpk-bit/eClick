'use client';

import { T, useT } from './i18n';
import { Check, Copy, Download, KeyRound, MailCheck, MailWarning, MonitorSmartphone, ShieldCheck, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Badge, Button, buttonClass, Field, Input, Notice, Spinner } from './ui';

type Delivery = 'smtp' | 'log' | 'none';
type Status = {
  email: string;
  emailVerified: boolean;
  emailDelivery: Delivery;
  twoFactor: boolean;
  twoFactorAvailable: boolean;
  recoveryCodesLeft: number;
  activeSessions: number;
};

/** The page an emailed confirmation link opens. A click is needed, so a mail scanner that opens links cannot confirm it. */
export function ConfirmEmail({ token }: { token: string }) {
  const { run, error, pending } = useAction();
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="space-y-4" data-verified="true">
        <Notice tone="ok" title="Your email address is confirmed" />
        <Link href="/app" className={buttonClass('primary')}><T>Go to the dashboard</T></Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {error && <Notice tone="danger" title={error} />}
      <Button size="lg" busy={pending === 'confirm'} onClick={async () => (await run('confirm', () => api('POST', `/auth/verify-email/${token}`))) && setDone(true)}>
        <T>Confirm my email</T>
      </Button>
    </div>
  );
}

function Row({ icon, title, status, children }: { icon: ReactNode; title: string; status: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:gap-5">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-dark" aria-hidden="true">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-ink"><T>{title}</T></h3>
          {status}
        </div>
        <div className="mt-1.5 space-y-3 text-sm text-muted">{children}</div>
      </div>
    </section>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <div className="rounded-xl border border-warn/30 bg-warn-soft p-4" data-recovery-codes>
      <p className="font-semibold text-ink"><T>Save these recovery codes now</T></p>
      <p className="mt-1 text-sm text-ink-soft"><T>Each code signs you in once if you lose your phone. They are shown only this one time.</T></p>
      <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm text-ink sm:grid-cols-3">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(text).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? t('Copied') : t('Copy')}
        </Button>
        <a className={buttonClass('secondary', 'sm')} href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Workforce AI recovery codes\n\n${text}\n`)}`} download="workforce-ai-recovery-codes.txt">
          <Download size={15} /> {t('Download')}
        </a>
        <Button size="sm" onClick={onDone}>
          <T>I saved them</T>
        </Button>
      </div>
    </div>
  );
}

export function AccountSecurity() {
  const t = useT();
  const { run, error, pending, setError } = useAction();
  const [status, setStatus] = useState<Status | null>(null);
  const [sent, setSent] = useState<Delivery | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [ask, setAsk] = useState<'disable' | 'codes' | null>(null);
  const [password, setPassword] = useState('');
  const [ended, setEnded] = useState<number | null>(null);

  const load = () => api<Status>('GET', '/me/security').then(setStatus).catch((caught) => setError(caught instanceof Error ? caught.message : t('Could not load')));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!status) {
    return (
      <div className="flex items-center gap-2 p-5 text-sm text-muted">
        {error ? <Notice tone="danger" title={error} /> : <><Spinner /> {t('Loading…')}</>}
      </div>
    );
  }

  async function enable(event: FormEvent) {
    event.preventDefault();
    const result = await run('enable', () => api<{ recoveryCodes: string[] }>('POST', '/me/two-factor/enable', { code }));
    if (result) {
      setCodes(result.recoveryCodes);
      setSetup(null);
      setCode('');
      void load();
    }
  }

  async function confirmPassword(event: FormEvent) {
    event.preventDefault();
    if (ask === 'disable') {
      if (await run('password', () => api('POST', '/me/two-factor/disable', { password }))) {
        setAsk(null);
        setPassword('');
        void load();
      }
    } else if (ask === 'codes') {
      const result = await run('password', () => api<{ recoveryCodes: string[] }>('POST', '/me/two-factor/recovery-codes', { password }));
      if (result) {
        setCodes(result.recoveryCodes);
        setAsk(null);
        setPassword('');
        void load();
      }
    }
  }

  return (
    <div className="divide-y divide-line-soft" data-account-security>
      {error && (
        <div className="p-5">
          <Notice tone="danger" title={error} />
        </div>
      )}

      <Row
        icon={status.emailVerified ? <MailCheck size={20} /> : <MailWarning size={20} />}
        title="Email address"
        status={status.emailVerified ? <Badge tone="ok" dot><T>Confirmed</T></Badge> : <Badge tone="warn" dot><T>Not confirmed</T></Badge>}
      >
        <p>
          <strong className="text-ink">{status.email}</strong>{' '}
          {status.emailVerified ? t('is confirmed as yours.') : t('has not been confirmed yet.')}
        </p>
        {!status.emailVerified && status.emailDelivery === 'none' && (
          <Notice tone="warn" title="This server cannot send email">
            No confirmation link can be sent until the person who runs the server sets up a mail server.
          </Notice>
        )}
        {!status.emailVerified && status.emailDelivery !== 'none' && !sent && (
          <Button variant="secondary" size="sm" busy={pending === 'verify'} onClick={async () => { const result = await run('verify', () => api<{ delivery: Delivery }>('POST', '/me/verify-email')); if (result) setSent(result.delivery); }}>
            <T>Send confirmation link</T>
          </Button>
        )}
        {sent === 'smtp' && <Notice tone="ok" title="Check your email">The link works once and expires in 48 hours.</Notice>}
        {sent === 'log' && <Notice tone="warn" title="Email is not set up on this server">No email was sent. This is a development setup: the link was printed in the server log.</Notice>}
      </Row>

      <Row
        icon={status.twoFactor ? <ShieldCheck size={20} /> : <ShieldOff size={20} />}
        title="Two-step sign-in"
        status={status.twoFactor ? <Badge tone="ok" dot><T>On</T></Badge> : <Badge tone="neutral"><T>Off</T></Badge>}
      >
        <p><T>After your password, sign-in also asks for a six-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy and others — all free).</T></p>
        {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}
        {!status.twoFactor && !status.twoFactorAvailable && (
          <Notice tone="warn" title="Not available on this server">The person who runs the server has to set APP_SECRET before two-step sign-in can be used.</Notice>
        )}
        {!status.twoFactor && status.twoFactorAvailable && !setup && (
          <Button variant="secondary" size="sm" busy={pending === 'setup'} onClick={async () => { const result = await run('setup', () => api<{ secret: string; qrSvg: string }>('POST', '/me/two-factor/setup')); if (result) setSetup(result); }}>
            <KeyRound size={15} /> {t('Set up two-step sign-in')}
          </Button>
        )}
        {setup && (
          <form onSubmit={enable} className="rounded-xl border border-line bg-paper p-4" data-two-factor-setup>
            <ol className="list-decimal space-y-3 ps-5 text-ink-soft">
              <li>
                {t('Open your authenticator app and scan this code.')}
                <div className="mt-2 inline-block rounded-lg border border-line bg-white p-2" dangerouslySetInnerHTML={{ __html: setup.qrSvg }} aria-label={t('QR code for your authenticator app')} role="img" />
                <p className="mt-2">
                  {t('Cannot scan? Type this key into the app:')} <code className="break-all rounded bg-white px-1.5 py-0.5 font-mono text-[13px] text-ink" data-totp-secret>{setup.secret}</code>
                </p>
              </li>
              <li>
                {t('Enter the six-digit code the app shows.')}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} required aria-label="Six-digit code" className="w-40 font-mono tracking-widest" />
                  <Button type="submit" busy={pending === 'enable'}><T>Turn on</T></Button>
                  <Button variant="ghost" onClick={() => setSetup(null)}><T>Cancel</T></Button>
                </div>
              </li>
            </ol>
          </form>
        )}
        {status.twoFactor && !ask && (
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('{n} recovery codes left.', { n: status.recoveryCodesLeft })}</span>
            <Button variant="secondary" size="sm" onClick={() => setAsk('codes')}><T>New recovery codes</T></Button>
            <Button variant="danger" size="sm" onClick={() => setAsk('disable')}><T>Turn off</T></Button>
          </div>
        )}
        {ask && (
          <form onSubmit={confirmPassword} className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-paper p-4">
            <Field label={ask === 'disable' ? t('Your password, to turn two-step sign-in off') : t('Your password, to replace your recovery codes')} className="min-w-56 flex-1">
              <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </Field>
            <Button type="submit" variant={ask === 'disable' ? 'danger' : 'primary'} busy={pending === 'password'}><T>Confirm</T></Button>
            <Button variant="ghost" onClick={() => { setAsk(null); setPassword(''); }}><T>Cancel</T></Button>
          </form>
        )}
      </Row>

      <Row icon={<MonitorSmartphone size={20} />} title="Signed-in devices" status={<Badge tone="neutral">{t('{n} active', { n: status.activeSessions })}</Badge>}>
        <p>
          {status.activeSessions === 1
            ? t('You are signed in on this device only. Sessions end on their own after 7 days.')
            : t('You are signed in on {n} devices or browsers. Sessions end on their own after 7 days.', { n: status.activeSessions })}
        </p>
        {ended !== null && <Notice tone="ok" title={ended === 0 ? t('No other device was signed in') : ended === 1 ? t('Signed out on {n} other device', { n: ended }) : t('Signed out on {n} other devices', { n: ended })} />}
        {status.activeSessions > 1 && (
          <Button variant="secondary" size="sm" busy={pending === 'sessions'} onClick={async () => { const result = await run('sessions', () => api<{ ended: number }>('POST', '/me/sessions/sign-out-others')); if (result) { setEnded(result.ended); void load(); } }}>
            <T>Sign out everywhere else</T>
          </Button>
        )}
      </Row>
    </div>
  );
}

/** Download everything, delete the organization, delete the account. */
export function DataControls({ orgName, isOwner }: { orgName: string; isOwner: boolean }) {
  const t = useT();
  const { run, error, pending } = useAction();
  const [mode, setMode] = useState<'org' | 'account' | null>(null);
  const [password, setPassword] = useState('');
  const [confirmName, setConfirmName] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await run('delete', () => (mode === 'org' ? api('DELETE', '/organizations/current', { password, confirmName }) : api('DELETE', '/me', { password })));
    if (done) window.location.assign('/');
  }

  return (
    <div className="divide-y divide-line-soft" data-data-controls>
      {isOwner && (
        <section className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0 max-w-xl">
            <h3 className="font-semibold"><T>Download your data</T></h3>
            <p className="mt-0.5 text-sm text-muted"><T>One JSON file with employees, knowledge, contacts, leads, conversations, appointments, workflows and the audit log. Passwords, sign-in sessions and stored credentials are left out.</T></p>
          </div>
          <a href="/api/v1/organizations/current/export" className={buttonClass('secondary')} download>
            <Download size={16} /> {t('Download')}
          </a>
        </section>
      )}
      <section className="px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 max-w-xl">
            <h3 className="font-semibold"><T>Delete</T></h3>
            <p className="mt-0.5 text-sm text-muted"><T>Deleting cannot be undone, and no copy is kept in the product. Backups made by the person who runs the server may still hold the data until they expire.</T></p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={() => setMode('account')}><T>Delete my account</T></Button>
            {isOwner && <Button variant="danger" onClick={() => setMode('org')}><T>Delete organization</T></Button>}
          </div>
        </div>
        {mode && (
          <form onSubmit={submit} className="mt-4 space-y-3 rounded-xl border border-danger/30 bg-danger-soft p-4" data-delete-form={mode}>
            <p className="text-sm font-semibold text-ink">
              {mode === 'org'
                ? t('This deletes "{name}" with all employees, knowledge, conversations, contacts and records, for every member. Accounts that belong only to this organization are deleted too.', { name: orgName })
                : t('This deletes your account. Records you created stay with the organization, without your name.')}
            </p>
            {error && <Notice tone="danger" title={error} />}
            {mode === 'org' && (
              <Field label={t('Type the organization name to confirm: {name}', { name: orgName })}>
                <Input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" required />
              </Field>
            )}
            <Field label="Your password">
              <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" busy={pending === 'delete'}>
                {mode === 'org' ? t('Delete organization for good') : t('Delete my account for good')}
              </Button>
              <Button variant="ghost" onClick={() => { setMode(null); setPassword(''); setConfirmName(''); }}><T>Cancel</T></Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
