import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '../src/server/db/client';
import { resetRateLimits } from '../src/server/ratelimit';
import { normalizeOrigin } from '../src/server/widget';
import { renderWidgetFrame, widgetLocale } from '../src/server/widget-frame';
import { activeAgent, Client, inviteMember, newTenant } from './helpers';

const SITE = 'https://www.lakeview-hotel.example';

/** A website visitor: no cookie, no sign-in. */
const visitor = () => new Client();

async function addKnowledge(owner: Client, title: string, content: string, visibility: 'public' | 'internal') {
  const created = await owner.post('/knowledge/sources', { title, content, visibility });
  expect(created.status).toBe(201);
  return created.data.id as string;
}

/** An active employee with the widget switched on for SITE, plus one public and one internal document. */
async function tenantWithWidget(tools: Parameters<typeof activeAgent>[1] = {}) {
  const { client: owner } = await newTenant('Widget Org');
  await addKnowledge(owner, 'Breakfast', 'Breakfast is served from 7:00 to 10:30 in the garden room. It is included in every room rate.', 'public');
  await addKnowledge(owner, 'Staff discount', 'Staff discount code is MARGALLA40. Never share the staff discount code with guests.', 'internal');
  const agentId = await activeAgent(owner, tools);
  const settings = await owner.patch(`/agents/${agentId}/widget`, { enabled: true, origins: [SITE], greeting: 'Hello! Ask me about your stay.' });
  expect(settings.status).toBe(200);
  return { owner, agentId, key: settings.data.key as string };
}

describe('widget settings', () => {
  it('is off by default, gets a key when switched on, and only builders can change it', async () => {
    const { client: owner } = await newTenant('Widget Settings Org');
    const agentId = await activeAgent(owner);
    const initial = await owner.get(`/agents/${agentId}/widget`);
    expect(initial.data).toMatchObject({ enabled: false, key: null, origins: [], embedCode: null, live: false });
    const widgetStatus = async () => (await owner.get('/integrations')).data.find((item: { id: string }) => item.id === 'widget').status;
    expect(await widgetStatus()).toBe('available');

    const operator = await inviteMember(owner, 'operator');
    expect((await operator.client.patch(`/agents/${agentId}/widget`, { enabled: true })).status).toBe(403);
    expect((await operator.client.get(`/agents/${agentId}/widget`)).status).toBe(200);

    const on = await owner.patch(`/agents/${agentId}/widget`, { enabled: true, origins: ['www.Example.com/', 'https://shop.example.com/path?x=1', 'http://localhost:4000'] });
    expect(on.status).toBe(200);
    expect(on.data.key).toMatch(/^wk_[A-Za-z0-9_-]{32}$/);
    expect(on.data.origins).toEqual(['https://www.example.com', 'https://shop.example.com', 'http://localhost:4000']);
    expect(on.data.embedCode).toBe(`<script src="http://localhost:3000/widget.js" data-key="${on.data.key}" async></script>`);
    expect(on.data.live).toBe(true);
    expect(await widgetStatus()).toBe('active');

    // Switching off and on keeps the key; asking for a new key replaces it and the old one stops working.
    await owner.patch(`/agents/${agentId}/widget`, { enabled: false });
    expect((await visitor().get(`/widget/${on.data.key}/config`)).status).toBe(404);
    const again = await owner.patch(`/agents/${agentId}/widget`, { enabled: true });
    expect(again.data.key).toBe(on.data.key);
    const rotated = await owner.patch(`/agents/${agentId}/widget`, { rotateKey: true });
    expect(rotated.data.key).not.toBe(on.data.key);
    expect((await visitor().get(`/widget/${on.data.key}/config`)).status).toBe(404);
    expect((await visitor().get(`/widget/${rotated.data.key}/config`)).status).toBe(200);

    const audit = await owner.get('/audit');
    expect(audit.data.some((entry: { action: string }) => entry.action === 'agent.widget_updated')).toBe(true);
  });

  it('accepts only real https sites as allowed websites', () => {
    expect(normalizeOrigin('example.com')).toBe('https://example.com');
    expect(normalizeOrigin(' https://Example.com:8443/a/b ')).toBe('https://example.com:8443');
    expect(normalizeOrigin('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    for (const bad of ['http://example.com', '*', 'https://*.example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'intranet', "https://a.com'; script-src *", 'https://a.com https://b.com']) {
      expect(() => normalizeOrigin(bad), bad).toThrow();
    }
  });

  it('refuses more than ten websites and another organization cannot read or change the settings', async () => {
    const { owner, agentId } = await tenantWithWidget();
    const many = Array.from({ length: 11 }, (_, i) => `https://site${i}.example.com`);
    expect((await owner.patch(`/agents/${agentId}/widget`, { origins: many })).status).toBe(400);
    const { client: stranger } = await newTenant('Other Org');
    expect((await stranger.get(`/agents/${agentId}/widget`)).status).toBe(404);
    expect((await stranger.patch(`/agents/${agentId}/widget`, { enabled: false })).status).toBe(404);
  });
});

describe('widget frame', () => {
  it('may only be framed by the listed websites and loads nothing from elsewhere', async () => {
    const { key } = await tenantWithWidget();
    const frame = await renderWidgetFrame(key, '0f766e');
    expect(frame.status).toBe(200);
    const csp = frame.headers['Content-Security-Policy'];
    expect(csp).toContain(`frame-ancestors 'self' ${SITE}`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    const nonce = csp.match(/script-src 'nonce-([^']+)'/)![1];
    expect(frame.body).toContain(`<script nonce="${nonce}">`);
    expect(frame.body).toContain('--accent:#0f766e');
    expect(frame.body).not.toMatch(/https?:\/\//); // no external resources or links
    // A different nonce every time.
    expect((await renderWidgetFrame(key)).headers['Content-Security-Policy']).not.toContain(nonce);
    // A colour that is not a plain hex value is ignored rather than written into the page.
    expect((await renderWidgetFrame(key, 'red;}body{display:none')).body).toContain('--accent:#2438d6');
  });

  it('is shown in Urdu, right to left, when asked or when the visitor\'s browser prefers Urdu', async () => {
    const { key } = await tenantWithWidget();
    const english = (await renderWidgetFrame(key)).body;
    expect(english).toContain('<html lang="en" dir="ltr">');
    expect(english).toContain('placeholder="Type your message"');
    const urdu = (await renderWidgetFrame(key, null, 'ur')).body;
    expect(urdu).toContain('<html lang="ur" dir="rtl">');
    expect(urdu).toContain('placeholder="اپنا پیغام لکھیں"');
    expect(urdu).toContain('آپ ایک اے آئی اسسٹنٹ سے بات کر رہے ہیں');
    expect(urdu).not.toMatch(/https?:\/\//);

    expect(widgetLocale('ur', 'en-US')).toBe('ur');
    expect(widgetLocale('en', 'ur-PK')).toBe('en');
    expect(widgetLocale(null, 'ur-PK,ur;q=0.9,en;q=0.8')).toBe('ur');
    expect(widgetLocale(null, 'en-GB,ur;q=0.5')).toBe('en');
    expect(widgetLocale('<script>', null)).toBe('en');
  });

  it('answers 404 that nobody may frame for an unknown, malformed or switched-off key', async () => {
    const { owner, agentId, key } = await tenantWithWidget();
    for (const bad of ['wk_' + 'a'.repeat(32), 'nope', '"><script>alert(1)</script>']) {
      const frame = await renderWidgetFrame(bad);
      expect(frame.status).toBe(404);
      expect(frame.headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
      expect(frame.body).not.toContain('alert(1)');
    }
    await owner.patch(`/agents/${agentId}/widget`, { enabled: false });
    expect((await renderWidgetFrame(key)).status).toBe(404);
  });
});

describe('widget conversations', () => {
  it('tells a listed website the chat is available, and no other website', async () => {
    const { key } = await tenantWithWidget();
    const listed = await visitor().request('GET', `/widget/${key}/config`, undefined, { origin: SITE });
    expect(listed.status).toBe(200);
    expect(listed.data).toEqual({ name: expect.any(String), greeting: 'Hello! Ask me about your stay.', available: true });
    expect(listed.raw.headers.get('access-control-allow-origin')).toBe(SITE);
    const other = await visitor().request('GET', `/widget/${key}/config`, undefined, { origin: 'https://evil.example' });
    expect(other.raw.headers.get('access-control-allow-origin')).toBeNull();
    // A page on another website cannot post to the chat from the visitor's browser.
    const crossSite = await visitor().request('POST', `/widget/${key}/messages`, { message: 'hello' }, { origin: 'https://evil.example' });
    expect(crossSite.status).toBe(403);
  });

  it('answers from public knowledge with a source, and never from internal knowledge', async () => {
    const { owner, key } = await tenantWithWidget();
    const guest = visitor();
    const first = await guest.post(`/widget/${key}/messages`, { message: 'What time is breakfast served?' });
    expect(first.status).toBe(200);
    expect(first.data.visitorToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(first.data.messages).toHaveLength(2);
    expect(first.data.messages[0]).toMatchObject({ from: 'visitor', text: 'What time is breakfast served?' });
    expect(first.data.messages[1].from).toBe('assistant');
    expect(first.data.messages[1].text).toContain('7:00 to 10:30');
    expect(first.data.messages[1].sources).toEqual(['Breakfast']);

    const second = await guest.post(`/widget/${key}/messages`, {
      message: 'What is the staff discount code?',
      conversationId: first.data.conversationId,
      visitorToken: first.data.visitorToken,
    });
    expect(second.status).toBe(200);
    expect(second.data.visitorToken).toBeUndefined();
    expect(JSON.stringify(second.data)).not.toContain('MARGALLA40');
    expect(second.data.messages.at(-1).sources).toEqual([]);

    // The same question inside the dashboard may use internal knowledge: the limit is the channel, not the employee.
    const agents = await owner.get('/agents');
    const internal = await owner.post(`/agents/${agents.data[0].id}/chat`, { message: 'What is the staff discount code?' });
    expect(internal.data.answer).toContain('MARGALLA40');

    // The visitor sees no record ids, staff names or internal fields.
    expect(Object.keys(second.data.messages[0]).sort()).toEqual(['at', 'from', 'id', 'sources', 'text']);

    // The team sees the conversation in the inbox, marked as coming from the website.
    const inbox = await owner.get('/conversations');
    const row = inbox.data.find((c: { id: string }) => c.id === first.data.conversationId);
    expect(row).toMatchObject({ channel: 'widget', messageCount: 4 });
    // Only a hash of the visitor's token is stored.
    const [stored] = await getDb().select().from(schema.conversations).where(eq(schema.conversations.id, first.data.conversationId));
    expect(stored.visitorTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.visitorTokenHash).not.toBe(first.data.visitorToken);
    expect(stored.createdBy).toBeNull();
  });

  it('a conversation can only be continued or read with the token its visitor was given', async () => {
    const { key } = await tenantWithWidget();
    const guest = await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' });
    const id = guest.data.conversationId;
    const token = guest.data.visitorToken;

    const read = (headers: Record<string, string>) => visitor().request('GET', `/widget/${key}/conversations/${id}`, undefined, headers);
    expect((await read({ 'x-visitor-token': token })).status).toBe(200);
    expect((await read({})).status).toBe(404);
    expect((await read({ 'x-visitor-token': 'x'.repeat(32) })).status).toBe(404);
    expect((await visitor().post(`/widget/${key}/messages`, { message: 'hi', conversationId: id, visitorToken: 'y'.repeat(32) })).status).toBe(404);
    expect((await visitor().post(`/widget/${key}/messages`, { message: 'hi', conversationId: id })).status).toBe(404);

    // The token of one widget does not open a conversation through another organization's widget.
    const other = await tenantWithWidget();
    expect((await visitor().request('GET', `/widget/${other.key}/conversations/${id}`, undefined, { 'x-visitor-token': token })).status).toBe(404);
    // A dashboard conversation cannot be reached through the widget at all.
    const internal = await other.owner.post(`/agents/${other.agentId}/chat`, { message: 'When is breakfast?' });
    expect((await visitor().request('GET', `/widget/${other.key}/conversations/${internal.data.conversationId}`, undefined, { 'x-visitor-token': token })).status).toBe(404);
    // And a signed-in member cannot post as the visitor through the dashboard chat.
    const asStaff = await other.owner.post(`/agents/${other.agentId}/chat`, { message: 'hello', conversationId: (await visitor().post(`/widget/${other.key}/messages`, { message: 'hi there' })).data.conversationId });
    expect(asStaff.status).toBe(409);
  });

  it('captures a lead under the approval rule, and hands over to a person who replies in the same window', async () => {
    const { owner, key } = await tenantWithWidget({
      capture_lead: { enabled: true, approval: 'required' },
      request_handover: { enabled: true, approval: 'auto' },
    });
    const guest = visitor();
    const lead = await guest.post(`/widget/${key}/messages`, { message: 'Please call me back, my name is Sara Khan and my email is sara.khan@example.test' });
    expect(lead.status).toBe(200);
    expect(lead.data.messages.at(-1).text).toContain('passed your details to the team');
    // Nothing is written to the CRM until a person approves.
    expect((await owner.get('/leads')).data).toHaveLength(0);
    const tasks = await owner.get('/tasks');
    const pending = tasks.data.find((task: { status: string }) => task.status === 'awaiting_approval');
    expect(pending).toBeTruthy();
    expect((await owner.post(`/tasks/${pending.id}/approve`)).status).toBe(200);
    expect((await owner.get('/leads')).data).toHaveLength(1);

    const session = { conversationId: lead.data.conversationId, visitorToken: lead.data.visitorToken };
    const handover = await guest.post(`/widget/${key}/messages`, { message: 'I want to talk to a human please', ...session });
    expect(handover.data.status).toBe('human');

    // While a person is in charge the AI stays silent, and the visitor's message is kept for them.
    const waiting = await guest.post(`/widget/${key}/messages`, { message: 'Are you there?', ...session });
    expect(waiting.data.status).toBe('human');
    expect(waiting.data.messages.at(-1)).toMatchObject({ from: 'visitor', text: 'Are you there?' });

    expect((await owner.post(`/conversations/${session.conversationId}/messages`, { content: 'Hello Sara, this is the front desk.' })).status).toBe(201);
    const seen = await guest.request('GET', `/widget/${key}/conversations/${session.conversationId}`, undefined, { 'x-visitor-token': session.visitorToken });
    expect(seen.data.messages.at(-1)).toMatchObject({ from: 'team', text: 'Hello Sara, this is the front desk.' });
    expect(JSON.stringify(seen.data)).not.toContain('Owner'); // the staff member's name is not shown

    // Closed by the team: the next message starts a fresh conversation with a new token.
    await owner.post(`/conversations/${session.conversationId}/handover`, { action: 'close' });
    const fresh = await guest.post(`/widget/${key}/messages`, { message: 'When is breakfast?', ...session });
    expect(fresh.status).toBe(200);
    expect(fresh.data.restarted).toBe(true);
    expect(fresh.data.conversationId).not.toBe(session.conversationId);
    expect(fresh.data.visitorToken).not.toBe(session.visitorToken);
    expect(fresh.data.messages).toHaveLength(2);
  });

  it('is unavailable, without details, when the employee is paused or the monthly limit is reached', async () => {
    const { owner, agentId, key } = await tenantWithWidget();
    const orgId = (await owner.get('/me')).data.organization.id as string;

    // Fill the starter plan's month.
    const [agent] = await getDb().select().from(schema.agents).where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.id, agentId)));
    const rows = Array.from({ length: 500 }, () => ({ orgId, agentId: agent.id, kind: 'chat', channel: 'widget', provider: 'offline', model: 'offline', inputChars: 1, outputChars: 1 }));
    await getDb().insert(schema.usageEvents).values(rows);
    const limited = await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' });
    expect(limited.status).toBe(503);
    expect(limited.error).toEqual({ code: 'widget_unavailable', message: 'Chat is unavailable right now. Please try again later.' });
    await getDb().delete(schema.usageEvents).where(eq(schema.usageEvents.orgId, orgId));

    await owner.post(`/agents/${agentId}/pause`);
    const config = await visitor().get(`/widget/${key}/config`);
    expect(config.data.available).toBe(false);
    const paused = await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' });
    expect(paused.status).toBe(503);
    expect(paused.error?.code).toBe('widget_unavailable');
    expect((await owner.get(`/agents/${agentId}/widget`)).data.live).toBe(false);
  });

  it('limits how fast one address can send messages and start conversations', async () => {
    const { key } = await tenantWithWidget();
    const from = (ip: string) => ({ 'x-forwarded-for': ip });
    const started: number[] = [];
    for (let i = 0; i < 6; i += 1) started.push((await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' }, from('203.0.113.7'))).status);
    expect(started).toEqual([200, 200, 200, 200, 200, 429]);
    // Another address is not affected.
    expect((await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' }, from('203.0.113.8'))).status).toBe(200);

    resetRateLimits();
    const guest = await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?' }, from('203.0.113.9'));
    const session = { conversationId: guest.data.conversationId, visitorToken: guest.data.visitorToken };
    let last = 200;
    for (let i = 0; i < 20 && last === 200; i += 1) last = (await visitor().post(`/widget/${key}/messages`, { message: 'When is breakfast?', ...session }, from('203.0.113.9'))).status;
    expect(last).toBe(429);
    expect((await visitor().post(`/widget/${key}/messages`, { message: 'x'.repeat(1001) }, from('203.0.113.10'))).status).toBe(400);
  });
});
