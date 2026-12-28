'use client';

import { T, useLocale, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Copy, Mail, MessageCircle, Smartphone } from 'lucide-react';
import { api } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction } from '@/lib/use-action';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, Table, Toggle } from './ui';

type Channel = {
  provider: 'smtp' | 'whatsapp_cloud' | 'twilio_sms';
  channel: 'email' | 'whatsapp' | 'sms';
  configured?: boolean;
  enabled: boolean;
  settings?: Record<string, string>;
  secretsStored?: Record<string, boolean>;
  hookUrl?: string | null;
  lastError?: string;
};
type Outbound = { id: string; channel: string; recipient: string; subject: string; body: string; status: string; error: string; createdAt: string | Date; sentByName: string | null; automatic: string | null };
type FieldDef = { key: string; label: string; hint?: string; secret?: boolean; placeholder?: string; type?: string; options?: Array<{ value: string; label: string }> };

const CHANNEL_LABEL = { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS' } as const;

function ConnectionCard({
  channel,
  icon,
  title,
  cost,
  description,
  fields,
  canManage,
  storageReady,
  testLabel,
  testPlaceholder,
  defaults,
  children,
}: {
  channel: Channel;
  icon: ReactNode;
  title: string;
  cost: string;
  description: ReactNode;
  fields: FieldDef[];
  canManage: boolean;
  storageReady: boolean;
  testLabel: string;
  testPlaceholder: string;
  defaults?: Record<string, string>;
  children?: ReactNode;
}) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending } = useAction();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(channel.enabled);
  const [values, setValues] = useState<Record<string, string>>({ ...defaults, ...channel.settings });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [testTo, setTestTo] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    const settings = Object.fromEntries(fields.filter((field) => !field.secret).map((field) => [field.key, values[field.key] ?? '']));
    const saved = await run('save', () => api('PATCH', `/channels/${channel.provider}`, { enabled, settings, secret: secrets }).then(() => true));
    if (saved) {
      setSecrets({});
      setNotice({ tone: 'ok', text: enabled ? t('Saved and switched on.') : t('Saved. The connection is switched off.') });
      router.refresh();
    }
  }

  async function test(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    const result = await run('test', () => api<{ status: string; error: string }>('POST', `/channels/${channel.provider}/test`, { to: testTo }));
    if (result) {
      setNotice(result.status === 'sent' ? { tone: 'ok', text: t('The provider accepted the test message for {to}. Check that it arrived.', { to: testTo }) } : { tone: 'danger', text: t('The test message was not sent: {error}', { error: result.error }) });
      router.refresh();
    }
  }

  async function remove() {
    if (!window.confirm(t('Remove the {title} connection and delete its stored credentials?', { title: t(title) }))) return;
    const done = await run('remove', () => api('DELETE', `/channels/${channel.provider}`).then(() => true));
    if (done) {
      setOpen(false);
      setEnabled(false);
      setValues({ ...defaults });
      router.refresh();
    }
  }

  return (
    <Card data-channel={channel.provider}>
      <div className="flex flex-wrap items-start gap-4 px-5 py-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-dark">{icon}</span>
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {t(title)}
            {channel.enabled ? <Badge tone="ok" dot><T>On</T></Badge> : channel.configured ? <Badge tone="warn"><T>Saved, switched off</T></Badge> : <Badge><T>Not connected</T></Badge>}
          </h2>
          <p className="mt-1 text-sm text-muted">{typeof description === 'string' ? t(description) : description}</p>
          <p className="mt-1 text-xs text-muted">{t('Cost: {cost}', { cost: t(cost) })}</p>
          {channel.lastError && <p className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{t('Last problem: {error}', { error: channel.lastError })}</p>}
        </div>
        {canManage && (
          <Button variant="secondary" size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? t('Close') : channel.configured ? t('Edit') : t('Connect')}
          </Button>
        )}
      </div>
      {open && canManage && (
        <div className="space-y-4 border-t border-line-soft p-5">
          {!storageReady && <Notice tone="warn" title="Credentials cannot be stored on this server yet">The person who runs the server has to set APP_SECRET first, so that credentials are encrypted before they are saved.</Notice>}
          {error && <Notice tone="danger" title={error} />}
          {notice && <Notice tone={notice.tone} title={notice.text} />}
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            {fields.map((field) => (
              <Field key={field.key} label={field.label} hint={field.secret && channel.secretsStored?.[field.key] ? 'A value is stored. Leave empty to keep it, or type a new one to replace it.' : field.hint}>
                {field.options ? (
                  <Select value={values[field.key] ?? ''} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}>
                    {!values[field.key] && <option value="">Choose…</option>}
                    {field.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                ) : field.secret ? (
                  <Input type="password" autoComplete="new-password" value={secrets[field.key] ?? ''} onChange={(event) => setSecrets({ ...secrets, [field.key]: event.target.value })} placeholder={channel.secretsStored?.[field.key] ? '••••••••' : field.placeholder} maxLength={1000} />
                ) : (
                  <Input type={field.type ?? 'text'} value={values[field.key] ?? ''} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} placeholder={field.placeholder} maxLength={200} autoComplete="off" />
                )}
              </Field>
            ))}
            <div className="sm:col-span-2">
              <Toggle checked={enabled} onChange={setEnabled} label="Switched on" description="When off, the credentials stay stored but nothing is sent or received." />
            </div>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" busy={isPending('save')} disabled={!storageReady}>
                <T>Save connection</T>
              </Button>
              {channel.configured && (
                <Button variant="danger" onClick={remove} busy={isPending('remove')}>
                  <T>Remove</T>
                </Button>
              )}
            </div>
          </form>
          {children}
          {channel.enabled && (
            <form onSubmit={test} className="flex flex-wrap items-end gap-2 border-t border-line-soft pt-4">
              <Field label={testLabel} className="min-w-0 flex-1 basis-60">
                <Input value={testTo} onChange={(event) => setTestTo(event.target.value)} placeholder={testPlaceholder} maxLength={200} required />
              </Field>
              <Button type="submit" variant="secondary" busy={isPending('test')}>
                <T>Send a test message</T>
              </Button>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}

export function ChannelManager({ channels, outbound, canManage, storageReady, employees, timezone }: { channels: Channel[]; outbound: Outbound[]; canManage: boolean; storageReady: boolean; employees: Array<{ id: string; name: string }>; timezone: string }) {
  const t = useT();
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const by = (provider: Channel['provider']) => channels.find((item) => item.provider === provider)!;
  const whatsapp = by('whatsapp_cloud');
  return (
    <div className="space-y-5">
      <Notice tone="info" title="Each channel uses your own account">
        Nothing here is switched on until an owner or admin enters credentials, and the provider bills you directly. Credentials are encrypted before they are stored and are never shown again. These connections were tested against stand-in servers only, not against the real Meta or Twilio services — send a test message after connecting.
      </Notice>

      <ConnectionCard
        channel={by('smtp')}
        icon={<Mail size={20} aria-hidden="true" />}
        title="Email to customers"
        cost="Free software. Your mail provider may charge."
        description="Your own mail server (SMTP). Used when a team member emails a lead, and for follow-up drafts a person approved."
        canManage={canManage}
        storageReady={storageReady}
        testLabel="Send a test email to"
        testPlaceholder="you@example.com"
        defaults={{ port: '587' }}
        fields={[
          { key: 'host', label: 'Mail server', placeholder: 'smtp.example.com' },
          { key: 'port', label: 'Port', options: [{ value: '587', label: '587 (STARTTLS, most providers)' }, { value: '465', label: '465 (TLS)' }, { value: '2525', label: '2525' }, { value: '25', label: '25' }] },
          { key: 'username', label: 'User name', hint: 'Often your full email address.' },
          { key: 'password', label: 'Password', secret: true, hint: 'Many providers need an app password, not your normal one.' },
          { key: 'fromName', label: 'Sender name', placeholder: 'Lakeview Hotel' },
          { key: 'fromAddress', label: 'Sender address', type: 'email', placeholder: 'frontdesk@example.com', hint: 'Must be an address your mail server lets you send from.' },
        ]}
      />

      <ConnectionCard
        channel={whatsapp}
        icon={<MessageCircle size={20} aria-hidden="true" />}
        title="WhatsApp (Meta Cloud API)"
        cost="Meta charges per conversation. You need a Meta business account and a WhatsApp number."
        description="Customers write to your WhatsApp number; an AI employee answers from public knowledge, and a team member can take over. Replies are free text, which Meta only allows within 24 hours of the customer's last message; approved message templates are not built."
        canManage={canManage}
        storageReady={storageReady}
        testLabel="Send a test message to"
        testPlaceholder="+923001234567"
        fields={[
          { key: 'phoneNumberId', label: 'Phone number ID', hint: 'From Meta’s WhatsApp “API setup” page (a long number, not the phone number itself).' },
          { key: 'agentId', label: 'Answered by', options: employees.map((employee) => ({ value: employee.id, label: employee.name })), hint: 'The AI employee must be active.' },
          { key: 'accessToken', label: 'Access token', secret: true, hint: 'A permanent (system user) token; temporary tokens stop working after a day.' },
          { key: 'appSecret', label: 'App secret', secret: true, hint: 'From the Meta app’s basic settings. Used to check that incoming messages really come from Meta.' },
          { key: 'verifyToken', label: 'Verify token', secret: true, hint: 'Any phrase you choose (8+ characters). Type the same phrase in Meta’s webhook form.' },
        ]}
      >
        {whatsapp.hookUrl && (
          <div className="rounded-xl border border-line bg-paper/60 p-4 text-sm">
            <p className="font-medium"><T>Webhook address for Meta</T></p>
            <p className="mt-1 text-muted"><T>In the Meta app, open WhatsApp → Configuration, paste this as the callback URL with your verify token, and subscribe to “messages”. It must be reachable over https.</T></p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-surface px-2 py-1.5 text-xs" data-hook-url>
                {whatsapp.hookUrl}
              </code>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(whatsapp.hookUrl ?? '').catch(() => {});
                  setCopied(true);
                }}
              >
                <Copy size={14} aria-hidden="true" /> {copied ? t('Copied') : t('Copy')}
              </Button>
            </div>
          </div>
        )}
      </ConnectionCard>

      <ConnectionCard
        channel={by('twilio_sms')}
        icon={<Smartphone size={20} aria-hidden="true" />}
        title="SMS (Twilio)"
        cost="Twilio charges per message. Sending to Pakistan may need a registered sender."
        description="Text messages from a team member to a lead. Outgoing only: replies by SMS are not received here."
        canManage={canManage}
        storageReady={storageReady}
        testLabel="Send a test SMS to"
        testPlaceholder="+923001234567"
        fields={[
          { key: 'accountSid', label: 'Account SID', placeholder: 'AC…' },
          { key: 'authToken', label: 'Auth token', secret: true },
          { key: 'from', label: 'From', placeholder: '+15005550006', hint: 'Your Twilio number in international form, or a messaging service SID (MG…).' },
        ]}
      />

      <Card>
        <div className="flex flex-wrap items-start gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {t('Phone calls / voice')} <Badge><T>Not built</T></Badge>
            </h2>
            <p className="mt-1 text-sm text-muted"><T>Answering phone calls needs a telephony provider and speech services that charge per minute. Nothing in this product makes or answers calls.</T></p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Sent messages" description="Every attempt to send to a customer, newest first. “Accepted” means the provider took the message, not that it was read." />
        {outbound.length === 0 ? (
          <EmptyState title="Nothing has been sent">Messages to leads, WhatsApp replies and test messages are listed here.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th><T>When</T></th>
                <th><T>Channel</T></th>
                <th><T>To</T></th>
                <th><T>Message</T></th>
                <th><T>Sent by</T></th>
                <th><T>Result</T></th>
              </tr>
            </thead>
            <tbody>
              {outbound.map((item) => (
                <tr key={item.id}>
                  <td className="whitespace-nowrap text-sm text-muted">{formatDateTime(item.createdAt, timezone, locale)}</td>
                  <td className="text-sm">{t(CHANNEL_LABEL[item.channel as keyof typeof CHANNEL_LABEL] ?? item.channel)}</td>
                  <td className="whitespace-nowrap text-sm">{item.recipient}</td>
                  <td className="max-w-xs text-sm">
                    {item.subject && <p className="font-medium">{item.subject}</p>}
                    <p className="line-clamp-2 text-muted">{item.body}</p>
                  </td>
                  <td className="text-sm">{item.sentByName ?? (item.automatic ? t('Removed user') : t('AI employee'))}</td>
                  <td className="text-sm">
                    {item.status === 'sent' ? <Badge tone="ok"><T>Accepted</T></Badge> : <Badge tone="danger"><T>Failed</T></Badge>}
                    {item.error && <p className="mt-1 max-w-56 text-xs text-danger">{item.error}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

/** A small form for writing to one lead, on a channel that is connected and that the contact has details for. */
export function LeadMessage({ lead, channels, onClose }: { lead: { id: string; name: string; email: string | null; phone: string | null; consent: boolean }; channels: Array<'email' | 'whatsapp' | 'sms'>; onClose: () => void }) {
  const usable = channels.filter((channel) => (channel === 'email' ? lead.email : lead.phone));
  const t = useT();
  const { run, error, isPending } = useAction();
  const [channel, setChannel] = useState(usable[0] ?? 'email');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<{ status: string; error: string } | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    setResult(null);
    const sent = await run('send', () => api<{ status: string; error: string }>('POST', '/messages/send', { leadId: lead.id, channel, subject: channel === 'email' ? subject : undefined, body, acknowledgeNoConsent: lead.consent ? undefined : confirmed }));
    if (sent) {
      setResult(sent);
      if (sent.status === 'sent') setBody('');
    }
  }

  if (!usable.length) {
    return (
      <div className="rounded-xl border border-line bg-paper/60 p-4 text-sm text-muted" data-lead-message>
        {channels.length === 0 ? t('No channel is connected. An owner or admin can connect email, WhatsApp or SMS under Channels.') : t('This contact has no details for the channels that are connected.')}{' '}
        <button type="button" className="font-medium text-brand hover:underline" onClick={onClose}>
          <T>Close</T>
        </button>
      </div>
    );
  }
  return (
    <form onSubmit={send} className="grid gap-3 rounded-xl border border-line bg-paper/60 p-4 sm:grid-cols-[180px_1fr]" data-lead-message>
      {error && <Notice tone="danger" title={error} className="sm:col-span-2" />}
      {result && <Notice tone={result.status === 'sent' ? 'ok' : 'danger'} title={result.status === 'sent' ? t('The provider accepted the message') : t('Not sent: {error}', { error: result.error })} className="sm:col-span-2" />}
      <Field label="Send by">
        <Select value={channel} onChange={(event) => setChannel(event.target.value as typeof channel)}>
          {usable.map((item) => (
            <option key={item} value={item}>
              {t(CHANNEL_LABEL[item])} — {item === 'email' ? lead.email : lead.phone}
            </option>
          ))}
        </Select>
      </Field>
      {channel === 'email' ? (
        <Field label="Subject">
          <Input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={200} required />
        </Field>
      ) : (
        <p className="self-end pb-2 text-xs text-muted">{channel === 'whatsapp' ? t('Meta only allows free-text messages within 24 hours of the customer’s last WhatsApp message.') : t('Text messages are charged by your Twilio account.')}</p>
      )}
      <Field label={t('Message to {name}', { name: lead.name })} className="sm:col-span-2">
        <textarea className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-[15px] leading-relaxed focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" rows={4} value={body} onChange={(event) => setBody(event.target.value)} maxLength={channel === 'sms' ? 1600 : 4000} required />
      </Field>
      {!lead.consent && (
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5 size-4 accent-brand" />
          <span><T>No consent is recorded for this contact. I confirm they asked us to get in touch about this enquiry.</T></span>
        </label>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" busy={isPending('send')} disabled={!body.trim() || (!lead.consent && !confirmed)}>
          <T>Send message</T>
        </Button>
        <Button variant="ghost" onClick={onClose}>
          <T>Close</T>
        </Button>
      </div>
    </form>
  );
}
