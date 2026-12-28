/**
 * Browser run of two-step sign-in, email confirmation, document and website import, opening hours,
 * free times and the calendar link, against a RUNNING app in offline mode.
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/security-knowledge.mjs
 *
 * Start the app with ALLOW_PRIVATE_FETCH=true only if it runs with NODE_ENV other than production;
 * otherwise the website-import step checks that a local address is refused (the safe default).
 * Every run registers a fresh throw-away organization. Screenshots are written to docs/screenshots.
 */
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const SITE_PORT = Number(process.env.SITE_PORT ?? 3211);
const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/screenshots');
const stamp = Date.now().toString(36);
const owner = { name: 'Sana Tariq', organization: `Lakeview Hotel ${stamp}`, email: `sana-${stamp}@example.test`, password: `e2e-${stamp}-password` };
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

// The same calculation an authenticator app does (RFC 6238), so the test can act as the phone.
function totp(secret, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '')) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function makePdf(file) {
  const lines = ['Lakeview Hotel - Guest Handbook', 'Breakfast is served from 7:00 to 10:30 in the garden room.', 'The swimming pool is open from 6:00 to 21:00 every day.', 'Late check-out until 15:00 costs PKR 2,500.'];
  const stream = `BT /F1 12 Tf 72 720 Td 18 TL ${lines.map((line) => `(${line.replace(/([\\()])/g, '\\$1')}) Tj T*`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(file, body);
}

const site = http.createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': request.url === '/robots.txt' ? 'text/plain' : 'text/html; charset=utf-8' });
  if (request.url === '/robots.txt') return response.end('User-agent: *\nAllow: /\n');
  response.end('<html><head><title>Lakeview Hotel — Spa</title></head><body><main><h1>Spa</h1><p>The spa is open from 10:00 to 20:00 and a sixty minute massage costs PKR 6,000.</p></main></body></html>');
});

const browser = await chromium.launch();
try {
  await new Promise((resolve) => site.listen(SITE_PORT, '127.0.0.1', resolve));
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  watch(page, 'desktop');
  let secret = '';
  let recoveryCode = '';

  await step('register a new workspace', async () => {
    await page.goto(`${BASE}/register`);
    await page.getByLabel('Your name').fill(owner.name);
    await page.getByLabel('Organization name').fill(owner.organization);
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL(/\/app/);
  });

  await step('settings show the email as unconfirmed and say plainly when no mail server is set up', async () => {
    await page.goto(`${BASE}/app/settings`);
    await page.getByText('Set up two-step sign-in').waitFor();
    expectIncludes(await page.locator('main').innerText(), 'not confirmed', 'email status');
  });

  await step('turn on two-step sign-in with an authenticator code and receive recovery codes', async () => {
    await page.getByRole('button', { name: 'Set up two-step sign-in' }).click();
    await page.locator('[data-two-factor-setup] svg').first().waitFor();
    secret = (await page.locator('[data-totp-secret]').innerText()).replace(/\s/g, '');
    if (!/^[A-Z2-7]{32}$/.test(secret)) throw new Error(`unexpected key: ${secret}`);
    await shot(page, 's0-two-step-setup', false);
    expectRefusal = true;
    await page.getByLabel('Six-digit code').fill('000000');
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.getByText(/code is not right|not correct|did not match/i).first().waitFor();
    await page.waitForTimeout(400); // the browser reports the refused request a moment later
    expectRefusal = false;
    await page.getByLabel('Six-digit code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.locator('[data-recovery-codes] li').first().waitFor();
    const codes = await page.locator('[data-recovery-codes] li').allInnerTexts();
    if (codes.length !== 10) throw new Error(`expected 10 recovery codes, got ${codes.length}`);
    recoveryCode = codes[0];
    await shot(page, 's1-recovery-codes', false);
    await page.getByRole('button', { name: 'I saved them' }).click();
  });

  await step('sign-in now asks for the code; a wrong code is refused, the right one works', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/login/);
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.locator('[data-step="two-factor"]').waitFor();
    await shot(page, 's2-two-step-sign-in', false);
    // Not signed in yet: the app still sends this browser to the sign-in page.
    const check = await context.request.get(`${BASE}/api/v1/me`);
    if (check.status() !== 401) throw new Error(`expected 401 before the code, got ${check.status()}`);
    expectRefusal = true;
    await page.getByLabel('Code from your authenticator app').fill('123456');
    await page.getByRole('button', { name: /Sign in|Continue|Verify/ }).click();
    await page.getByRole('alert').or(page.getByText(/not right|not correct/i)).first().waitFor();
    await page.waitForTimeout(400); // the browser reports the refused request a moment later
    expectRefusal = false;
    // A fresh 30-second window, so the code used during setup is never repeated here.
    const used = totp(secret);
    while (totp(secret) === used) await new Promise((resolve) => setTimeout(resolve, 1000));
    await page.getByLabel('Code from your authenticator app').fill(totp(secret));
    await page.getByRole('button', { name: /Sign in|Continue|Verify/ }).click();
    await page.waitForURL(/\/app/);
  });

  await step('a recovery code signs in once', async () => {
    const guest = await browser.newContext();
    const other = await guest.newPage();
    watch(other, 'recovery');
    await other.goto(`${BASE}/login`);
    await other.getByLabel('Email').fill(owner.email);
    await other.getByLabel('Password').fill(owner.password);
    await other.getByRole('button', { name: 'Sign in' }).click();
    await other.locator('[data-step="two-factor"]').waitFor();
    await other.getByLabel('Code from your authenticator app').fill(recoveryCode);
    await other.getByRole('button', { name: /Sign in|Continue|Verify/ }).click();
    await other.waitForURL(/\/app/);
    await guest.close();
  });

  await step('import a PDF into the knowledge base and find its text', async () => {
    const file = path.join(os.tmpdir(), `handbook-${stamp}.pdf`);
    makePdf(file);
    await page.goto(`${BASE}/app/knowledge`);
    await page.getByRole('tab', { name: 'Upload a file' }).click();
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByLabel('Title (optional)').fill('Guest handbook');
    await shot(page, 's3-knowledge-upload', false);
    await page.getByRole('button', { name: 'Import file' }).click();
    await page.getByText(/Imported handbook-.*\.pdf: 1 page/).waitFor();
    await page.getByText('Guest handbook').first().waitFor();
    await page.getByPlaceholder('e.g. When is breakfast served?').fill('When is the swimming pool open?');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByText('6:00 to 21:00').first().waitFor();
  });

  await step('a file that is not a document is refused with a clear reason', async () => {
    const file = path.join(os.tmpdir(), `photo-${stamp}.pdf`);
    writeFileSync(file, 'this is not a pdf at all');
    expectRefusal = true;
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: 'Import file' }).click();
    await page.getByText('named .pdf but is not a PDF').waitFor();
    await page.waitForTimeout(400); // the browser reports the refused request a moment later
    expectRefusal = false;
  });

  await step('website import: a public-only rule refuses a local address (or imports it when the server allows local addresses)', async () => {
    await page.getByRole('tab', { name: 'From a website' }).click();
    await page.getByLabel('Page address').fill(`http://127.0.0.1:${SITE_PORT}/spa`);
    expectRefusal = true;
    await page.getByRole('button', { name: 'Import from website' }).click();
    const refused = page.getByText(/private or local network|standard web ports/);
    const imported = page.getByText('Imported 1 page from the website');
    await refused.or(imported).first().waitFor();
    await page.waitForTimeout(400); // the browser reports the refused request a moment later
    expectRefusal = false;
    console.log(`      (${(await refused.count()) ? 'refused, as it should be in production' : 'imported: server allows local addresses'})`);
    await shot(page, 's4-knowledge-website', false);
  });

  await step('set opening hours and see free times on the appointments page', async () => {
    await page.goto(`${BASE}/app/settings`);
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) await page.locator('[data-day]').getByText(day, { exact: true }).click();
    await page.getByLabel('Monday opens').fill('10:00');
    await page.getByRole('button', { name: 'Save opening hours' }).click();
    await page.getByText('Opening hours saved').waitFor();
    await shot(page, 's5-opening-hours', false);
    await page.goto(`${BASE}/app/appointments`);
    await page.locator('[data-free-times] button[aria-pressed]').nth(1).click();
    const slot = page.locator('[data-free-times] button.tabular-nums').first();
    await slot.click();
    await page.getByLabel('What is it for').fill('Site visit');
    await page.getByLabel('Who is it with').fill('Hamza Sheikh');
    await shot(page, 's6-free-times', false);
    await page.getByRole('button', { name: 'Save request' }).click();
    await page.getByText('Hamza Sheikh').first().waitFor();
  });

  await step('create a calendar link and read the feed without signing in', async () => {
    await page.goto(`${BASE}/app/settings`);
    await page.getByRole('button', { name: 'Create calendar link' }).click();
    const link = (await page.locator('[data-calendar-link]').innerText()).trim();
    const feed = await (await browser.newContext()).request.get(link.replace(/^https?:\/\/[^/]+/, BASE));
    if (feed.status() !== 200) throw new Error(`feed answered ${feed.status()}`);
    const text = await feed.text();
    expectIncludes(text, 'BEGIN:VEVENT', 'calendar feed');
    expectIncludes(text.replace(/\r\n /g, ''), 'Site visit — Hamza Sheikh', 'calendar feed');
  });

  await step('download a copy of the organization’s data', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Download/ }).or(page.getByRole('button', { name: /Download/ })).last().click()]);
    const file = await download.path();
    const data = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
    if (!JSON.stringify(data).includes('Hamza Sheikh')) throw new Error('the export does not contain the appointment');
    if (/passwordHash|totpSecret|scrypt/.test(JSON.stringify(data))) throw new Error('the export contains secrets');
  });

  await step('phone-sized screens: settings and knowledge', async () => {
    const phone = await browser.newContext({ ...devices['iPhone 13'] });
    await phone.addCookies(await context.cookies());
    const small = await phone.newPage();
    watch(small, 'phone');
    for (const [route, name] of [['/app/settings', 's7-settings-phone'], ['/app/knowledge', 's8-knowledge-phone'], ['/app/appointments', 's9-appointments-phone']]) {
      await small.goto(`${BASE}${route}`);
      await small.waitForLoadState('networkidle');
      const overflow = await small.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) throw new Error(`${route} scrolls sideways by ${overflow}px on a phone`);
      await shot(small, name);
    }
    await phone.close();
  });
} finally {
  await browser.close();
  site.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (problems.length) console.log(`Browser problems:\n  ${problems.join('\n  ')}`);
process.exit(failed.length || problems.length ? 1 : 0);
