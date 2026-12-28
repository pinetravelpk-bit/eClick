/**
 * Browser run of the website chat widget and of password recovery, against a RUNNING app (offline mode).
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/widget-account.mjs
 *
 * The script starts two small "customer websites" on local ports: one that is put on the employee's list
 * of allowed websites and one that is not. Both paste the same snippet.
 *
 * Email: if the app was started with SMTP_URL=smtp://127.0.0.1:<port> and MAIL_FROM set, pass the same
 * port as SMTP_PORT. The script then runs a local mail server on it, receives the reset email and follows
 * the link. Without SMTP_PORT it checks that the app says plainly that no email can be sent.
 *
 * Every run registers a fresh throw-away organization. Screenshots are written to docs/screenshots.
 */
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const SMTP_PORT = Number(process.env.SMTP_PORT ?? 0);
const ALLOWED_PORT = Number(process.env.SITE_PORT ?? 3201);
const BLOCKED_PORT = ALLOWED_PORT + 1;
const ALLOWED_SITE = `http://127.0.0.1:${ALLOWED_PORT}`;
const BLOCKED_SITE = `http://127.0.0.1:${BLOCKED_PORT}`;
const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/screenshots');
const stamp = Date.now().toString(36);
const owner = { name: 'Ayesha Malik', organization: `Lakeview Hotel ${stamp}`, email: `owner-${stamp}@example.test`, password: `e2e-${stamp}-password` };
const member = { name: 'Bilal Ahmed', email: `operator-${stamp}@example.test`, password: `e2e-${stamp}-member-pw` };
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
/** Set while a step deliberately sends something the server must refuse, so that refusal is not counted as a problem. */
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
  if (!text.toLowerCase().includes(part.toLowerCase())) throw new Error(`${what}: expected to find "${part}" in:\n${text}`);
};
const expectExcludes = (text, part, what) => {
  if (text.toLowerCase().includes(part.toLowerCase())) throw new Error(`${what}: did not expect "${part}" in:\n${text}`);
};

/** Calls the app's API from inside a signed-in page, the way the app's own screens do. */
const apiCall = (page, method, apiPath, body) =>
  page.evaluate(
    async ([m, p, b]) => {
      const response = await fetch(`/api/v1${p}`, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
      const payload = await response.json();
      if (!response.ok) throw new Error(`${m} ${p} → ${response.status} ${payload.error?.message ?? ''}`);
      return payload.data;
    },
    [method, apiPath, body],
  );

// ── Two stand-in customer websites ────────────────────────────────────────────────────────────────
let snippet = '';
const sitePage = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.5 Georgia,serif;margin:0;padding:40px;background:#fdf8ee;color:#2b2118}button{all:unset;background:#c0392b;color:#fff;padding:30px;font-size:40px}h1{font-size:34px}</style></head>
<body><h1>${title}</h1><p>A stand-in customer website used by the browser test. Its own styles are deliberately loud, to show they do not leak into the chat.</p>
<button type="button">The site's own button</button>
${snippet}
</body></html>`;
const framePage = (src) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Frame attempt</title></head><body><h1>Trying to frame the chat directly</h1><iframe id="direct" src="${src}" width="380" height="520"></iframe></body></html>`;
let directFrameSrc = '';
function site(port, title) {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(request.url === '/frame' ? framePage(directFrameSrc) : sitePage(title));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

// ── A local mail server, only when the app was started with SMTP pointing at it ───────────────────
const inbox = [];
function mailServer(port) {
  const server = net.createServer((socket) => {
    let inData = false;
    let buffer = '';
    let to = '';
    socket.write('220 test ESMTP\r\n');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (inData) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end === -1) return;
        inbox.push({ to, body: buffer.slice(0, end).replace(/=\r\n/g, '').replace(/=3D/g, '=') });
        buffer = buffer.slice(end + 5);
        inData = false;
        socket.write('250 queued\r\n');
      }
      let newline;
      while (!inData && (newline = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (command === 'EHLO') socket.write('250-test\r\n250 8BITMIME\r\n');
        else if (command === 'RCPT') { to = line; socket.write('250 ok\r\n'); }
        else if (command === 'DATA') { inData = true; socket.write('354 go ahead\r\n'); }
        else if (command === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
async function waitForMail(address, pattern) {
  for (let i = 0; i < 50; i += 1) {
    const message = [...inbox].reverse().find((item) => item.to.includes(address) && pattern.test(item.body));
    if (message) return message.body.match(pattern)[0];
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No email for ${address} arrived at the local mail server.`);
}

/** The chat window inside the widget's frame on a customer page. */
const chatFrame = (page) => page.frameLocator('[data-workforce-widget] iframe');
async function widgetSay(page, text, frame = chatFrame(page)) {
  const before = await frame.locator('#log [data-stored]').count();
  await frame.locator('#input').fill(text);
  await frame.getByRole('button', { name: 'Send' }).click();
  // The visitor's own message is stored first; the "sending" copy disappears once the reply (if any) is shown with it.
  await frame.locator('#log [data-stored]').nth(before).waitFor();
  await frame.locator('#log .pending').waitFor({ state: 'detached' });
  return frame;
}
const lastBubble = async (frame, from) => (await frame.locator(`#log [data-from="${from}"]`).last().innerText()).trim();

const servers = [await site(ALLOWED_PORT, 'Lakeview Hotel'), await site(BLOCKED_PORT, 'Somebody else’s website')];
if (SMTP_PORT) servers.push(await mailServer(SMTP_PORT));

const browser = await chromium.launch();
let failed = false;
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  watch(page, 'dashboard');
  page.on('dialog', (dialog) => dialog.accept());
  let agentId = '';
  let key = '';

  await step('set up: workspace, public and internal knowledge, an active employee', async () => {
    await page.goto(`${BASE}/register`);
    await page.getByLabel('Your name').fill(owner.name);
    await page.getByLabel('Organization name').fill(owner.organization);
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL('**/app');
    await apiCall(page, 'POST', '/knowledge/sources', { title: 'Breakfast', content: 'Breakfast is served from 7:00 to 10:30 in the garden room. It is included in every room rate.', visibility: 'public' });
    await apiCall(page, 'POST', '/knowledge/sources', { title: 'Staff discount', content: 'Staff discount code is MARGALLA40. Never share the staff discount code with guests.', visibility: 'internal' });
    const agent = await apiCall(page, 'POST', '/agents', { templateId: 'reception' });
    agentId = agent.id;
    await apiCall(page, 'PATCH', `/agents/${agentId}`, {
      tools: { capture_lead: { enabled: true, approval: 'required' }, request_appointment: { enabled: false, approval: 'required' }, request_handover: { enabled: true, approval: 'auto' } },
    });
    await apiCall(page, 'POST', `/agents/${agentId}/deploy`);
  });

  await step('website chat is off by default and is switched on in the builder', async () => {
    await page.goto(`${BASE}/app/employees/${agentId}`);
    await page.getByRole('tab', { name: 'Website chat' }).click();
    const panel = page.locator('[data-widget-settings]');
    await panel.getByText('Off', { exact: true }).waitFor();
    if (await panel.locator('[data-widget-snippet]').count()) throw new Error('A snippet is shown while the chat is off');
    await panel.getByText('1 of 2 public').waitFor();
    await shot(page, '20-widget-settings-off-desktop');

    // An address that is not a real https website is refused with a clear message.
    await panel.getByRole('switch').check({ force: true });
    expectRefusal = true;
    await panel.locator('[data-widget-origins]').fill('http://insecure.example.com');
    await panel.locator('[data-widget-save]').click();
    await panel.getByText(/must start with https/).waitFor();
    expectRefusal = false;

    await panel.locator('[data-widget-origins]').fill(`${ALLOWED_SITE}/some/page`);
    await panel.locator('[data-widget-greeting]').fill('Hello! Ask me about your stay at Lakeview.');
    await panel.locator('[data-widget-save]').click();
    await panel.getByText('Website chat settings saved.').waitFor();
    await panel.getByText('Live', { exact: true }).waitFor();
    // The address was reduced to the site itself.
    if ((await panel.locator('[data-widget-origins]').inputValue()) !== ALLOWED_SITE) throw new Error('The saved website was not normalised to its origin');
    snippet = await panel.locator('[data-widget-snippet]').inputValue();
    key = snippet.match(/data-key="(wk_[A-Za-z0-9_-]{32})"/)?.[1] ?? '';
    if (!key || !snippet.includes(`${BASE}/widget.js`)) throw new Error(`Unexpected snippet: ${snippet}`);
    directFrameSrc = `${BASE}/widget/${key}`;
    // The customer site uses its own colour, to check the option.
    snippet = snippet.replace(' async>', ' data-color="#0f766e" async>');
    await shot(page, '21-widget-settings-on-desktop');
  });

  await step('the preview in the builder is the real chat', async () => {
    const panel = page.locator('[data-widget-settings]');
    await panel.locator('[data-widget-preview-toggle]').click();
    const frame = page.frameLocator('[data-widget-preview]');
    await frame.getByText('Hello! Ask me about your stay at Lakeview.').waitFor();
    await widgetSay(page, 'When is breakfast?', frame);
    expectIncludes(await lastBubble(frame, 'assistant'), '7:00 to 10:30', 'Preview answer');
    await panel.locator('[data-widget-preview]').scrollIntoViewIfNeeded();
    await shot(page, '22-widget-preview-desktop', false);
  });

  const visitorContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const visitor = await visitorContext.newPage();
  watch(visitor, 'customer site');

  await step('on the listed website the chat opens and answers from public knowledge only', async () => {
    await visitor.goto(`${ALLOWED_SITE}/`);
    const launcher = visitor.locator('[data-workforce-widget] button.launcher');
    await launcher.waitFor();
    // The site's own "button { all: unset; … }" rule must not reach the launcher.
    const size = await launcher.evaluate((el) => ({ width: el.offsetWidth, radius: getComputedStyle(el).borderRadius, colour: getComputedStyle(el).backgroundColor }));
    if (size.width !== 56 || size.radius !== '50%' || size.colour !== 'rgb(15, 118, 110)') throw new Error(`Launcher was restyled by the page: ${JSON.stringify(size)}`);
    if (await visitor.locator('[data-workforce-widget] iframe').count()) throw new Error('The chat frame was loaded before the visitor asked for it');
    await shot(visitor, '23-widget-closed-customer-site', false);

    await launcher.click();
    const frame = chatFrame(visitor);
    await frame.getByText('Hello! Ask me about your stay at Lakeview.').waitFor();
    await frame.getByText('You are chatting with an AI assistant').waitFor();
    await widgetSay(visitor, 'What time is breakfast served?');
    const answer = await lastBubble(frame, 'assistant');
    expectIncludes(answer, '7:00 to 10:30', 'Website answer');
    expectIncludes(answer, 'Source: Breakfast', 'Website answer names its source');

    await widgetSay(visitor, 'What is the staff discount code?');
    expectExcludes(await frame.locator('#log').innerText(), 'MARGALLA40', 'Internal knowledge on the website');
    await shot(visitor, '24-widget-open-customer-site', false);
  });

  await step('markup typed by a visitor is shown as text, in the widget and in the inbox', async () => {
    const frame = chatFrame(visitor);
    await widgetSay(visitor, '<img src=x onerror="document.title=\'pwned\'"> <b>bold?</b>');
    expectIncludes(await lastBubble(frame, 'visitor'), '<b>bold?</b>', 'Visitor markup is literal text');
    if (await frame.locator('#log img, #log b').count()) throw new Error('Visitor markup was rendered as HTML in the widget');
  });

  let conversationUrl = '';
  await step('a lead waits for approval, and a request for a person reaches the inbox', async () => {
    const frame = chatFrame(visitor);
    await widgetSay(visitor, 'I am interested in a room next month. My name is Sara Khan and my email is sara.khan@example.test');
    expectIncludes(await lastBubble(frame, 'assistant'), 'passed your details to the team', 'Lead reply');
    // Nothing was handed over yet: the lead alone does not pause the AI.
    if ((await frame.locator('#status').innerText()).trim()) throw new Error('The chat was handed over before the visitor asked for a person');
    await widgetSay(visitor, 'I would like to talk to a human please');
    expectIncludes(await lastBubble(frame, 'assistant'), 'team member', 'Handover reply');
    await frame.getByText('A team member has been asked to help and will reply here.').waitFor();

    await page.goto(`${BASE}/app/leads`);
    await page.getByText('sara.khan@example.test').waitFor({ state: 'detached' });
    await page.goto(`${BASE}/app/tasks`);
    await page.getByText(/Sara Khan/).first().waitFor();

    await page.goto(`${BASE}/app/conversations`);
    const row = page.getByRole('link', { name: /What time is breakfast served\?/ });
    await row.getByText('Website', { exact: true }).waitFor();
    await shot(page, '25-inbox-website-conversation-desktop');
    await row.click();
    await page.waitForURL('**/app/conversations/*');
    conversationUrl = page.url();
    await page.getByText('Started by an anonymous visitor on your website.').waitFor();
    if (await page.locator('[data-message] img, [data-message] b').count()) throw new Error('Visitor markup was rendered as HTML in the inbox');
    if ((await page.title()).includes('pwned')) throw new Error('Visitor markup ran as script in the inbox');
  });

  await step('a team member replies and the visitor sees it in the same window', async () => {
    const frame = chatFrame(visitor);
    await page.getByPlaceholder('Reply as a team member…').fill('Hello Sara, this is the front desk. How can I help?');
    await page.getByRole('button', { name: 'Send reply' }).click();
    await page.locator('[data-message="operator"]').getByText('Hello Sara, this is the front desk.').waitFor();
    // The widget checks for new messages every few seconds.
    await frame.locator('#log [data-from="team"]').getByText('Hello Sara, this is the front desk.').waitFor({ timeout: 15000 });
    expectIncludes(await lastBubble(frame, 'team'), 'Team member', 'Team reply label');
    expectExcludes(await frame.locator('#log').innerText(), owner.name, 'Staff name shown to the visitor');

    // The visitor writes again: the AI stays silent and the message reaches the open inbox page on its own.
    await widgetSay(visitor, 'Do you have a room for Friday?');
    await page.locator('[data-message="user"]').getByText('Do you have a room for Friday?').waitFor({ timeout: 15000 });
    await shot(visitor, '26-widget-team-reply-customer-site', false);
    await shot(page, '27-conversation-website-handover-desktop');
  });

  await step('the conversation survives a page reload on the customer site', async () => {
    await visitor.reload();
    await visitor.locator('[data-workforce-widget] button.launcher').click();
    await chatFrame(visitor).locator('#log [data-from="team"]').getByText('Hello Sara, this is the front desk.').waitFor();
  });

  await step('a website that is not listed shows nothing and cannot frame the chat', async () => {
    const strangerContext = await browser.newContext();
    const stranger = await strangerContext.newPage();
    const warnings = [];
    stranger.on('console', (message) => warnings.push(message.text()));
    await stranger.goto(`${BLOCKED_SITE}/`);
    await stranger.waitForTimeout(1500);
    if (await stranger.locator('[data-workforce-widget]').count()) throw new Error('The chat button appeared on a website that is not listed');
    if (!warnings.some((text) => text.includes('not on the allowed list'))) throw new Error(`No explanation in the console. Got: ${warnings.join(' | ')}`);

    // Pointing a frame straight at the chat is stopped by the browser.
    await stranger.goto(`${BLOCKED_SITE}/frame`);
    await stranger.waitForTimeout(1500);
    const direct = stranger.frames().find((frame) => frame !== stranger.mainFrame());
    const loaded = direct ? await direct.locator('#log').count().catch(() => 0) : 0;
    if (loaded) throw new Error('The chat loaded inside a frame on a website that is not listed');
    if (!warnings.some((text) => /frame-ancestors|Refused to frame|violates/i.test(text))) throw new Error(`The browser did not report blocking the frame. Got: ${warnings.join(' | ')}`);

    // The same direct frame on the listed website works.
    await stranger.goto(`${ALLOWED_SITE}/frame`);
    await stranger.frameLocator('#direct').locator('#log').waitFor();
    await strangerContext.close();
  });

  await step('on a phone the chat fills the screen and closes again', async () => {
    const mobile = await browser.newContext({ ...devices['iPhone 13'] });
    const phone = await mobile.newPage();
    watch(phone, 'customer site (phone)');
    await phone.goto(`${ALLOWED_SITE}/`);
    await phone.locator('[data-workforce-widget] button.launcher').click();
    const frame = chatFrame(phone);
    await widgetSay(phone, 'When is breakfast?');
    expectIncludes(await lastBubble(frame, 'assistant'), '7:00 to 10:30', 'Phone answer');
    const box = await phone.locator('[data-workforce-widget] .panel').boundingBox();
    const viewport = phone.viewportSize();
    if (Math.abs(box.width - viewport.width) > 1 || Math.abs(box.height - viewport.height) > 1) throw new Error(`The chat does not fill the phone screen: ${JSON.stringify(box)} vs ${JSON.stringify(viewport)}`);
    const overflow = await frame.locator('body').evaluate((el) => el.ownerDocument.documentElement.scrollWidth - el.ownerDocument.documentElement.clientWidth);
    if (overflow > 1) throw new Error(`The chat window scrolls sideways by ${overflow}px on a phone`);
    await shot(phone, 'm8-widget-open-mobile', false);
    await frame.getByRole('button', { name: 'Close chat' }).click();
    await phone.locator('[data-workforce-widget] .panel').waitFor({ state: 'hidden' });
    await phone.locator('[data-workforce-widget] button.launcher').waitFor({ state: 'visible' });
    await mobile.close();
  });

  await step('pausing the employee takes the chat off the website', async () => {
    await apiCall(page, 'POST', `/agents/${agentId}/pause`);
    const fresh = await browser.newContext();
    const tab = await fresh.newPage();
    await tab.goto(`${ALLOWED_SITE}/`);
    await tab.waitForTimeout(1500);
    if (await tab.locator('[data-workforce-widget]').count()) throw new Error('The chat button is still shown while the employee is paused');
    await fresh.close();
    await page.goto(`${BASE}/app/employees/${agentId}`);
    await page.getByRole('tab', { name: 'Website chat' }).click();
    await page.getByText('On, but not answering').waitFor();
    await page.getByText('Visitors cannot chat yet').waitFor();
    await apiCall(page, 'POST', `/agents/${agentId}/deploy`);
  });

  // ── Password recovery ───────────────────────────────────────────────────────────────────────────
  const anonymous = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  const guest = await anonymous.newPage();
  watch(guest, 'signed out');
  const newOwnerPassword = `e2e-${stamp}-new-owner-pw`;

  await step(SMTP_PORT ? 'forgot password: the emailed link sets a new password' : 'forgot password: without email the app says so plainly', async () => {
    await guest.goto(`${BASE}/login`);
    await guest.getByRole('link', { name: 'Forgot your password?' }).click();
    await guest.waitForURL('**/forgot-password');
    await shot(guest, '28-forgot-password-desktop');
    await guest.getByLabel('Email').fill(owner.email);
    await guest.getByRole('button', { name: 'Send reset link' }).click();
    if (!SMTP_PORT) {
      const result = guest.locator('[data-reset-result]');
      await result.waitFor();
      const mode = await result.getAttribute('data-reset-result');
      if (mode === 'smtp') throw new Error('The app claims to email reset links, but this run was started without SMTP_PORT');
      await guest.getByText('Email is not set up on this server').waitFor();
      expectExcludes(await result.innerText(), 'on its way', 'No promise of an email');
      await shot(guest, '29-forgot-password-no-email-desktop');
      return;
    }
    await guest.getByText('Check your email').waitFor();
    const link = await waitForMail(owner.email, /https?:\/\/[^\s]+\/reset-password\/[a-f0-9]{64}/);
    await guest.goto(link);
    await guest.getByRole('heading', { name: 'Choose a new password' }).waitFor();
    await shot(guest, '28b-reset-password-desktop');
    await guest.getByLabel(/^New password/).fill(newOwnerPassword);
    await guest.getByLabel('Repeat new password').fill('something-else-entirely');
    await guest.getByRole('button', { name: 'Change password' }).click();
    await guest.getByText('The two passwords are not the same.').waitFor();
    await guest.getByLabel('Repeat new password').fill(newOwnerPassword);
    await guest.getByRole('button', { name: 'Change password' }).click();
    await guest.locator('[data-reset-done]').waitFor();
    // The link is used up.
    await guest.goto(link);
    await guest.getByRole('heading', { name: 'This reset link is no longer valid' }).waitFor();
    // The owner's open dashboard was signed out by the reset; the new password signs in.
    await page.goto(`${BASE}/app`);
    await page.waitForURL('**/login**');
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(newOwnerPassword);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/app');
    owner.password = newOwnerPassword;
  });

  await step('a team member gets back in with a reset link created by the owner', async () => {
    // Invite a member and let them join.
    await page.goto(`${BASE}/app/team`);
    await page.getByLabel('Email').fill(member.email);
    await page.getByRole('button', { name: SMTP_PORT ? 'Send invitation' : 'Create invitation link' }).click();
    const invitation = await page.locator('[data-shared-link="invitation"]').inputValue();
    expectIncludes(await page.locator('[data-link-note]').innerText(), SMTP_PORT ? 'was emailed to them' : 'No email was sent', 'Invitation note');
    if (SMTP_PORT) {
      const emailed = await waitForMail(member.email, /https?:\/\/[^\s]+\/invite\/[a-f0-9]{64}/);
      if (emailed !== invitation) throw new Error('The emailed invitation link differs from the one shown');
    }
    const joining = await browser.newContext();
    const joiner = await joining.newPage();
    await joiner.goto(invitation);
    await joiner.getByLabel('Your name').fill(member.name);
    await joiner.getByLabel('Password').fill(member.password);
    await joiner.getByRole('button', { name: /^Join / }).click();
    await joiner.waitForURL('**/app');

    await page.reload();
    const row = page.getByRole('row', { name: new RegExp(member.name) });
    await row.getByRole('button', { name: 'Reset password' }).click();
    const link = await page.locator('[data-shared-link="reset"]').inputValue();
    expectIncludes(await page.locator('[data-link-note]').innerText(), 'works for 60 minutes', 'Reset link note');
    await shot(page, '30-team-reset-link-desktop');
    // The owner's own row offers no such button.
    if (await page.getByRole('row', { name: new RegExp(owner.name) }).getByRole('button', { name: 'Reset password' }).count()) throw new Error('The owner can create a reset link for themselves');

    const resetPassword = `e2e-${stamp}-member-new`;
    await guest.goto(link);
    await guest.getByLabel(/^New password/).fill(resetPassword);
    await guest.getByLabel('Repeat new password').fill(resetPassword);
    await guest.getByRole('button', { name: 'Change password' }).click();
    await guest.locator('[data-reset-done]').waitFor();
    // The member's existing session ended, the old password is refused, the new one works.
    await joiner.goto(`${BASE}/app`);
    await joiner.waitForURL('**/login**');
    await joiner.getByLabel('Email').fill(member.email);
    await joiner.getByLabel('Password').fill(member.password);
    await joiner.getByRole('button', { name: 'Sign in' }).click();
    await joiner.getByText('Incorrect email or password').waitFor();
    await joiner.getByLabel('Password').fill(resetPassword);
    await joiner.getByRole('button', { name: 'Sign in' }).click();
    await joiner.waitForURL('**/app');
    await joining.close();
  });

  await step('change password in Settings keeps this session and ends the others', async () => {
    const elsewhere = await browser.newContext();
    const other = await elsewhere.newPage();
    await other.goto(`${BASE}/login`);
    await other.getByLabel('Email').fill(owner.email);
    await other.getByLabel('Password').fill(owner.password);
    await other.getByRole('button', { name: 'Sign in' }).click();
    await other.waitForURL('**/app');

    const changed = `e2e-${stamp}-changed-pw`;
    await page.goto(`${BASE}/app/settings`);
    const form = page.locator('[data-change-password]');
    await form.getByLabel('Current password').fill('definitely-not-my-password');
    await form.getByLabel(/^New password/).fill(changed);
    await form.getByLabel('Repeat new password').fill(changed);
    expectRefusal = true;
    await form.getByRole('button', { name: 'Change password' }).click();
    await form.getByText('Your current password is not correct.').waitFor();
    expectRefusal = false;
    await form.getByLabel('Current password').fill(owner.password);
    await form.getByRole('button', { name: 'Change password' }).click();
    await form.getByText('Password changed. Your other devices have been signed out.').waitFor();
    await shot(page, '31-settings-change-password-desktop');
    await page.goto(`${BASE}/app`);
    await page.getByText(owner.organization).first().waitFor();
    await other.goto(`${BASE}/app`);
    await other.waitForURL('**/login**');
    await elsewhere.close();
    owner.password = changed;
  });

  await step('new screens fit a phone without sideways scrolling', async () => {
    const mobile = await browser.newContext({ ...devices['iPhone 13'] });
    const phone = await mobile.newPage();
    watch(phone, 'phone');
    for (const route of ['/forgot-password', '/reset-password/not-a-real-link']) {
      await phone.goto(`${BASE}${route}`);
      const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) throw new Error(`${route} scrolls sideways by ${overflow}px on a phone`);
    }
    await mobile.close();
    // The signed-in screens reuse the owner's session rather than signing in once more: sign-in is rate limited.
    const signedIn = await browser.newContext({ ...devices['iPhone 13'], storageState: await context.storageState() });
    const app = await signedIn.newPage();
    watch(app, 'phone');
    for (const [route, name] of [[`/app/employees/${agentId}`, 'm9-widget-settings-mobile'], ['/app/settings', null], ['/app/team', null], ['/app/conversations', null], [new URL(conversationUrl).pathname, 'm10-conversation-website-mobile']]) {
      await app.goto(`${BASE}${route}`);
      if (route.includes('/employees/')) {
        await app.getByRole('tab', { name: 'Website chat' }).click();
        await app.locator('[data-widget-snippet]').waitFor();
      }
      const overflow = await app.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) throw new Error(`${route} scrolls sideways by ${overflow}px on a phone`);
      if (name) await shot(app, name);
    }
    await signedIn.close();
  });
} catch {
  failed = true;
} finally {
  await browser.close();
  for (const server of servers) server.close();
}

const passed = results.filter((item) => item.ok).length;
console.log(`\n${passed}/${results.length} steps passed${failed ? ' — run stopped at the first failure' : ''}.`);
if (problems.length) {
  console.log(`Browser problems (${problems.length}):`);
  for (const problem of [...new Set(problems)].slice(0, 20)) console.log(`  - ${problem}`);
}
process.exit(failed || problems.length ? 1 : 0);
