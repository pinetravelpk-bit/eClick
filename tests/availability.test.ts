import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeOpeningHours, normaliseOpeningHours, withinOpeningHours } from '../src/server/availability';
import { resetRateLimits } from '../src/server/ratelimit';
import { activeAgent, Client, inviteMember, newTenant } from './helpers';

afterEach(() => {
  vi.useRealTimers();
  resetRateLimits();
});

// Monday to Friday 09:00–13:00 and 14:00–17:00, Saturday 10:00–12:00.
const HOURS = { 1: [[540, 780], [840, 1020]], 2: [[540, 780], [840, 1020]], 3: [[540, 780], [840, 1020]], 4: [[540, 780], [840, 1020]], 5: [[540, 780], [840, 1020]], 6: [[600, 720]] };

/** The next given weekday (0 = Sunday) at least `minDays` ahead, as a date in Asia/Karachi (UTC+5, no daylight saving). */
function nextWeekday(weekday: number, minDays = 2) {
  const date = new Date(Date.now() + minDays * 86_400_000 + 5 * 3_600_000);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
const karachi = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`);

describe('opening hours', () => {
  it('are checked and tidied', () => {
    expect(normaliseOpeningHours(null)).toBeNull();
    expect(normaliseOpeningHours({})).toBeNull();
    expect(normaliseOpeningHours({ 1: [[840, 1020], [540, 780]], 2: [] })).toEqual({ 1: [[540, 780], [840, 1020]] });
    expect(() => normaliseOpeningHours({ 7: [[0, 60]] })).toThrow(/unknown weekday/);
    expect(() => normaliseOpeningHours({ 1: [[600, 540]] })).toThrow(/closing time/);
    expect(() => normaliseOpeningHours({ 1: [[0, 1500]] })).toThrow(/closing time/);
    expect(() => normaliseOpeningHours({ 1: [[540, 780], [700, 900]] })).toThrow(/overlap/);
    expect(() => normaliseOpeningHours({ 1: [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]] })).toThrow(/at most four/);
    expect(() => normaliseOpeningHours('always')).toThrow();
    expect(describeOpeningHours(HOURS as never)[0]).toBe('Sunday: closed');
    expect(describeOpeningHours(HOURS as never)[1]).toBe('Monday: 09:00–13:00, 14:00–17:00');
  });

  it('decide whether a time is inside them, in the organization’s timezone', () => {
    const monday = nextWeekday(1);
    const hours = HOURS as never;
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(monday, '09:00'), 30)).toBe(true);
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(monday, '12:30'), 30)).toBe(true);
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(monday, '12:45'), 30)).toBe(false); // runs into the lunch break
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(monday, '08:59'), 30)).toBe(false);
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(monday, '17:00'), 30)).toBe(false);
    expect(withinOpeningHours(hours, 'Asia/Karachi', karachi(nextWeekday(0), '10:00'), 30)).toBe(false); // Sunday
    // The same instant is a different local time elsewhere: 09:00 in Karachi is 04:00 in London.
    expect(withinOpeningHours(hours, 'Europe/London', karachi(monday, '09:00'), 30)).toBe(false);
    expect(withinOpeningHours(null, 'Asia/Karachi', karachi(monday, '03:00'), 30)).toBe(true);
  });
});

describe('availability', () => {
  it('only owners and admins set opening hours; everyone on the team can read free times', async () => {
    const { client } = await newTenant('Hours Org');
    expect((await client.get('/availability')).data).toMatchObject({ openingHours: null, slotMinutes: 30, days: [] });
    const saved = await client.patch('/availability', { openingHours: HOURS, slotMinutes: 60 });
    expect(saved.status).toBe(200);
    expect(saved.data.openingHours['6']).toEqual([[600, 720]]);
    expect(saved.data.slotMinutes).toBe(60);
    expect((await client.patch('/availability', { slotMinutes: 37 })).status).toBe(400);
    expect((await client.patch('/availability', { openingHours: { 1: [[600, 540]] } })).status).toBe(400);

    const operator = await inviteMember(client, 'operator');
    expect((await operator.client.patch('/availability', { openingHours: null })).status).toBe(403);
    expect((await operator.client.get('/availability')).status).toBe(200);
    expect((await new Client().get('/availability')).status).toBe(401);
  });

  it('lists free times inside opening hours and leaves out taken ones', async () => {
    const { client } = await newTenant('Slots Org');
    await client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
    await client.patch('/availability', { openingHours: HOURS, slotMinutes: 60 });
    const saturday = nextWeekday(6);
    const before = await client.get(`/availability?from=${saturday}&days=2`);
    expect(before.data.days).toHaveLength(2);
    expect(before.data.days[0]).toMatchObject({ date: saturday, weekday: 'Saturday', open: true });
    expect(before.data.days[0].slots.map((slot: { label: string }) => slot.label)).toEqual(['10:00', '11:00']);
    expect(before.data.days[0].slots[0].startsAt).toBe(karachi(saturday, '10:00').toISOString());
    expect(before.data.days[1]).toMatchObject({ weekday: 'Sunday', open: false, slots: [] });

    // A 30-minute request at 10:30 takes the 10:00–11:00 slot.
    expect((await client.post('/appointments', { title: 'Viewing', person: 'Ayesha', localStart: `${saturday}T10:30`, durationMinutes: 30 })).status).toBe(201);
    const after = await client.get(`/availability?from=${saturday}&days=1`);
    expect(after.data.days[0].slots.map((slot: { label: string }) => slot.label)).toEqual(['11:00']);

    const monday = await client.get(`/availability?from=${nextWeekday(1)}&days=1`);
    expect(monday.data.days[0].slots.map((slot: { label: string }) => slot.label)).toEqual(['09:00', '10:00', '11:00', '12:00', '14:00', '15:00', '16:00']);
    expect((await client.get('/availability?from=tomorrow')).status).toBe(400);
  });

  it('times already past today are not offered', async () => {
    const { client } = await newTenant('Today Org');
    await client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
    await client.patch('/availability', { openingHours: { 0: [[0, 1440]], 1: [[0, 1440]], 2: [[0, 1440]], 3: [[0, 1440]], 4: [[0, 1440]], 5: [[0, 1440]], 6: [[0, 1440]] }, slotMinutes: 120 });
    const today = await client.get('/availability?days=1');
    for (const slot of today.data.days[0].slots) expect(new Date(slot.startsAt).getTime()).toBeGreaterThan(Date.now());
    expect(today.data.days[0].slots.length).toBeLessThanOrEqual(12);
  });

  it('other organizations’ appointments do not block free times', async () => {
    const a = await newTenant('Slots A');
    const b = await newTenant('Slots B');
    for (const tenant of [a, b]) {
      await tenant.client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
      await tenant.client.patch('/availability', { openingHours: HOURS, slotMinutes: 60 });
    }
    const saturday = nextWeekday(6);
    await a.client.post('/appointments', { title: 'Viewing', person: 'A', localStart: `${saturday}T10:00`, durationMinutes: 60 });
    const forB = await b.client.get(`/availability?from=${saturday}&days=1`);
    expect(forB.data.days[0].slots.map((slot: { label: string }) => slot.label)).toEqual(['10:00', '11:00']);
  });
});

describe('an AI employee and opening hours', () => {
  async function tenantWithEmployee(name: string) {
    const tenant = await newTenant(name);
    await tenant.client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
    const agentId = await activeAgent(tenant.client, { request_appointment: { enabled: true, approval: 'auto' } });
    return { ...tenant, agentId };
  }

  it('understands and answers in Urdu and Roman Urdu', async () => {
    const { client, agentId } = await tenantWithEmployee('AI Urdu Org');
    // Open all day, every day, so "tomorrow" is always a day the request can be taken.
    const always = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [[0, 1440]]]));
    await client.patch('/availability', { openingHours: always, slotMinutes: 30 });

    const urdu = await client.post(`/agents/${agentId}/chat`, { message: 'کل شام 5 بجے کی اپائنٹمنٹ چاہیے' });
    expect(urdu.data.actions[0]).toMatchObject({ tool: 'request_appointment', outcome: 'executed' });
    expect(urdu.data.answer).toContain('اپائنٹمنٹ کی درخواست درج کر لی ہے');
    expect(urdu.data.answer).toContain('5:00 pm');
    expect(urdu.data.answer).toContain('تصدیق');

    const roman = await client.post(`/agents/${agentId}/chat`, { message: 'Parson subah 10 baje appointment chahiye' });
    expect(roman.data.actions[0]).toMatchObject({ tool: 'request_appointment', outcome: 'executed' });
    expect(roman.data.answer).toMatch(/appointment ki request darj kar li hai \(.*10:00 am\)/);

    const noTime = await client.post(`/agents/${agentId}/chat`, { message: 'mujhe mulaqat ka time chahiye' });
    expect(noTime.data.actions).toEqual([]);
    expect(noTime.data.answer).toMatch(/tareekh aur waqt batayein/);

    const saved = (await client.get('/appointments')).data;
    expect(saved).toHaveLength(2);
    // 5pm and 10am in Karachi.
    expect(saved.map((item: { startsAt: string }) => item.startsAt.slice(11, 16)).sort()).toEqual(['05:00', '12:00']);

    // Outside opening hours the refusal is in the customer's language and keeps the suggested times.
    await client.patch('/availability', { openingHours: HOURS, slotMinutes: 30 });
    const closed = await client.post(`/agents/${agentId}/chat`, { message: 'کل رات 11 بجے کی اپائنٹمنٹ چاہیے' });
    expect(closed.data.actions[0]).toMatchObject({ tool: 'request_appointment', outcome: 'failed' });
    expect(closed.data.answer).toContain('درخواست درج نہیں ہو سکی');
    expect(closed.data.answer).toContain('اگلے دستیاب اوقات');
  });

  it('takes a request inside opening hours and declines one outside, suggesting free times', async () => {
    const { client, agentId } = await tenantWithEmployee('AI Hours Org');
    await client.patch('/availability', { openingHours: HOURS, slotMinutes: 30 });
    const sunday = nextWeekday(0);
    const closed = await client.post(`/agents/${agentId}/chat`, { message: `I would like to book an appointment on ${sunday} 11:00` });
    expect(closed.status).toBe(200);
    expect(closed.data.actions[0]).toMatchObject({ tool: 'request_appointment', outcome: 'failed' });
    expect(closed.data.answer).toMatch(/outside our opening hours/);
    expect(closed.data.answer).toMatch(/The next free times are: /);
    expect((await client.get('/appointments')).data).toHaveLength(0);

    const monday = nextWeekday(1);
    const open = await client.post(`/agents/${agentId}/chat`, { message: `Please book an appointment on ${monday} 11:00` });
    expect(open.data.actions[0]).toMatchObject({ tool: 'request_appointment', outcome: 'executed' });
    const saved = (await client.get('/appointments')).data;
    expect(saved).toHaveLength(1);
    expect(saved[0].startsAt).toBe(karachi(monday, '11:00').toISOString());
  });

  it('with no opening hours set, any future time may be requested (as before)', async () => {
    const { client, agentId } = await tenantWithEmployee('AI No Hours Org');
    const sunday = nextWeekday(0);
    const result = await client.post(`/agents/${agentId}/chat`, { message: `Book an appointment on ${sunday} 03:00` });
    expect(result.data.actions[0]).toMatchObject({ outcome: 'executed' });
  });

  it('when approval is required, a request outside opening hours never becomes a task', async () => {
    const tenant = await newTenant('AI Approval Hours Org');
    await tenant.client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
    const agentId = await activeAgent(tenant.client, { request_appointment: { enabled: true, approval: 'required' } });
    await tenant.client.patch('/availability', { openingHours: HOURS });
    const result = await tenant.client.post(`/agents/${agentId}/chat`, { message: `Book an appointment on ${nextWeekday(0)} 11:00` });
    expect(result.data.actions[0]).toMatchObject({ outcome: 'failed' });
    expect((await tenant.client.get('/tasks')).data).toHaveLength(0);
  });

  it('the team can still add an appointment outside opening hours by hand', async () => {
    const { client } = await tenantWithEmployee('Manual Hours Org');
    await client.patch('/availability', { openingHours: HOURS });
    expect((await client.post('/appointments', { title: 'Late visit', person: 'Bilal', localStart: `${nextWeekday(0)}T22:00`, durationMinutes: 30 })).status).toBe(201);
  });
});

describe('calendar link', () => {
  it('gives calendar apps a read-only feed, and can be replaced or switched off', async () => {
    const { client } = await newTenant('Calendar Org');
    await client.patch('/organizations/current', { timezone: 'Asia/Karachi' });
    const saturday = nextWeekday(6);
    const made = await client.post('/appointments', { title: 'Site visit; with, commas', person: 'Ayesha Khan', localStart: `${saturday}T10:00`, durationMinutes: 45, notes: 'Bring the plans.\nGate 2.' });
    const cancelled = await client.post('/appointments', { title: 'Cancelled one', person: 'Nobody', localStart: `${saturday}T15:00`, durationMinutes: 30 });
    await client.patch(`/appointments/${cancelled.data.id}`, { status: 'cancelled' });

    expect((await client.get('/availability')).data.hasCalendarLink).toBe(false);
    const link = await client.post('/calendar/link');
    expect(link.status).toBe(201);
    const path = new URL(link.data.url).pathname.replace('/api/v1', '');
    expect(path).toMatch(/^\/calendar\/[a-f0-9]{64}\.ics$/);
    expect((await client.get('/availability')).data.hasCalendarLink).toBe(true);

    // No sign-in is needed (or used): the link is the key.
    const feed = await new Client().get(path);
    expect(feed.status).toBe(200);
    expect(feed.raw.headers.get('content-type')).toContain('text/calendar');
    const text = await feed.raw.text();
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(text.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    const unfolded = text.replace(/\r\n /g, '');
    expect(unfolded).toContain(`UID:${made.data.id}@`);
    const stamp = karachi(saturday, '10:00').toISOString().replace(/[-:]/g, '').replace('.000', '');
    expect(unfolded).toContain(`DTSTART:${stamp}`);
    expect(unfolded).toContain('SUMMARY:(To confirm) Site visit\\; with\\, commas — Ayesha Khan');
    expect(unfolded).toContain('DESCRIPTION:Bring the plans.\\nGate 2.');
    expect(unfolded).toContain('STATUS:TENTATIVE');
    expect(unfolded).not.toContain('Cancelled one');
    for (const line of text.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);

    await client.patch(`/appointments/${made.data.id}`, { status: 'confirmed' });
    expect(await (await new Client().get(path)).raw.text()).toContain('STATUS:CONFIRMED');

    // A new link replaces the old one.
    const second = await client.post('/calendar/link');
    expect((await new Client().get(path)).status).toBe(404);
    const secondPath = new URL(second.data.url).pathname.replace('/api/v1', '');
    expect((await new Client().get(secondPath)).status).toBe(200);
    expect((await client.delete('/calendar/link')).status).toBe(200);
    expect((await new Client().get(secondPath)).status).toBe(404);
    expect((await new Client().get('/calendar/not-a-token.ics')).status).toBe(404);
    expect((await new Client().get(`/calendar/${'0'.repeat(64)}.ics`)).status).toBe(404);
  });

  it('only owners and admins can create the link', async () => {
    const { client } = await newTenant('Calendar Roles Org');
    const operator = await inviteMember(client, 'operator');
    expect((await operator.client.post('/calendar/link')).status).toBe(403);
    expect((await operator.client.delete('/calendar/link')).status).toBe(403);
  });
});
