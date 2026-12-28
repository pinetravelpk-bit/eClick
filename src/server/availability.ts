import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { audit } from './audit';
import type { Session } from './auth/session';
import { config } from './config';
import { getDb, schema } from './db/client';
import { ApiError, badRequest, notFound } from './errors';
import { formatInZone, todayInZone, zonedTimeToUtc } from './time';

const { appointments, organizations } = schema;

/**
 * Opening hours: for each weekday (0 = Sunday … 6 = Saturday) a list of [start, end] periods in
 * minutes after midnight, in the organization's timezone. null means no hours were set, and then
 * any time may be requested.
 */
export type OpeningHours = Record<string, Array<[number, number]>>;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const SLOT_LENGTHS = [15, 20, 30, 45, 60, 90, 120] as const;

export function normaliseOpeningHours(input: unknown): OpeningHours | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw badRequest('Opening hours are not in the expected form.');
  const result: OpeningHours = {};
  for (const [day, periods] of Object.entries(input as Record<string, unknown>)) {
    if (!/^[0-6]$/.test(day)) throw badRequest('Opening hours name an unknown weekday.');
    if (!Array.isArray(periods) || periods.length > 4) throw badRequest(`${WEEKDAYS[Number(day)]} can have at most four opening periods.`);
    const cleaned: Array<[number, number]> = [];
    for (const period of periods) {
      if (!Array.isArray(period) || period.length !== 2 || !period.every((value) => Number.isInteger(value))) throw badRequest('An opening period needs a start and an end time.');
      const [start, end] = period as [number, number];
      if (start < 0 || end > 1440 || start >= end) throw badRequest(`${WEEKDAYS[Number(day)]}: the closing time must be after the opening time.`);
      cleaned.push([start, end]);
    }
    cleaned.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < cleaned.length; i++) {
      if (cleaned[i][0] < cleaned[i - 1][1]) throw badRequest(`${WEEKDAYS[Number(day)]}: two opening periods overlap.`);
    }
    if (cleaned.length) result[day] = cleaned;
  }
  return Object.keys(result).length ? result : null;
}

/** The weekday and minutes-after-midnight of an instant, in a timezone. */
function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
  };
}

/** True when the whole appointment lies inside one opening period of its day. */
export function withinOpeningHours(hours: OpeningHours | null, timeZone: string, start: Date, durationMinutes: number): boolean {
  if (!hours) return true;
  const local = localParts(start, timeZone);
  return (hours[String(local.weekday)] ?? []).some(([open, close]) => local.minutes >= open && local.minutes + durationMinutes <= close);
}

export async function getAvailabilitySettings(orgId: string) {
  const [org] = await getDb()
    .select({ openingHours: organizations.openingHours, slotMinutes: organizations.slotMinutes, timezone: organizations.timezone, hasCalendarLink: organizations.calendarTokenHash })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) throw notFound('Organization not found');
  return { openingHours: (org.openingHours as OpeningHours | null) ?? null, slotMinutes: org.slotMinutes, timezone: org.timezone, hasCalendarLink: Boolean(org.hasCalendarLink) };
}

export async function updateAvailabilitySettings(session: Session, input: { openingHours?: unknown; slotMinutes?: number }) {
  const patch: { openingHours?: OpeningHours | null; slotMinutes?: number } = {};
  if (input.openingHours !== undefined) patch.openingHours = normaliseOpeningHours(input.openingHours);
  if (input.slotMinutes !== undefined) patch.slotMinutes = input.slotMinutes;
  if (!Object.keys(patch).length) return getAvailabilitySettings(session.orgId);
  await getDb().update(organizations).set(patch).where(eq(organizations.id, session.orgId));
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'organization.opening_hours_updated', { type: 'organization', id: session.orgId, summary: patch.openingHours === null ? 'cleared' : 'updated' });
  return getAvailabilitySettings(session.orgId);
}

async function busyBetween(orgId: string, from: Date, to: Date) {
  return getDb()
    .select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt })
    .from(appointments)
    .where(and(eq(appointments.orgId, orgId), inArray(appointments.status, ['requested', 'confirmed']), lt(appointments.startsAt, to), gt(appointments.endsAt, from)))
    .orderBy(asc(appointments.startsAt));
}

export type DaySlots = { date: string; weekday: string; open: boolean; slots: Array<{ startsAt: string; label: string }> };

/**
 * Free times for the coming days: inside opening hours, in the future, and not overlapping a
 * requested or confirmed appointment. Without opening hours there is nothing to compute, and the
 * result says so.
 */
export async function freeSlots(orgId: string, options: { from?: string; days?: number; now?: Date } = {}) {
  const settings = await getAvailabilitySettings(orgId);
  const now = options.now ?? new Date();
  const days = Math.min(Math.max(options.days ?? 7, 1), 31);
  let start = todayInZone(settings.timezone, now);
  if (options.from) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(options.from);
    if (!match) throw badRequest('Use a date such as 2027-01-31.');
    start = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  }
  const result: DaySlots[] = [];
  if (!settings.openingHours) return { ...settings, days: result };

  const first = zonedTimeToUtc(start.year, start.month, start.day, 0, 0, settings.timezone);
  const busy = await busyBetween(orgId, first, new Date(first.getTime() + (days + 1) * 86_400_000));
  const pad = (value: number) => String(value).padStart(2, '0');
  for (let offset = 0; offset < days; offset++) {
    // Midday UTC of the calendar date avoids any daylight-saving edge when stepping a day at a time.
    const calendar = new Date(Date.UTC(start.year, start.month - 1, start.day + offset, 12));
    const [year, month, day] = [calendar.getUTCFullYear(), calendar.getUTCMonth() + 1, calendar.getUTCDate()];
    const weekday = calendar.getUTCDay();
    const periods = settings.openingHours[String(weekday)] ?? [];
    const slots: DaySlots['slots'] = [];
    for (const [open, close] of periods) {
      for (let minute = open; minute + settings.slotMinutes <= close; minute += settings.slotMinutes) {
        const startsAt = zonedTimeToUtc(year, month, day, Math.floor(minute / 60), minute % 60, settings.timezone);
        const endsAt = new Date(startsAt.getTime() + settings.slotMinutes * 60_000);
        if (startsAt.getTime() <= now.getTime()) continue;
        if (busy.some((item) => item.startsAt < endsAt && item.endsAt > startsAt)) continue;
        slots.push({ startsAt: startsAt.toISOString(), label: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}` });
      }
    }
    result.push({ date: `${year}-${pad(month)}-${pad(day)}`, weekday: WEEKDAYS[weekday], open: periods.length > 0, slots });
  }
  return { ...settings, days: result };
}

/** The next few free times, as text a customer can read. */
export async function nextFreeTimes(orgId: string, count = 3, now = new Date()): Promise<string[]> {
  const { days, timezone } = await freeSlots(orgId, { days: 21, now });
  const times: string[] = [];
  // At most two per day, so the suggestions are spread out.
  for (const day of days) {
    for (const slot of day.slots.slice(0, 2)) {
      times.push(formatInZone(new Date(slot.startsAt), timezone));
      if (times.length >= count) return times;
    }
  }
  return times;
}

/**
 * Whether an AI employee may record a request for this time. Returns null when it may, otherwise
 * a sentence for the customer. People on the team are not held to this (they can book any time).
 */
export async function reasonNotRequestable(orgId: string, start: Date, durationMinutes: number): Promise<string | null> {
  const settings = await getAvailabilitySettings(orgId);
  if (!settings.openingHours) return null;
  if (withinOpeningHours(settings.openingHours, settings.timezone, start, durationMinutes)) return null;
  const next = await nextFreeTimes(orgId);
  return `That time is outside our opening hours.${next.length ? ` The next free times are: ${next.join('; ')}.` : ''}`;
}

export function describeOpeningHours(hours: OpeningHours | null): string[] {
  if (!hours) return [];
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return WEEKDAYS.map((name, index) => {
    const periods = hours[String(index)] ?? [];
    return `${name}: ${periods.length ? periods.map(([open, close]) => `${time(open)}–${time(close)}`).join(', ') : 'closed'}`;
  });
}

// ── Calendar feed ───────────────────────────────────────────────────────────

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Creates (or replaces) the secret calendar link. The link is shown once; only its hash is stored. */
export async function createCalendarLink(session: Session) {
  const token = randomBytes(32).toString('hex');
  await getDb().update(organizations).set({ calendarTokenHash: hashToken(token) }).where(eq(organizations.id, session.orgId));
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'calendar.link_created', { type: 'organization', id: session.orgId, summary: 'Calendar link created (any earlier link stopped working)' });
  return { url: `${config.appUrl}/api/v1/calendar/${token}.ics` };
}

export async function removeCalendarLink(session: Session) {
  await getDb().update(organizations).set({ calendarTokenHash: null }).where(eq(organizations.id, session.orgId));
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'calendar.link_removed', { type: 'organization', id: session.orgId, summary: 'Calendar link switched off' });
  return { ok: true };
}

const icsText = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Lines longer than 75 bytes are folded, as the calendar format requires. */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const pieces: string[] = [];
  let current = '';
  for (const char of line) {
    if (Buffer.byteLength(current + char, 'utf8') > (pieces.length ? 74 : 75)) {
      pieces.push(current);
      current = '';
    }
    current += char;
  }
  pieces.push(current);
  return pieces.join('\r\n ');
}

export async function calendarFeed(rawToken: string): Promise<string> {
  const token = rawToken.replace(/\.ics$/i, '');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError(404, 'not_found', 'Calendar not found');
  const db = getDb();
  const [org] = await db.select({ id: organizations.id, name: organizations.name, suspendedAt: organizations.suspendedAt }).from(organizations).where(eq(organizations.calendarTokenHash, hashToken(token))).limit(1);
  if (!org || org.suspendedAt) throw new ApiError(404, 'not_found', 'Calendar not found');
  const since = new Date(Date.now() - 30 * 86_400_000);
  const rows = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.orgId, org.id), inArray(appointments.status, ['requested', 'confirmed', 'completed']), gt(appointments.endsAt, since)))
    .orderBy(asc(appointments.startsAt))
    .limit(1000);
  const host = new URL(config.appUrl).hostname;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Workforce AI//Appointments//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(`${org.name} appointments`)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT30M', 'X-PUBLISHED-TTL:PT30M'];
  for (const row of rows) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${row.id}@${host}`,
      `DTSTAMP:${icsDate(row.updatedAt ?? row.createdAt)}`,
      `DTSTART:${icsDate(row.startsAt)}`,
      `DTEND:${icsDate(row.endsAt)}`,
      `SUMMARY:${icsText(`${row.status === 'requested' ? '(To confirm) ' : ''}${row.title} — ${row.person}`)}`,
      ...(row.notes ? [`DESCRIPTION:${icsText(row.notes)}`] : []),
      `STATUS:${row.status === 'requested' ? 'TENTATIVE' : 'CONFIRMED'}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
