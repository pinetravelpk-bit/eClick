'use client';

import { T, useLocale, useT } from './i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction } from '@/lib/use-action';
import { FreeTimes } from './availability-settings';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, StatusBadge, Textarea } from './ui';

type Appointment = {
  id: string;
  title: string;
  person: string;
  startsAt: string | Date;
  endsAt: string | Date;
  timezone: string;
  status: string;
  notes: string;
  source: string;
  conversationId: string | null;
};

const empty = { title: '', person: '', localStart: '', durationMinutes: 30, notes: '' };

type FreeDay = { date: string; weekday: string; open: boolean; slots: Array<{ startsAt: string; label: string }> };

export function AppointmentBoard({ appointments, canWrite, timezone, minLocal, freeDays, slotMinutes, hasHours, canSetHours }: { appointments: Appointment[]; canWrite: boolean; timezone: string; minLocal: string; freeDays: FreeDay[]; slotMinutes: number; hasHours: boolean; canSetHours: boolean }) {
  const router = useRouter();
  const t = useT();
  const locale = useLocale();
  const { run, error, isPending, pending } = useAction();
  const [form, setForm] = useState(empty);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const upcoming = appointments.filter((item) => item.status === 'requested' || item.status === 'confirmed');
  const past = appointments.filter((item) => item.status === 'cancelled' || item.status === 'completed');

  async function add(event: FormEvent) {
    event.preventDefault();
    const created = await run('add', () => api('POST', '/appointments', form, { 'Idempotency-Key': requestKey }));
    if (created) {
      setForm(empty);
      setRequestKey(crypto.randomUUID());
      router.refresh();
    }
  }

  async function setStatus(item: Appointment, status: string) {
    if (status === 'cancelled' && !window.confirm(t('Cancel “{title}” for {person}?', { title: item.title, person: item.person }))) return;
    await run(`${status}-${item.id}`, () => api('PATCH', `/appointments/${item.id}`, { status }));
    router.refresh();
  }

  const row = (item: Appointment) => (
    <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-medium">{item.title}</p>
        <p className="text-sm text-muted">
          {item.person} · {formatDateTime(item.startsAt, timezone, locale)} · {t('{n} min', { n: Math.round((new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime()) / 60_000) })}
        </p>
        {item.notes && <p className="mt-1 text-sm">{item.notes}</p>}
        {item.conversationId && (
          <Link href={`/app/conversations/${item.conversationId}`} className="mt-1 inline-block text-xs font-medium text-brand hover:underline">
            <T>Requested in a conversation</T>
          </Link>
        )}
      </div>
      <StatusBadge status={item.status} />
      {canWrite && item.status === 'requested' && (
        <Button size="sm" busy={isPending(`confirmed-${item.id}`)} disabled={pending !== null} onClick={() => setStatus(item, 'confirmed')}>
          <T>Confirm</T>
        </Button>
      )}
      {canWrite && item.status === 'confirmed' && (
        <Button size="sm" variant="secondary" busy={isPending(`completed-${item.id}`)} disabled={pending !== null} onClick={() => setStatus(item, 'completed')}>
          <T>Mark completed</T>
        </Button>
      )}
      {canWrite && (item.status === 'requested' || item.status === 'confirmed') && (
        <Button size="sm" variant="ghost" busy={isPending(`cancelled-${item.id}`)} disabled={pending !== null} onClick={() => setStatus(item, 'cancelled')}>
          <T>Cancel</T>
        </Button>
      )}
    </li>
  );

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger" title={error} />}
      <Notice tone="info" title="Requests, not confirmed bookings">
        {t('A request holds its time so two people cannot ask for the same slot, and a team member confirms it. Times are shown in {timezone}.', { timezone: timezone.replace(/_/g, ' ') })}{' '}
        {hasHours ? (
          t('AI employees only take requests inside your opening hours.')
        ) : canSetHours ? (
          <>
            {t('No opening hours are set, so any time can be requested.')}{' '}
            <Link href="/app/settings" className="font-medium underline">
              <T>Set opening hours</T>
            </Link>
          </>
        ) : (
          t('No opening hours are set, so any time can be requested.')
        )}
      </Notice>

      {canWrite && (
        <Card>
          <CardHeader title="Add an appointment request" />
          <form onSubmit={add} className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {hasHours && (
              <div className="min-w-0 sm:col-span-2 lg:col-span-4">
                <FreeTimes days={freeDays} slotMinutes={slotMinutes} picked={form.localStart} onPick={(localStart) => setForm({ ...form, localStart, durationMinutes: [15, 30, 45, 60, 90, 120].includes(slotMinutes) ? slotMinutes : form.durationMinutes })} />
              </div>
            )}
            <Field label="What is it for">
              <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required maxLength={150} placeholder="e.g. Site visit" />
            </Field>
            <Field label="Who is it with">
              <Input value={form.person} onChange={(event) => setForm({ ...form, person: event.target.value })} required maxLength={120} autoComplete="off" />
            </Field>
            <Field label={t('Date and time ({timezone})', { timezone })}>
              <Input type="datetime-local" value={form.localStart} min={minLocal} onChange={(event) => setForm({ ...form, localStart: event.target.value.slice(0, 16) })} required />
            </Field>
            <Field label="Length">
              <Select value={form.durationMinutes} onChange={(event) => setForm({ ...form, durationMinutes: Number(event.target.value) })}>
                {[15, 30, 45, 60, 90, 120].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {t('{n} minutes', { n: minutes })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Notes" className="sm:col-span-2 lg:col-span-4">
              <Textarea rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} maxLength={1000} />
            </Field>
            <div className="sm:col-span-2 lg:col-span-4">
              <Button type="submit" busy={isPending('add')} disabled={!form.title.trim() || !form.person.trim() || !form.localStart}>
                <T>Save request</T>
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <CardHeader title="Requested and confirmed" description={upcoming.length ? t(upcoming.length === 1 ? '{n} appointment' : '{n} appointments', { n: upcoming.length.toLocaleString('en') }) : undefined} action={<Badge tone="warn">{t('{n} to confirm', { n: upcoming.filter((item) => item.status === 'requested').length })}</Badge>} />
        {upcoming.length === 0 ? <EmptyState title="No open appointments">Requests from live conversations and the form above appear here.</EmptyState> : <ul className="divide-y divide-line-soft">{upcoming.map(row)}</ul>}
      </Card>

      {past.length > 0 && (
        <Card>
          <CardHeader title="Completed and cancelled" />
          <ul className="divide-y divide-line-soft">{past.map(row)}</ul>
        </Card>
      )}
    </div>
  );
}
