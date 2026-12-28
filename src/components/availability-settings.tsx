'use client';

import { T, useT } from './i18n';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CalendarDays, Copy, Plus, X } from 'lucide-react';
import { api } from '@/lib/api-client';
import { useAction } from '@/lib/use-action';
import { Button, Field, Notice, Select, Toggle } from './ui';

type Hours = Record<string, Array<[number, number]>>;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The week is shown Monday first.
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const pad = (value: number) => String(value).padStart(2, '0');
const toTime = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
const fromTime = (value: string, isEnd: boolean) => {
  const [hour, minute] = value.split(':').map(Number);
  const total = hour * 60 + minute;
  // "00:00" as a closing time means midnight at the end of the day.
  return isEnd && total === 0 ? 1440 : total;
};

export function AvailabilitySettings({ openingHours, slotMinutes, timezone, canManage, hasCalendarLink }: { openingHours: Hours | null; slotMinutes: number; timezone: string; canManage: boolean; hasCalendarLink: boolean }) {
  const router = useRouter();
  const t = useT();
  const { run, error, isPending } = useAction();
  const [hours, setHours] = useState<Hours>(openingHours ?? {});
  const [slot, setSlot] = useState(slotMinutes);
  const [saved, setSaved] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const change = (next: Hours) => {
    setHours(next);
    setSaved(false);
  };
  const setDay = (day: number, periods: Array<[number, number]>) => {
    const next = { ...hours };
    if (periods.length) next[String(day)] = periods;
    else delete next[String(day)];
    change(next);
  };

  async function save() {
    const done = await run('save', () => api('PATCH', '/availability', { openingHours: Object.keys(hours).length ? hours : null, slotMinutes: slot }).then(() => true));
    if (done) {
      setSaved(true);
      router.refresh();
    }
  }

  async function makeLink() {
    if (hasCalendarLink && !window.confirm(t('Create a new calendar link? The current link will stop working in every calendar that uses it.'))) return;
    const made = await run('link', () => api<{ url: string }>('POST', '/calendar/link', {}));
    if (made) {
      setLink(made.url);
      setCopied(false);
      router.refresh();
    }
  }

  async function removeLink() {
    if (!window.confirm(t('Switch the calendar link off? Calendars that use it will stop updating.'))) return;
    const done = await run('unlink', () => api('DELETE', '/calendar/link').then(() => true));
    if (done) {
      setLink(null);
      router.refresh();
    }
  }

  return (
    <div className="divide-y divide-line-soft">
      <div className="space-y-4 p-5">
        {error && <Notice tone="danger" title={error} />}
        {saved && <Notice tone="ok" title="Opening hours saved" />}
        <p className="text-sm text-muted">
          {t('Times are in {timezone}. When hours are set, an AI employee only takes appointment requests inside them and suggests free times otherwise. Your team can still add an appointment at any time by hand.', { timezone: timezone.replace(/_/g, ' ') })}
        </p>
        <ul className="divide-y divide-line-soft rounded-xl border border-line">
          {ORDER.map((day) => {
            const periods = hours[String(day)] ?? [];
            return (
              <li key={day} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3" data-day={day}>
                <div className="w-36 shrink-0 pt-1">
                  <Toggle checked={periods.length > 0} disabled={!canManage} onChange={(open) => setDay(day, open ? [[540, 1020]] : [])} label={DAYS[day]} />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  {periods.length === 0 && <p className="pt-1 text-sm text-muted"><T>Closed</T></p>}
                  {periods.map(([open, close], index) => (
                    <div key={index} className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        aria-label={t('{day} opens', { day: t(DAYS[day]) })}
                        className="h-9 rounded-lg border border-line bg-surface px-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-paper"
                        value={toTime(open)}
                        disabled={!canManage}
                        onChange={(event) => event.target.value && setDay(day, periods.map((period, i) => (i === index ? [fromTime(event.target.value, false), period[1]] : period)))}
                      />
                      <span className="text-sm text-muted"><T>to</T></span>
                      <input
                        type="time"
                        aria-label={t('{day} closes', { day: t(DAYS[day]) })}
                        className="h-9 rounded-lg border border-line bg-surface px-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-paper"
                        value={toTime(close)}
                        disabled={!canManage}
                        onChange={(event) => event.target.value && setDay(day, periods.map((period, i) => (i === index ? [period[0], fromTime(event.target.value, true)] : period)))}
                      />
                      {canManage && periods.length > 1 && (
                        <button type="button" className="rounded-md p-1.5 text-muted hover:bg-ink/5 hover:text-danger" aria-label={t('Remove this {day} period', { day: t(DAYS[day]) })} onClick={() => setDay(day, periods.filter((_, i) => i !== index))}>
                          <X size={16} aria-hidden="true" />
                        </button>
                      )}
                      {canManage && index === periods.length - 1 && periods.length < 4 && close <= 1380 && (
                        <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand hover:bg-brand-soft" onClick={() => setDay(day, [...periods, [Math.min(close + 60, 1380), Math.min(close + 180, 1440)]])}>
                          <Plus size={14} aria-hidden="true" /> {t('Add a break')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Appointment length" className="w-48">
            <Select value={slot} disabled={!canManage} onChange={(event) => { setSlot(Number(event.target.value)); setSaved(false); }}>
              {[15, 20, 30, 45, 60, 90, 120].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {t('{n} minutes', { n: minutes })}
                </option>
              ))}
            </Select>
          </Field>
          {canManage && (
            <Button onClick={save} busy={isPending('save')}>
              <T>Save opening hours</T>
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-3 p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarDays size={16} className="text-brand" aria-hidden="true" /> {t('Show appointments in your own calendar')}
        </h3>
        <p className="text-sm text-muted">
          <T>A private link that Google Calendar, Outlook or Apple Calendar can subscribe to. It is one-way and read-only: appointments appear in your calendar, usually within a few hours (each calendar app decides how often it checks). Events in your calendar do not block times here — two-way sync with Google or Outlook is not built.</T>
        </p>
        {link && (
          <Notice tone="ok" title="Copy this link now — it is shown only once">
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-surface px-2 py-1.5 text-xs" data-calendar-link>
                {link}
              </code>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(link).catch(() => {});
                  setCopied(true);
                }}
              >
                <Copy size={14} aria-hidden="true" /> {copied ? t('Copied') : t('Copy')}
              </Button>
            </div>
            <p className="mt-2 text-xs"><T>Anyone who has this link can see your appointments (titles, names and notes). Keep it private.</T></p>
          </Notice>
        )}
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={makeLink} busy={isPending('link')}>
              {hasCalendarLink ? t('Create a new link') : t('Create calendar link')}
            </Button>
            {hasCalendarLink && (
              <Button variant="danger" onClick={removeLink} busy={isPending('unlink')}>
                <T>Switch the link off</T>
              </Button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">{hasCalendarLink ? t('A calendar link is active.') : t('No calendar link has been created.')} {t('Only an owner or admin can change it.')}</p>
        )}
      </div>
    </div>
  );
}

type Day = { date: string; weekday: string; open: boolean; slots: Array<{ startsAt: string; label: string }> };

/** Free times for the coming week; choosing one fills in the form. */
export function FreeTimes({ days, slotMinutes, onPick, picked }: { days: Day[]; slotMinutes: number; onPick: (local: string) => void; picked: string }) {
  const t = useT();
  const [shown, setShown] = useState(0);
  const withSlots = days.filter((day) => day.open);
  if (!withSlots.length) return null;
  const day = withSlots[Math.min(shown, withSlots.length - 1)];
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-line bg-paper/60 p-4" data-free-times>
      <p className="text-sm font-medium">{t('Free times ({n} minutes each)', { n: slotMinutes })}</p>
      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
        {withSlots.map((item, index) => (
          <button
            key={item.date}
            type="button"
            onClick={() => setShown(index)}
            aria-pressed={index === shown}
            className={`shrink-0 rounded-lg border px-3 py-1.5 text-start text-xs ${index === shown ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line bg-surface text-ink-soft hover:border-ink/40'}`}
          >
            <span className="block font-semibold">{t(item.weekday.slice(0, 3))}</span>
            <span className="block">{item.date.slice(8)}/{item.date.slice(5, 7)}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {day.slots.length === 0 && <p className="text-sm text-muted"><T>No free times left on this day.</T></p>}
        {day.slots.map((slot) => {
          const local = `${day.date}T${slot.label}`;
          return (
            <button
              key={slot.startsAt}
              type="button"
              onClick={() => onPick(local)}
              aria-pressed={picked === local}
              className={`rounded-md border px-2.5 py-1 text-sm tabular-nums ${picked === local ? 'border-brand bg-brand text-white' : 'border-line bg-surface hover:border-brand hover:text-brand'}`}
            >
              {slot.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
