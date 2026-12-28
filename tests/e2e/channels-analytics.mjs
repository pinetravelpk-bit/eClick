/**
 * Browser run of Channels (SMS, WhatsApp, email), writing to a lead, the WhatsApp inbox and Analytics,
 * against a RUNNING app in offline mode.
 *
 * The app must be started with stand-in addresses for the outside services, which this script serves:
 *
 *   APP_SECRET=… TWILIO_API_BASE=http://127.0.0.1:3212 WHATSAPP_API_BASE=http://127.0.0.1:3213/v21.0 npm start
 *   BASE_URL=http://localhost:3000 node tests/e2e/channels-analytics.mjs
 *
 * Nothing here talks to Twilio or Meta. Every run registers a fresh throw-away organization.
 */
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const TWILIO_PORT = Number(process.env.TWILIO_PORT ?? 3212);
const WHATSAPP_PORT = Number(process.env.WHATSAPP_PORT ?? 3213);
const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/screenshots');
const stamp = Date.now().toString(36);
const owner = { name: 'Sana Tariq', organization: `Lakeview Hotel ${stamp}`, email: `sana-c-${stamp}@example.test`, password: `e2e-${stamp}-password` };
const APP_SECRET = 'stand-in-meta-app-secret';
// A made-up account number in Twilio's format (AC + 32 hex characters); it belongs to nobody.
const FAKE_ACCOUNT_SID = `AC${'0123456789abcdef'.repeat(2)}`;
mkdirSync(SHOTS, { recursive: true });

const results = [];
const problems = [];
async function step(name, run) {
  const started = Date.now();
  try {
    await run();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}\n    ${String(error.message).split('\n').slice(0, 8).join('\n    ')}`);
    throw error;
  }
}
const shot = (page, name, fullPage = true) => page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: 'jpeg', quality: 70, fullPage });
let expectRefusal = false;
function watch(page, label) {
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (expectRefusal && /status of 4\d\d/.test(message.text())) return;
    problems.push(`[${label}] console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`[${label}] page error: ${error.message}`));
  page.on('response', (response) => response.status() >= 500 && problems.push(`[${label}] HTTP ${response.status()} ${response.url()}`));
}
const expectIncludes = (text, part, what) => {
  if (!text.toLowerCase().includes(part.toLowerCase())) throw new Error(`${what}: expected to find "${part}" in:\n${text.slice(0, 1500)}`);
};
const noSidewaysScroll = async (page, what) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`${what} scrolls sideways by ${overflow}px`);
};

// ── Stand-ins for Twilio and Meta ──
const sms = [];
const whatsappOut = [];
const read = (request) => new Promise((resolve) => { let body = ''; request.on('data', (chunk) => (body += chunk)); request.on('end', () => resolve(body)); });
const twilio = http.createServer(async (request, response) => {
  sms.push(Object.fromEntries(new URLSearchParams(await read(request))));
  response.writeHead(201, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ sid: `SM${stamp}${sms.length}`, status: 'queued' }));
});
const meta = http.createServer(async (request, response) => {
  whatsappOut.push(JSON.parse(await read(request)));
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.${stamp}${whatsappOut.length}` }] }));
});
/** Posts to the app's webhook the way Meta does: raw JSON signed with the app secret. */
async function fromWhatsapp(hookUrl, text, phoneNumberId) {
  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, contacts: [{ profile: { name: 'Hamza Sheikh' }, wa_id: '923001234567' }], messages: [{ from: '923001234567', id: `wamid.in.${stamp}.${Math.random()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }],
  });
  const response = await fetch(hookUrl.replace(/^https?:\/\/[^/]+/, BASE), { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}` }, body: raw });
  if (response.status !== 200) throw new Error(`webhook answered ${response.status}: ${await response.text()}`);
}

const browser = await chromium.launch();
try {
  await Promise.all([[twilio, TWILIO_PORT], [meta, WHATSAPP_PORT]].map(([server, port]) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))));
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  watch(page, 'desktop');
  const api = (method, url, data) => page.request.fetch(`${BASE}/api/v1${url}`, { method, data, headers: { origin: BASE } }).then(async (response) => ({ status: response.status(), body: await response.json().catch(() => null) }));
  let hookUrl = '';

  await step('register, add knowledge and activate an AI employee', async () => {
    await page.goto(`${BASE}/register`);
    await page.getByLabel(/^Your name/).fill(owner.name);
    await page.getByLabel(/^Organization name/).fill(owner.organization);
    await page.getByLabel(/^Email/).fill(owner.email);
    await page.getByLabel(/^Password/).fill(owner.password);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL(/\/app/);
    const source = await api('POST', '/knowledge/sources', { title: 'Guest info', content: 'Breakfast is served from 7:00 to 10:30 in the garden room. Parking is free for hotel guests.', visibility: 'public' });
    if (source.status !== 201) throw new Error(`knowledge: ${JSON.stringify(source.body)}`);
    const agent = await api('POST', '/agents', { templateId: 'reception' });
    await api('PATCH', `/agents/${agent.body.data.id}`, { tools: { capture_lead: { enabled: true, approval: 'auto' }, request_appointment: { enabled: false, approval: 'required' }, request_handover: { enabled: true, approval: 'auto' } } });
    const deployed = await api('POST', `/agents/${agent.body.data.id}/deploy`);
    if (deployed.status !== 200) throw new Error(`deploy: ${JSON.stringify(deployed.body)}`);
  });

  await step('channels: nothing is connected at first and voice is labelled as not built', async () => {
    await page.getByRole('link', { name: 'Channels' }).click();
    await page.waitForURL(/\/app\/channels/);
    await page.getByText('Each channel uses your own account').waitFor();
    const text = await page.locator('main').innerText();
    for (const part of ['Each channel uses your own account', 'stand-in servers only', 'Not connected', 'Phone calls / voice', 'Not built', 'Nothing has been sent']) expectIncludes(text, part, 'channels page');
    if ((await page.getByText('Not connected', { exact: true }).count()) !== 3) throw new Error('expected three channels to be "Not connected"');
  });

  await step('a mail server on a private address is refused', async () => {
    const card = page.locator('[data-channel="smtp"]');
    await card.getByRole('button', { name: 'Connect' }).click();
    await card.getByLabel(/^Mail server/).fill('127.0.0.1');
    await card.getByLabel(/^User name/).fill('mailer');
    await card.getByLabel(/^Password/).fill('secret-password');
    await card.getByLabel(/^Sender name/).fill('Lakeview Hotel');
    await card.getByLabel(/^Sender address/).fill('frontdesk@example.test');
    await card.getByText('Switched on', { exact: true }).click();
    expectRefusal = true;
    await card.getByRole('button', { name: 'Save connection' }).click();
    await card.getByText(/private or local network/).waitFor();
    await page.waitForTimeout(400);
    expectRefusal = false;
    await card.getByRole('button', { name: 'Close' }).click();
  });

  await step('connect SMS and send a test message through the stand-in', async () => {
    const card = page.locator('[data-channel="twilio_sms"]');
    await card.getByRole('button', { name: 'Connect' }).click();
    await card.getByLabel(/^Account SID/).fill(FAKE_ACCOUNT_SID);
    await card.getByLabel(/^Auth token/).fill('stand-in-auth-token-0123456789');
    await card.getByLabel(/^From/).fill('+15005550006');
    await card.getByText('Switched on', { exact: true }).click();
    await card.getByRole('button', { name: 'Save connection' }).click();
    await card.getByText('Saved and switched on.').waitFor();
    await card.getByText('On', { exact: true }).waitFor();
    // The stored token is never sent back to the browser.
    if ((await card.getByLabel(/^Auth token/).inputValue()) !== '') throw new Error('the auth token field should be empty after saving');
    await card.getByText('A value is stored.').waitFor();
    await card.getByLabel(/^Send a test SMS to/).fill('+92 300 1234567');
    await card.getByRole('button', { name: 'Send a test message' }).click();
    await card.getByText(/accepted the test message/).waitFor();
    if (sms.length !== 1 || sms[0].To !== '+923001234567' || sms[0].From !== '+15005550006') throw new Error(`stand-in received ${JSON.stringify(sms)}`);
    await page.getByRole('row', { name: /\+923001234567.*Accepted/ }).waitFor();
  });

  await step('connect WhatsApp and get the webhook address for Meta', async () => {
    const card = page.locator('[data-channel="whatsapp_cloud"]');
    await card.getByRole('button', { name: 'Connect' }).click();
    await card.getByLabel(/^Phone number ID/).fill('106540352242922');
    await card.getByLabel(/^Answered by/).selectOption({ index: 1 });
    await card.getByLabel(/^Access token/).fill('EAAG-stand-in-access-token-0123456789');
    await card.getByLabel(/^App secret/).fill(APP_SECRET);
    await card.getByLabel(/^Verify token/).fill('lakeview-verify-phrase');
    await card.getByText('Switched on', { exact: true }).click();
    await card.getByRole('button', { name: 'Save connection' }).click();
    await card.locator('[data-hook-url]').waitFor();
    hookUrl = (await card.locator('[data-hook-url]').innerText()).trim();
    if (!/\/api\/v1\/hooks\/whatsapp\/[A-Za-z0-9_-]{20,}$/.test(hookUrl)) throw new Error(`unexpected webhook address: ${hookUrl}`);
    // Meta's address check: the challenge comes back only with the right phrase.
    const local = hookUrl.replace(/^https?:\/\/[^/]+/, BASE);
    const good = await fetch(`${local}?hub.mode=subscribe&hub.verify_token=lakeview-verify-phrase&hub.challenge=7741`);
    if (good.status !== 200 || (await good.text()) !== '7741') throw new Error('the address check did not return the challenge');
    if ((await fetch(`${local}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status !== 403) throw new Error('a wrong verify token was accepted');
    await shot(page, 't0-channels');
  });

  await step('a WhatsApp message is answered by the AI employee and shows in the inbox', async () => {
    await fromWhatsapp(hookUrl, 'When is breakfast served?', '106540352242922');
    if (whatsappOut.length !== 1 || !whatsappOut[0].text.body.includes('7:00 to 10:30')) throw new Error(`reply sent to the stand-in: ${JSON.stringify(whatsappOut)}`);
    await page.goto(`${BASE}/app/conversations`);
    await page.getByRole('link', { name: /WhatsApp · Hamza Sheikh/ }).click();
    await page.waitForURL(/\/app\/conversations\/[0-9a-f-]{36}/);
    await page.getByText('A WhatsApp conversation').waitFor();
    const text = await page.locator('main').innerText();
    for (const part of ['A WhatsApp conversation', 'When is breakfast served?', '7:00 to 10:30']) expectIncludes(text, part, 'WhatsApp conversation');
  });

  await step('a team member takes over and the reply goes out on WhatsApp', async () => {
    await page.getByRole('button', { name: 'Take over from the AI' }).click();
    await page.getByPlaceholder('Reply as a team member…').fill('Hello Hamza, this is Sana from the front desk.');
    await page.getByRole('button', { name: 'Send reply' }).click();
    await page.locator('main').getByText('Hello Hamza, this is Sana from the front desk.').first().waitFor();
    for (let i = 0; i < 50 && whatsappOut.length < 2; i++) await page.waitForTimeout(100);
    if (whatsappOut.length !== 2 || whatsappOut[1].to !== '923001234567' || whatsappOut[1].text.body !== 'Hello Hamza, this is Sana from the front desk.') throw new Error(`stand-in received ${JSON.stringify(whatsappOut)}`);
    // While a person handles it, the AI stays quiet and the customer's next message appears on its own.
    await fromWhatsapp(hookUrl, 'Thank you, is parking free?', '106540352242922');
    await page.getByText('Thank you, is parking free?').waitFor({ timeout: 20_000 });
    if (whatsappOut.length !== 2) throw new Error('the AI replied although a person had taken over');
    await shot(page, 't1-whatsapp-conversation');
  });

  await step('write to a lead by SMS; without recorded consent it needs a confirmation', async () => {
    await page.goto(`${BASE}/app/leads`);
    await page.getByRole('button', { name: 'Add manually' }).click();
    await page.getByLabel(/^Name/).fill('Ayesha Malik');
    await page.getByLabel(/^Phone/).fill('+92 321 7654321');
    await page.getByLabel(/^What do they need?/).fill('A family room for the first week of March');
    await page.getByRole('button', { name: 'Save lead' }).click();
    await page.getByRole('button', { name: 'Write to Ayesha' }).click();
    const form = page.locator('[data-lead-message]');
    await form.getByLabel(/^Message to Ayesha Malik/).fill('Dear Ayesha, a family room is free from 1 to 7 March.');
    const send = form.getByRole('button', { name: 'Send message' });
    if (!(await send.isDisabled())) throw new Error('sending should wait for the consent confirmation');
    await form.getByText('No consent is recorded for this contact.').click();
    await send.click();
    await form.getByText('The provider accepted the message').waitFor();
    if (sms.length !== 2 || sms[1].To !== '+923217654321' || !sms[1].Body.includes('family room is free')) throw new Error(`stand-in received ${JSON.stringify(sms)}`);
    await shot(page, 't2-lead-message', false);
  });

  await step('analytics count what just happened and the chart answers to the pointer', async () => {
    await page.getByRole('link', { name: 'Analytics' }).click();
    await page.waitForURL(/\/app\/analytics/);
    await page.locator('[data-chart="Conversations per day"] svg').waitFor();
    const tile = (label) => page.locator(`[data-stat="${label}"] [data-stat-value]`).innerText();
    const seen = { conversations: await tile('Conversations'), replies: await tile('AI replies'), rate: await tile('Answered from knowledge'), person: await tile('Reached a person'), leads: await tile('Leads') };
    const expected = { conversations: '1', replies: '1', rate: '100%', person: '1', leads: '1' };
    if (JSON.stringify(seen) !== JSON.stringify(expected)) throw new Error(`tiles show ${JSON.stringify(seen)}, expected ${JSON.stringify(expected)}`);
    const text = await page.locator('main').innerText();
    for (const part of ['Conversations per day', 'How the AI employees replied', 'WhatsApp', 'Messages sent to customers', 'Nothing unanswered in this period']) expectIncludes(text, part, 'analytics page');
    const chart = page.locator('[data-chart="Conversations per day"]');
    const box = await chart.locator('svg').boundingBox();
    await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2);
    await chart.getByRole('status').waitFor();
    expectIncludes(await chart.getByRole('status').innerText(), '1 conversation', 'chart tooltip');
    await shot(page, 't3-analytics');
    await page.getByRole('link', { name: '7 days' }).click();
    await page.waitForURL(/days=7/);
    await page.getByText('Show the daily numbers as a table').click();
    if ((await page.locator('details tbody tr').count()) !== 7) throw new Error('the 7-day table should have 7 rows');
    const csv = await page.request.get(`${BASE}/api/v1/analytics/export?days=7`);
    const body = await csv.text();
    if (csv.status() !== 200 || !body.startsWith('Date,Conversations,AI replies,Answered from knowledge,Leads\r\n') || body.split('\r\n').length < 9) throw new Error(`CSV export: ${csv.status()} ${body.slice(0, 200)}`);
  });

  await step('settings list the channels honestly', async () => {
    await page.goto(`${BASE}/app/settings`);
    await page.getByText('WhatsApp (Meta Cloud API)').waitFor();
    const text = await page.locator('main').innerText();
    for (const part of ['WhatsApp (Meta Cloud API)', 'Connected for this organization', 'Tested against a stand-in server only', 'Phone / voice', 'Calendar link (ICS)']) expectIncludes(text, part, 'integrations list');
  });

  await step('on a phone, channels and analytics fit the screen', async () => {
    const phone = await browser.newContext({ ...devices['iPhone 13'], storageState: await context.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, 'phone');
    await mobile.goto(`${BASE}/app/channels`);
    await mobile.locator('[data-channel="twilio_sms"]').getByRole('button', { name: 'Edit' }).click();
    await mobile.getByText('Sent messages').waitFor();
    await noSidewaysScroll(mobile, '/app/channels');
    await shot(mobile, 't4-channels-phone');
    await mobile.goto(`${BASE}/app/analytics`);
    await mobile.locator('[data-chart="Conversations per day"] svg').waitFor();
    await noSidewaysScroll(mobile, '/app/analytics');
    await shot(mobile, 't5-analytics-phone');
    await mobile.goto(`${BASE}/app/leads`);
    await mobile.getByRole('button', { name: 'Write to Ayesha' }).click();
    await mobile.locator('[data-lead-message]').waitFor();
    await noSidewaysScroll(mobile, '/app/leads');
    await phone.close();
  });
} finally {
  await browser.close();
  twilio.close();
  meta.close();
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} steps passed`);
if (problems.length) console.log(`Browser problems:\n  ${problems.join('\n  ')}`);
process.exit(failed || problems.length ? 1 : 0);
