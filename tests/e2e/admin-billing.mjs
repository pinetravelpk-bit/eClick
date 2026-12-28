/**
 * Browser run of platform administration and invoice billing against a RUNNING app.
 *
 * Start the app in invoice mode and tell this script which database it uses, because the platform
 * administrator flag can only be granted from the command line:
 *
 *   APP_SECRET=… BILLING_MODE=invoice BILLING_INSTRUCTIONS="Bank: Example Bank\nAccount: 0000 1111" \
 *     BILLING_ISSUER="eClick (Pvt) Ltd\nIslamabad" npm start
 *   BASE_URL=http://localhost:3000 DATABASE_URL=postgres://… node tests/e2e/admin-billing.mjs
 *
 * Every run registers two throw-away organizations (the operator's and a customer's).
 */
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = path.join(ROOT, 'docs/screenshots');
const stamp = Date.now().toString(36);
const operator = { name: 'Omar Farooq', organization: `eClick Operations ${stamp}`, email: `omar-${stamp}@example.test`, password: `e2e-${stamp}-password` };
const customer = { name: 'Sana Tariq', organization: `Lakeview Hotel ${stamp}`, email: `sana-b-${stamp}@example.test`, password: `e2e-${stamp}-password` };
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
async function register(page, who) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel('Your name').fill(who.name);
  await page.getByLabel('Organization name').fill(who.organization);
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.waitForURL(/\/app/);
}
const adminCli = (...args) => execFileSync('npx', ['tsx', 'scripts/platform-admin.ts', ...args], { cwd: ROOT, env: process.env, encoding: 'utf8' });

const browser = await chromium.launch();
try {
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const customerContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const admin = await adminContext.newPage();
  const page = await customerContext.newPage();
  watch(admin, 'operator');
  watch(page, 'customer');
  let invoiceNumber = '';

  await step('the admin area does not exist for an ordinary account', async () => {
    await register(admin, operator);
    expectRefusal = true;
    const response = await admin.goto(`${BASE}/admin`);
    if (response.status() !== 404) throw new Error(`/admin answered ${response.status()} for an ordinary account`);
    const api = await admin.request.get(`${BASE}/api/v1/admin/overview`);
    if (api.status() !== 404) throw new Error(`the admin API answered ${api.status()}`);
    await admin.waitForTimeout(300);
    expectRefusal = false;
  });

  await step('the flag is granted from the command line, and two-step sign-in is demanded first', async () => {
    expectIncludes(adminCli('grant', operator.email), 'is now a platform administrator', 'command line');
    expectIncludes(adminCli('list'), operator.email, 'command line list');
    await admin.goto(`${BASE}/admin`);
    await admin.getByText('Switch on two-step sign-in first').waitFor();
    await admin.getByRole('link', { name: 'Open sign-in security' }).click();
    await admin.getByRole('button', { name: 'Set up two-step sign-in' }).click();
    await admin.locator('[data-totp-secret]').waitFor();
    const secret = (await admin.locator('[data-totp-secret]').innerText()).replace(/\s/g, '');
    await admin.getByLabel('Six-digit code').fill(totp(secret));
    await admin.getByRole('button', { name: 'Turn on' }).click();
    await admin.locator('[data-recovery-codes] li').first().waitFor();
    await admin.getByRole('button', { name: 'I saved them' }).click();
    await admin.getByRole('link', { name: 'Platform administration' }).click();
    await admin.waitForURL(/\/admin$/);
    await admin.getByRole('heading', { name: 'Organizations', exact: true }).waitFor();
  });

  await step('a customer asks for a bigger plan (invoice mode: nothing changes yet)', async () => {
    await register(page, customer);
    await page.goto(`${BASE}/app/usage`);
    await page.getByText('Plans are paid by invoice').waitFor();
    await page.locator('li', { hasText: 'Professional' }).getByRole('button', { name: 'Ask for this plan' }).click();
    await page.getByText('Requested. You will get an invoice.').waitFor();
    expectIncludes(await page.locator('main').innerText(), 'Starter plan', 'the plan must not have changed');
  });

  await step('the operator finds the organization and sees the request, but none of its content', async () => {
    await admin.goto(`${BASE}/admin`);
    await admin.getByLabel('Search by organization name or owner email').fill(customer.email);
    await admin.getByRole('button', { name: 'Search' }).click();
    await admin.waitForURL(/q=/);
    const rows = admin.locator('tbody tr');
    if ((await rows.count()) !== 1) throw new Error(`expected one match, got ${await rows.count()}`);
    expectIncludes(await rows.first().innerText(), 'Asked for Professional', 'organization row');
    await shot(admin, 'u0-admin-organizations');
    await admin.getByRole('link', { name: customer.organization }).click();
    await admin.getByRole('heading', { name: customer.organization }).waitFor();
    const text = await admin.locator('main').innerText();
    for (const part of ['asked for Professional', 'Counts only', customer.email, 'No invoices yet']) expectIncludes(text, part, 'organization page');
  });

  await step('create an invoice; the customer sees it with payment instructions', async () => {
    await admin.getByLabel('Amount').fill('41500');
    await admin.getByLabel(/^Note on the invoice/).fill('First month');
    await admin.getByRole('button', { name: 'Create invoice' }).click();
    await admin.getByText('Invoice created.').waitFor();
    invoiceNumber = (await admin.locator('[data-invoice]').first().getAttribute('data-invoice')) ?? '';
    if (!/^INV-\d{4}-\d{5}$/.test(invoiceNumber)) throw new Error(`unexpected invoice number: ${invoiceNumber}`);
    await shot(admin, 'u1-admin-organization');

    await page.goto(`${BASE}/app/usage`);
    await page.getByRole('link', { name: invoiceNumber }).click();
    await page.locator('article[data-invoice]').waitFor();
    const text = await page.locator('article[data-invoice]').innerText();
    for (const part of [invoiceNumber, 'Unpaid', customer.organization, 'Professional plan', 'PKR 41,500.00', 'How to pay', 'Example Bank', 'eClick (Pvt) Ltd']) expectIncludes(text, part, 'invoice');
    await shot(page, 'u2-invoice');
    // Printing hides the navigation and keeps the invoice.
    await page.emulateMedia({ media: 'print' });
    if (await page.locator('aside').isVisible()) throw new Error('the sidebar is still visible when printing');
    if (!(await page.locator('article[data-invoice]').isVisible())) throw new Error('the invoice is hidden when printing');
    await page.emulateMedia({ media: 'screen' });
  });

  await step('recording the payment activates the plan for the customer', async () => {
    await admin.getByRole('button', { name: 'Record payment' }).click();
    await admin.getByLabel(/^Reference or note/).fill('Ref 88213');
    await admin.getByRole('button', { name: `Mark ${invoiceNumber} as paid` }).click();
    await admin.getByText('Payment recorded.').waitFor();
    expectIncludes(await admin.locator(`[data-invoice="${invoiceNumber}"]`).innerText(), 'Paid', 'invoice row');
    await page.goto(`${BASE}/app/usage`);
    await page.getByText(/Professional plan · \d+% used · paid until/).waitFor();
    expectIncludes(await page.locator('tr', { hasText: invoiceNumber }).innerText(), 'Paid', 'customer invoice list');
  });

  await step('suspending shows the customer why and blocks the product; reactivating restores it', async () => {
    admin.once('dialog', (dialog) => dialog.accept());
    await admin.getByLabel(/^Reason/).fill('Reported for sending spam');
    await admin.getByRole('button', { name: 'Suspend organization' }).click();
    await admin.getByText('The organization is suspended.').waitFor();

    await page.goto(`${BASE}/app/leads`);
    await page.getByText('This organization has been suspended by the platform operator').waitFor();
    expectIncludes(await page.locator('main').innerText(), 'Reported for sending spam', 'suspended notice');
    if (await page.getByRole('link', { name: 'Leads' }).count()) throw new Error('the navigation is still offered while suspended');
    const blocked = await page.request.get(`${BASE}/api/v1/leads`);
    if (blocked.status() !== 403) throw new Error(`the API answered ${blocked.status()} for a suspended organization`);
    await shot(page, 'u3-suspended', false);

    await admin.getByRole('button', { name: 'Reactivate' }).click();
    await admin.getByText('The organization is active again.').waitFor();
    await page.goto(`${BASE}/app/leads`);
    await page.getByRole('heading', { name: 'Leads', exact: true }).waitFor();
  });

  await step('everything the operator did is in the activity log, and in the customer’s own audit log', async () => {
    await admin.goto(`${BASE}/admin/audit`);
    await admin.getByRole('heading', { name: 'Activity log' }).waitFor();
    const text = await admin.locator('main').innerText();
    for (const part of ['Organization: reactivated', 'Organization: suspended', 'Invoice: paid', 'Invoice: created', 'Admin: granted', 'Command line', customer.organization]) expectIncludes(text, part, 'activity log');
    await page.goto(`${BASE}/app/settings`);
    await page.getByText('Audit log').first().waitFor();
    const own = await page.locator('main').innerText();
    for (const part of ['Platform suspended', 'Platform invoice paid']) expectIncludes(own, part, 'customer audit log');
  });

  await step('the customer cannot open the admin area or mark an invoice paid', async () => {
    expectRefusal = true;
    const response = await page.goto(`${BASE}/admin`);
    if (response.status() !== 404) throw new Error(`/admin answered ${response.status()} for the customer`);
    const api = await page.request.post(`${BASE}/api/v1/admin/organizations/00000000-0000-4000-8000-000000000000/suspend`, { data: { reason: 'nope' }, headers: { origin: BASE } });
    if (api.status() !== 404) throw new Error(`the admin API answered ${api.status()} for the customer`);
    await page.waitForTimeout(300);
    expectRefusal = false;
  });

  await step('on a phone, the admin screens and the invoice fit the screen', async () => {
    const phone = await browser.newContext({ ...devices['iPhone 13'], storageState: await adminContext.storageState() });
    const mobile = await phone.newPage();
    watch(mobile, 'phone');
    await mobile.goto(`${BASE}/admin`);
    await mobile.getByRole('heading', { name: 'Organizations', exact: true }).waitFor();
    await noSidewaysScroll(mobile, '/admin');
    await mobile.goto(admin.url().replace('/admin/audit', '/admin'));
    await mobile.goto(`${BASE}/admin?q=${encodeURIComponent(customer.email)}`);
    await mobile.getByRole('link', { name: customer.organization }).click();
    await mobile.getByRole('heading', { name: customer.organization }).waitFor();
    await noSidewaysScroll(mobile, 'admin organization page');
    await shot(mobile, 'u4-admin-phone');
    await phone.close();
    const customerPhone = await browser.newContext({ ...devices['iPhone 13'], storageState: await customerContext.storageState() });
    const invoicePage = await customerPhone.newPage();
    watch(invoicePage, 'customer phone');
    await invoicePage.goto(`${BASE}/app/usage`);
    await invoicePage.getByRole('link', { name: invoiceNumber }).click();
    await invoicePage.locator('article[data-invoice]').waitFor();
    await noSidewaysScroll(invoicePage, 'invoice page');
    await customerPhone.close();
  });
} finally {
  await browser.close();
  try {
    adminCli('revoke', operator.email);
  } catch {
    // The run may have failed before the account existed.
  }
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} steps passed`);
if (problems.length) console.log(`Browser problems:\n  ${problems.join('\n  ')}`);
process.exit(failed || problems.length ? 1 : 0);
