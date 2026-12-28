import { createHmac } from 'node:crypto';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalisePhoneNumber } from '../src/server/channels';
import { getDb, schema } from '../src/server/db/client';
import { resetRateLimits } from '../src/server/ratelimit';
import { activeAgent, Client, inviteMember, newTenant } from './helpers';

// ── Stand-ins for the outside services. Nothing in this file talks to Meta, Twilio or a real mail server. ──
type Captured = { path: string; headers: http.IncomingHttpHeaders; body: string };
const whatsappCalls: Captured[] = [];
const twilioCalls: Captured[] = [];
const mails: Array<{ from: string; to: string; data: string }> = [];
let whatsappFails = false;
let whatsapp: http.Server;
let twilio: http.Server;
let smtp: net.Server;
let smtpPort = 0;

const collect = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });

beforeAll(async () => {
  whatsapp = http.createServer(async (req, res) => {
    whatsappCalls.push({ path: req.url ?? '', headers: req.headers, body: await collect(req) });
    res.setHeader('Content-Type', 'application/json');
    if (whatsappFails) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: { message: '(#131047) Re-engagement message: more than 24 hours have passed', code: 131047 } }));
    }
    res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${whatsappCalls.length}` }] }));
  });
  twilio = http.createServer(async (req, res) => {
    const body = await collect(req);
    twilioCalls.push({ path: req.url ?? '', headers: req.headers, body });
    res.setHeader('Content-Type', 'application/json');
    if (new URLSearchParams(body).get('To') === '+15005550001') {
      res.statusCode = 400;
      return res.end(JSON.stringify({ code: 21211, message: "The 'To' number is not a valid phone number." }));
    }
    res.statusCode = 201;
    res.end(JSON.stringify({ sid: 'SM0123456789abcdef', status: 'queued' }));
  });
  smtp = net.createServer((socket) => {
    let inData = false;
    let buffer = '';
    const current = { from: '', to: '', data: '' };
    socket.write('220 test ESMTP\r\n');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          mails.push({ ...current });
          socket.write('250 queued\r\n');
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol < 0) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') socket.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (verb === 'AUTH') socket.write(Buffer.from(line.split(' ').pop() ?? '', 'base64').toString('utf8').includes('wrong') ? '535 bad credentials\r\n' : '235 ok\r\n');
        else if (verb === 'MAIL') {
          current.from = line;
          socket.write('250 ok\r\n');
        } else if (verb === 'RCPT') {
          current.to = line;
          socket.write('250 ok\r\n');
        } else if (verb === 'DATA') {
          inData = true;
          socket.write('354 go\r\n');
        } else if (verb === 'QUIT') {
          socket.write('221 bye\r\n');
          socket.end();
        } else socket.write('250 ok\r\n');
      }
    });
  });
  await Promise.all([whatsapp, twilio, smtp].map((server) => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))));
  smtpPort = (smtp.address() as AddressInfo).port;
});
afterAll(async () => {
  await Promise.all([whatsapp, twilio, smtp].map((server) => new Promise((resolve) => server.close(resolve))));
});

beforeEach(() => {
  vi.stubEnv('WHATSAPP_API_BASE', `http://127.0.0.1:${(whatsapp.address() as AddressInfo).port}/v21.0`);
  vi.stubEnv('TWILIO_API_BASE', `http://127.0.0.1:${(twilio.address() as AddressInfo).port}`);
  vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
  whatsappCalls.length = twilioCalls.length = mails.length = 0;
  whatsappFails = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetRateLimits();
});

const APP_SECRET = 'meta-app-secret-for-tests';
const VERIFY = 'verify-token-123';
const smtpSettings = () => ({ host: '127.0.0.1', port: String(smtpPort), username: 'mailer', fromName: 'Lakeview Hotel', fromAddress: 'frontdesk@lakeview.test' });
const twilioSettings = { accountSid: `AC${'0123456789abcdef'.repeat(2)}`, from: '+15005550006' };

async function connectWhatsapp(client: Client, agentId: string, phoneNumberId = '106540352242922') {
  const saved = await client.patch('/channels/whatsapp_cloud', { enabled: true, settings: { phoneNumberId, agentId }, secret: { accessToken: 'EAAG-test-access-token-0123456789', appSecret: APP_SECRET, verifyToken: VERIFY } });
  expect(saved.status).toBe(200);
  return new URL(saved.data.hookUrl).pathname.replace('/api/v1', '');
}

const inbound = (text: string, { from = '923001234567', id = `wamid.IN${Math.random().toString(36).slice(2)}`, phoneNumberId = '106540352242922', type = 'text' } = {}) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550001111', phone_number_id: phoneNumberId }, contacts: [{ profile: { name: 'Hamza Sheikh' }, wa_id: from }], messages: [{ from, id, timestamp: '1700000000', type, ...(type === 'text' ? { text: { body: text } } : { image: { id: 'x' } }) }] } }] }],
});

/** Posts to the webhook the way Meta does: raw JSON with a signature made from the app secret. */
async function deliver(path: string, payload: unknown, secret = APP_SECRET) {
  const raw = JSON.stringify(payload);
  const { handleApi } = await import('../src/server/api/router');
  const response = await handleApi(
    new Request(`http://localhost:3000/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, body: raw }),
  );
  return { status: response.status, body: await response.json() };
}

describe('connecting channels', () => {
  it('nothing is connected at first, and only owners and admins can connect', async () => {
    const { client } = await newTenant('Channels Org');
    const list = await client.get('/channels');
    expect(list.data.map((item: { provider: string; enabled: boolean; configured: boolean }) => [item.provider, item.enabled, item.configured])).toEqual([
      ['smtp', false, false],
      ['whatsapp_cloud', false, false],
      ['twilio_sms', false, false],
    ]);
    const operator = await inviteMember(client, 'operator');
    expect((await operator.client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: 'a'.repeat(32) } })).status).toBe(403);
    // An operator can see which channels are on, but none of the connection details.
    expect((await operator.client.get('/channels')).data[0]).toEqual({ provider: 'smtp', channel: 'email', enabled: false });
    expect((await (await inviteMember(client, 'analyst')).client.get('/channels')).status).toBe(403);
    expect((await client.patch('/channels/telegram', { enabled: true, settings: {} })).status).toBe(404);
  });

  it('credentials are stored encrypted and never returned', async () => {
    const { client } = await newTenant('Secret Org');
    const orgId = (await client.get('/organizations/current')).data.id as string;
    const token = 'twilio-auth-token-0123456789abcdef';
    const saved = await client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: token } });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ enabled: true, settings: twilioSettings, secretsStored: { authToken: true } });
    expect(JSON.stringify((await client.get('/channels')).data)).not.toContain(token);
    const [row] = await getDb().select().from(schema.orgIntegrations).where(eq(schema.orgIntegrations.orgId, orgId));
    expect(row.secret).toMatch(/^v1\./);
    expect(row.secret).not.toContain(token);
    // The export never contains credentials either.
    const exported = await (await client.get('/organizations/current/export')).raw.text();
    expect(exported).toContain('Secret Org');
    expect(exported).not.toContain(token);
    expect(exported).not.toContain(row.secret);

    // Saving again without retyping the secret keeps it.
    const again = await client.patch('/channels/twilio_sms', { enabled: false, settings: { ...twilioSettings, from: '+15005550009' } });
    expect(again.data).toMatchObject({ enabled: false, secretsStored: { authToken: true } });
    expect((await client.delete('/channels/twilio_sms')).status).toBe(200);
    expect((await client.get('/channels')).data[2].configured).toBe(false);
  });

  it('checks the values and refuses a private mail server', async () => {
    const { client } = await newTenant('Validate Org');
    expect((await client.patch('/channels/twilio_sms', { enabled: true, settings: { accountSid: 'nope', from: '+15005550006' }, secret: { authToken: 'a'.repeat(32) } })).error?.message).toMatch(/starts with AC/);
    expect((await client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings })).error?.message).toMatch(/auth token/);
    expect((await client.patch('/channels/smtp', { enabled: true, settings: { ...smtpSettings(), fromAddress: 'not-an-address' } })).status).toBe(400);
    expect((await client.patch('/channels/smtp', { enabled: true, settings: { ...smtpSettings(), fromName: 'Evil\r\nBcc: x@y.z' } })).status).toBe(400);
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'false');
    expect((await client.patch('/channels/smtp', { enabled: true, settings: { ...smtpSettings(), port: '587' } })).error?.message).toMatch(/private or local network/);
    expect((await client.patch('/channels/smtp', { enabled: true, settings: { ...smtpSettings(), host: '8.8.8.8', port: '8025' } })).error?.message).toMatch(/Mail is sent on port/);
  });

  it('cannot store credentials in production without APP_SECRET', async () => {
    const { client } = await newTenant('No Secret Org');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_SECRET', '');
    const refused = await client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: 'a'.repeat(32) } });
    expect(refused.status).toBe(503);
    expect(refused.error?.code).toBe('secret_storage_off');
  });

  it('formats phone numbers', () => {
    expect(normalisePhoneNumber('+92 300 1234567')).toBe('+923001234567');
    expect(normalisePhoneNumber('0092-300-1234567')).toBe('+923001234567');
    expect(normalisePhoneNumber('(+1) 500.555.0006')).toBe('+15005550006');
    expect(normalisePhoneNumber('03001234567')).toBeNull();
    expect(normalisePhoneNumber('+0123')).toBeNull();
  });
});

describe('sending to a customer', () => {
  async function tenantWithLead(name: string, consent = true) {
    const tenant = await newTenant(name);
    const lead = await tenant.client.post('/leads', { name: 'Hamza Sheikh', email: 'hamza@customer.test', phone: '+92 300 1234567', requirement: 'Two rooms in March', consent });
    expect(lead.status).toBe(201);
    return { ...tenant, leadId: lead.data.lead.id as string };
  }

  it('is refused while the channel is not connected', async () => {
    const { client, leadId } = await tenantWithLead('Off Org');
    const refused = await client.post('/messages/send', { leadId, channel: 'email', subject: 'Your enquiry', body: 'Hello' });
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe('channel_off');
    expect((await client.get('/messages/outbound')).data).toHaveLength(0);
  });

  it('email goes through the organization’s own mail server and is recorded', async () => {
    const { client, leadId } = await tenantWithLead('Email Org');
    expect((await client.patch('/channels/smtp', { enabled: true, settings: smtpSettings(), secret: { password: 'right-password' } })).status).toBe(200);
    const sent = await client.post('/messages/send', { leadId, channel: 'email', subject: 'Your enquiry\r\nBcc: someone@else.test', body: 'Dear Hamza,\nWe have two rooms free in March.' });
    expect(sent.status).toBe(201);
    expect(sent.data, JSON.stringify(sent.data)).toMatchObject({ status: 'sent', channel: 'email', recipient: 'hamza@customer.test', provider: 'smtp' });
    expect(mails).toHaveLength(1);
    expect(mails[0].from).toContain('frontdesk@lakeview.test');
    expect(mails[0].to).toContain('hamza@customer.test');
    expect(mails[0].data).toContain('Lakeview Hotel');
    expect(mails[0].data).toMatch(/Subject: Your enquiry Bcc: someone@else\.test/);
    expect(mails[0].data).not.toMatch(/^Bcc:/m);
    expect(mails[0].data).toContain('We have two rooms free in March.');
    const log = (await client.get('/messages/outbound')).data;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ status: 'sent', recipient: 'hamza@customer.test', sentByName: 'Owner' });
    // The audit log names the channel, not the person or the text.
    const audit = (await client.get('/audit')).data;
    expect(audit.some((entry: { action: string }) => entry.action === 'message.sent')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain('hamza@customer.test');
    expect(JSON.stringify(audit)).not.toContain('two rooms free');
  });

  it('a failure is recorded as a failure and shown on the connection', async () => {
    const { client, leadId } = await tenantWithLead('Email Fail Org');
    await client.patch('/channels/smtp', { enabled: true, settings: smtpSettings(), secret: { password: 'wrong' } });
    const sent = await client.post('/messages/send', { leadId, channel: 'email', subject: 'Hi', body: 'Hello' });
    expect(sent.status).toBe(201);
    expect(sent.data.status).toBe('failed');
    expect(sent.data.error).toMatch(/535|credentials|auth/i);
    expect(mails).toHaveLength(0);
    expect((await client.get('/channels')).data[0].lastError).toMatch(/535|credentials|auth/i);
  });

  it('SMS goes through the organization’s Twilio account', async () => {
    const { client, leadId } = await tenantWithLead('SMS Org');
    await client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: 'twilio-auth-token-0123456789abcdef' } });
    const sent = await client.post('/messages/send', { leadId, channel: 'sms', body: 'Your room is ready.' });
    expect(sent.data).toMatchObject({ status: 'sent', recipient: '+923001234567', providerMessageId: 'SM0123456789abcdef' });
    expect(twilioCalls).toHaveLength(1);
    expect(twilioCalls[0].path).toBe(`/2010-04-01/Accounts/${twilioSettings.accountSid}/Messages.json`);
    expect(twilioCalls[0].headers.authorization).toBe(`Basic ${Buffer.from(`${twilioSettings.accountSid}:twilio-auth-token-0123456789abcdef`).toString('base64')}`);
    expect(Object.fromEntries(new URLSearchParams(twilioCalls[0].body))).toEqual({ To: '+923001234567', Body: 'Your room is ready.', From: '+15005550006' });

    const test = await client.post('/channels/twilio_sms/test', { to: '+15005550001' });
    expect(test.data.status).toBe('failed');
    expect(test.data.error).toMatch(/21211/);
  });

  it('a contact who has not agreed to be contacted needs an explicit confirmation', async () => {
    const { client, leadId } = await tenantWithLead('Consent Org', false);
    await client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: 'twilio-auth-token-0123456789abcdef' } });
    const refused = await client.post('/messages/send', { leadId, channel: 'sms', body: 'Hello' });
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe('consent_needed');
    expect(twilioCalls).toHaveLength(0);
    expect((await client.post('/messages/send', { leadId, channel: 'sms', body: 'Hello', acknowledgeNoConsent: true })).data.status).toBe('sent');
  });

  it('another organization’s lead cannot be messaged, and analysts cannot send', async () => {
    const a = await tenantWithLead('Send A');
    const b = await newTenant('Send B');
    await b.client.patch('/channels/twilio_sms', { enabled: true, settings: twilioSettings, secret: { authToken: 'twilio-auth-token-0123456789abcdef' } });
    expect((await b.client.post('/messages/send', { leadId: a.leadId, channel: 'sms', body: 'Hello' })).status).toBe(404);
    const analyst = await inviteMember(a.client, 'analyst');
    expect((await analyst.client.post('/messages/send', { leadId: a.leadId, channel: 'sms', body: 'Hello' })).status).toBe(403);
    expect(twilioCalls).toHaveLength(0);
  });

  it('an approved follow-up draft is emailed only when email is connected and the lead agreed', async () => {
    const tenant = await newTenant('Draft Org');
    const workflow = await tenant.client.post('/workflows', { name: 'Thank you for your enquiry', trigger: 'lead.created', action: 'draft_followup', template: 'Dear {{lead.name}}, thank you for asking about: {{lead.requirement}}', requiresApproval: true });
    expect(workflow.status).toBe(201);
    await tenant.client.patch(`/workflows/${workflow.data.id}`, { enabled: true });

    // Not connected yet: approved, recorded, not sent.
    await tenant.client.post('/leads', { name: 'Ayesha', email: 'ayesha@customer.test', requirement: 'a family room', consent: true });
    const first = (await tenant.client.get('/tasks')).data.find((task: { kind: string }) => task.kind === 'workflow_draft');
    const firstDone = await tenant.client.post(`/tasks/${first.id}/approve`);
    expect(firstDone.data.result).toMatchObject({ delivery: 'not_sent' });
    expect(firstDone.data.result.note).toMatch(/Email is not connected/);

    await tenant.client.patch('/channels/smtp', { enabled: true, settings: smtpSettings(), secret: { password: 'right-password' } });
    await tenant.client.post('/leads', { name: 'Bilal', email: 'bilal@customer.test', requirement: 'airport pickup', consent: true });
    const second = (await tenant.client.get('/tasks')).data.find((task: { kind: string; status: string }) => task.kind === 'workflow_draft' && task.status === 'awaiting_approval');
    expect(mails).toHaveLength(0); // nothing leaves before a person approves
    const secondDone = await tenant.client.post(`/tasks/${second.id}/approve`);
    expect(secondDone.data.result).toMatchObject({ delivery: 'sent' });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toContain('bilal@customer.test');
    expect(mails[0].data).toContain('Dear Bilal, thank you for asking about: airport pickup');

    // No consent: approved but not sent.
    await tenant.client.post('/leads', { name: 'Chand', email: 'chand@customer.test', requirement: 'a quote', consent: false });
    const third = (await tenant.client.get('/tasks')).data.find((task: { kind: string; status: string }) => task.kind === 'workflow_draft' && task.status === 'awaiting_approval');
    expect((await tenant.client.post(`/tasks/${third.id}/approve`)).data.result.note).toMatch(/did not agree/);
    expect(mails).toHaveLength(1);
  });
});

describe('WhatsApp', () => {
  async function tenantOnWhatsapp(name: string) {
    const tenant = await newTenant(name);
    await tenant.client.post('/knowledge/sources', { title: 'Guest info', content: 'Breakfast is served from 7:00 to 10:30 in the garden room.', visibility: 'public' });
    await tenant.client.post('/knowledge/sources', { title: 'Staff notes', content: 'The staff discount code is MARGALLA40.', visibility: 'internal' });
    const agentId = await activeAgent(tenant.client, { request_handover: { enabled: true, approval: 'auto' } });
    const hook = await connectWhatsapp(tenant.client, agentId);
    return { ...tenant, agentId, hook };
  }

  it('Meta’s address check gets the challenge back only with the right verify token', async () => {
    const { hook } = await tenantOnWhatsapp('WA Verify Org');
    const good = await new Client().get(`${hook}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect(good.status).toBe(200);
    expect(await good.raw.text()).toBe('1158201444');
    expect((await new Client().get(`${hook}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status).toBe(403);
    expect((await new Client().get(`/hooks/whatsapp/${'x'.repeat(32)}?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(404);
  });

  it('an incoming message is answered by the AI employee from public knowledge, through the organization’s account', async () => {
    const { client, hook } = await tenantOnWhatsapp('WA Chat Org');
    const result = await deliver(hook, inbound('When is breakfast served?'));
    expect(result.status).toBe(200);
    expect(result.body.data).toEqual({ handled: 1 });
    expect(whatsappCalls).toHaveLength(1);
    expect(whatsappCalls[0].path).toBe('/v21.0/106540352242922/messages');
    expect(whatsappCalls[0].headers.authorization).toBe('Bearer EAAG-test-access-token-0123456789');
    const out = JSON.parse(whatsappCalls[0].body);
    expect(out).toMatchObject({ messaging_product: 'whatsapp', to: '923001234567', type: 'text' });
    expect(out.text.body).toContain('7:00 to 10:30');

    const conversations = (await client.get('/conversations')).data;
    expect(conversations).toHaveLength(1);
    expect(conversations[0]).toMatchObject({ channel: 'whatsapp', title: 'WhatsApp · Hamza Sheikh' });
    // A second message continues the same conversation.
    await deliver(hook, inbound('And is there parking?'));
    expect((await client.get('/conversations')).data).toHaveLength(1);
    expect((await client.get('/messages/outbound')).data.every((item: { automatic: string | null; status: string }) => item.automatic === null && item.status === 'sent')).toBe(true);
  });

  it('internal knowledge is never used for a WhatsApp answer', async () => {
    const { hook } = await tenantOnWhatsapp('WA Internal Org');
    await deliver(hook, inbound('What is the staff discount code?'));
    expect(whatsappCalls).toHaveLength(1);
    expect(whatsappCalls[0].body).not.toContain('MARGALLA40');
  });

  it('a delivery without Meta’s signature, or signed with another secret, is refused', async () => {
    const { client, hook } = await tenantOnWhatsapp('WA Signature Org');
    expect((await deliver(hook, inbound('hello'), 'some-other-secret')).status).toBe(401);
    const unsigned = await new Client().post(hook, inbound('hello'));
    expect(unsigned.status).toBe(401);
    expect(whatsappCalls).toHaveLength(0);
    expect((await client.get('/conversations')).data).toHaveLength(0);
  });

  it('the same message delivered twice is handled once', async () => {
    const { hook } = await tenantOnWhatsapp('WA Repeat Org');
    const payload = inbound('When is breakfast served?', { id: 'wamid.SAME' });
    expect((await deliver(hook, payload)).body.data.handled).toBe(1);
    expect((await deliver(hook, payload)).body.data.handled).toBe(0);
    expect(whatsappCalls).toHaveLength(1);
  });

  it('messages for another phone number are ignored; pictures get a short fixed reply', async () => {
    const { client, hook } = await tenantOnWhatsapp('WA Other Org');
    expect((await deliver(hook, inbound('hello', { phoneNumberId: '999999999999' }))).body.data.handled).toBe(0);
    expect(whatsappCalls).toHaveLength(0);
    await deliver(hook, inbound('', { type: 'image' }));
    expect(JSON.parse(whatsappCalls[0].body).text.body).toMatch(/only read text messages/);
    expect((await client.get('/conversations')).data).toHaveLength(0);
  });

  it('after a handover the AI stays quiet and the team member’s reply goes out on WhatsApp', async () => {
    const { client, hook } = await tenantOnWhatsapp('WA Handover Org');
    await deliver(hook, inbound('I want to talk to a person please'));
    const [conversation] = (await client.get('/conversations')).data;
    expect(conversation.status).toBe('human');
    whatsappCalls.length = 0;
    await deliver(hook, inbound('Are you there?'));
    expect(whatsappCalls).toHaveLength(0); // kept for the team, no automatic reply

    const reply = await client.post(`/conversations/${conversation.id}/messages`, { content: 'Hello Hamza, this is Sana from the front desk.' });
    expect(reply.status).toBe(201);
    expect(reply.data.delivery).toEqual({ status: 'sent', error: '' });
    expect(JSON.parse(whatsappCalls[0].body)).toMatchObject({ to: '923001234567', text: { body: 'Hello Hamza, this is Sana from the front desk.' } });

    // If Meta refuses (for example outside its 24-hour reply window), the team member is told.
    whatsappFails = true;
    const refused = await client.post(`/conversations/${conversation.id}/messages`, { content: 'Following up.' });
    expect(refused.data.delivery.status).toBe('failed');
    expect(refused.data.delivery.error).toMatch(/131047/);
  });

  it('switching the connection off stops the webhook', async () => {
    const { client, hook, agentId } = await tenantOnWhatsapp('WA Off Org');
    await client.patch('/channels/whatsapp_cloud', { enabled: false, settings: { phoneNumberId: '106540352242922', agentId } });
    expect((await deliver(hook, inbound('hello'))).status).toBe(404);
  });

  it('the employee must belong to the organization', async () => {
    const a = await tenantOnWhatsapp('WA Owner A');
    const b = await newTenant('WA Owner B');
    const refused = await b.client.patch('/channels/whatsapp_cloud', { enabled: true, settings: { phoneNumberId: '106540352242922', agentId: a.agentId }, secret: { accessToken: 'EAAG-test-access-token-0123456789', appSecret: APP_SECRET, verifyToken: VERIFY } });
    expect(refused.status).toBe(400);
  });
});
