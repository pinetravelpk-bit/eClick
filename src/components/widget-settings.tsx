'use client';

import { T, useT } from './i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Textarea, Toggle } from './ui';

export type WidgetSettingsData = {
  enabled: boolean;
  key: string | null;
  origins: string[];
  greeting: string;
  live: boolean;
  agentStatus: string;
  embedCode: string | null;
  previewUrl: string | null;
  knowledge: { total: number; public: number };
};

const lines = (text: string) => text.split(/[\n,]+/).map((line) => line.trim()).filter(Boolean);

/** Website chat for one employee: switch it on, say which websites may show it, copy the snippet. */
export function WidgetSettings({ agentId, initial, canEdit }: { agentId: string; initial: WidgetSettingsData; canEdit: boolean }) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending, pending } = useAction();
  const [settings, setSettings] = useState(initial);
  const [form, setForm] = useState({ enabled: initial.enabled, origins: initial.origins.join('\n'), greeting: initial.greeting });
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const dirty = form.enabled !== settings.enabled || form.greeting.trim() !== settings.greeting || lines(form.origins).join('\n') !== settings.origins.join('\n');
  const edit = (patch: Partial<typeof form>) => {
    setSaved(false);
    setForm((current) => ({ ...current, ...patch }));
  };
  const apply = (next: WidgetSettingsData) => {
    setSettings(next);
    setForm({ enabled: next.enabled, origins: next.origins.join('\n'), greeting: next.greeting });
    router.refresh();
  };

  async function save() {
    const next = await run('save', () => api<WidgetSettingsData>('PATCH', `/agents/${agentId}/widget`, { enabled: form.enabled, origins: lines(form.origins), greeting: form.greeting.trim() }));
    if (next) {
      apply(next);
      setSaved(true);
    }
  }

  async function replaceKey() {
    if (!window.confirm(t('Create a new key? The snippet on your website stops working until you paste the new one.'))) return;
    const next = await run('rotate', () => api<WidgetSettingsData>('PATCH', `/agents/${agentId}/widget`, { rotateKey: true }));
    if (next) {
      apply(next);
      setCopied(false);
      setShowPreview(false);
    }
  }

  async function copy() {
    if (!settings.embedCode) return;
    try {
      await navigator.clipboard.writeText(settings.embedCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const state = !settings.enabled
    ? { tone: 'neutral' as const, label: 'Off' }
    : settings.live
      ? { tone: 'ok' as const, label: 'Live' }
      : { tone: 'warn' as const, label: 'On, but not answering' };

  return (
    <div className="space-y-5" data-widget-settings>
      {error && <Notice tone="danger" title={error} />}
      {saved && !dirty && <Notice tone="ok" title="Website chat settings saved." />}

      <Card>
        <CardHeader
          title="Website chat"
          description="A chat button for your own website. Visitors talk to this employee without signing in."
          action={<Badge tone={state.tone} dot={settings.live}>{state.label}</Badge>}
        />
        <div className="space-y-5 p-5">
          {settings.enabled && !settings.live && (
            <Notice tone="warn" title="Visitors cannot chat yet">
              {settings.agentStatus === 'paused' ? 'This employee is paused. Resume it to answer on your website.' : 'Activate this employee first. The website chat uses its published version.'}
            </Notice>
          )}
          <Toggle
            checked={form.enabled}
            onChange={(enabled) => edit({ enabled })}
            disabled={!canEdit}
            label="Show this employee on my website"
            description="Off by default. While it is off the snippet shows nothing."
          />
          <Field
            label="Websites that may show the chat"
            hint="One per line, with https — for example https://www.example.com. Other websites cannot show it. Up to 10."
          >
            <Textarea rows={3} value={form.origins} onChange={(event) => edit({ origins: event.target.value })} disabled={!canEdit} placeholder="https://www.example.com" spellCheck={false} className="font-mono text-sm" data-widget-origins />
          </Field>
          <Field label="Greeting" hint="Shown when a visitor opens the chat. Optional.">
            <Input value={form.greeting} onChange={(event) => edit({ greeting: event.target.value })} disabled={!canEdit} maxLength={300} placeholder="Hello! How can I help?" data-widget-greeting />
          </Field>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-3">
              <Button busy={isPending('save')} disabled={!dirty || pending !== null} onClick={save} data-widget-save>
                <T>Save website chat</T>
              </Button>
              {dirty && <span className="text-sm text-muted"><T>Unsaved changes</T></span>}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="What visitors get" />
        <ul className="divide-y divide-line-soft text-sm">
          <li className="px-5 py-3.5">
            <p className="font-medium">
              <T>Answers come only from knowledge marked Public</T>{' '}
              <Badge tone={settings.knowledge.public > 0 ? 'ok' : 'warn'}>
                {t('{count} of {total} public', { count: settings.knowledge.public, total: settings.knowledge.total })}
              </Badge>
            </p>
            <p className="mt-0.5 text-muted">
              {settings.knowledge.public === 0
                ? t('No source is public yet, so on the website this employee will say it does not know.')
                : t('Internal sources are never used for website visitors, even if this employee may use them in the dashboard.')}{' '}
              <Link href="/app/knowledge" className="font-medium text-brand hover:underline"><T>Manage knowledge</T></Link>
            </p>
          </li>
          <li className="px-5 py-3.5">
            <p className="font-medium"><T>Tools follow the same rules as in the dashboard</T></p>
            <p className="mt-0.5 text-muted"><T>Only tools you switched on for this employee run, and those set to “needs approval” wait in Approvals. Visitors are anonymous, so consider approval for anything that writes a record.</T></p>
          </li>
          <li className="px-5 py-3.5">
            <p className="font-medium"><T>Conversations appear in your inbox</T></p>
            <p className="mt-0.5 text-muted"><T>They are marked “Website”. A team member can take over and reply in the same chat window. Every message counts towards the monthly limit.</T></p>
          </li>
        </ul>
      </Card>

      {settings.enabled && settings.embedCode && (
        <Card>
          <CardHeader title="Add it to your website" description="Paste this just before </body> on every page where the chat should appear." />
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap gap-2">
              <label className="min-w-0 flex-1 basis-72">
                <span className="sr-only"><T>Snippet for your website</T></span>
                <Textarea readOnly rows={3} value={settings.embedCode} onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" data-widget-snippet />
              </label>
              <Button variant="secondary" onClick={copy}>
                {copied ? 'Copied' : 'Copy snippet'}
              </Button>
            </div>
            <p className="text-sm text-muted">
              <T>Optional: add</T> <code dir="ltr" className="font-mono text-xs">data-color=&quot;#0f766e&quot;</code> <T>for your own colour, or</T> <code dir="ltr" className="font-mono text-xs">data-position=&quot;left&quot;</code> <T>to move the button, or</T> <code dir="ltr" className="font-mono text-xs">data-lang=&quot;ur&quot;</code> <T>for an Urdu chat window.</T>{' '}
              <T>The key in the snippet is not a password — it only names this chat. The website list above is what decides where it can appear.</T>
            </p>
            {settings.origins.length === 0 && (
              <Notice tone="warn" title="No website is listed yet">
                Until you add your website above, the snippet shows nothing there. The preview below still works.
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!settings.live} onClick={() => setShowPreview((value) => !value)} data-widget-preview-toggle>
                {showPreview ? 'Hide preview' : 'Preview the chat'}
              </Button>
              {canEdit && (
                <Button variant="ghost" busy={isPending('rotate')} disabled={pending !== null} onClick={replaceKey}>
                  <T>Replace key</T>
                </Button>
              )}
            </div>
            {showPreview && settings.previewUrl && (
              <div>
                <p className="mb-2 text-sm text-muted"><T>This is the real chat: messages you send here are live conversations, show up in the inbox and count towards usage.</T></p>
                <iframe src={settings.previewUrl} title={t('Website chat preview')} className="h-[520px] w-full max-w-[380px] rounded-2xl border border-line bg-white shadow-sm" data-widget-preview />
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
