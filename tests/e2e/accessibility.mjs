/**
 * Automated accessibility check (axe-core, WCAG 2.1 A and AA rules) of the public pages, the website
 * chat window and the signed-in screens, in English and Urdu, against a RUNNING app:
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/accessibility.mjs
 *
 * It registers a throw-away organization with one employee, some knowledge and a short conversation,
 * so the screens have content. An automated check finds only part of what matters (it cannot judge
 * reading order, wording or how a screen reader really sounds), so a pass here is not an audit.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const stamp = Date.now().toString(36);
const PUBLIC_PAGES = ['/', '/pricing', '/ai-employees', '/ai-employees/reception', '/login', '/register', '/forgot-password'];
const APP_PAGES = [
  '/app', '/app/employees', '/app/employees/:agent', '/app/marketplace', '/app/knowledge', '/app/conversations', '/app/conversations/:conversation',
  '/app/tasks', '/app/leads', '/app/appointments', '/app/workflows', '/app/analytics', '/app/channels', '/app/team', '/app/usage', '/app/settings',
];

const browser = await chromium.launch();
const setup = await browser.newContext();
async function api(method, path, body) {
  const response = await setup.request.fetch(`${BASE}/api/v1${path}`, { method, data: body, headers: { 'content-type': 'application/json', origin: BASE } });
  const payload = await response.json().catch(() => ({}));
  if (response.status() >= 400) throw new Error(`${method} ${path} → ${response.status()} ${JSON.stringify(payload.error)}`);
  return payload.data;
}
await api('POST', '/auth/register', { name: 'Sana Tariq', organization: `Lakeview Hotel ${stamp}`, email: `a11y-${stamp}@example.test`, password: `a11y-${stamp}-password` });
const agent = await api('POST', '/agents', { templateId: 'reception' });
await api('POST', '/knowledge/sources', { title: 'Guest handbook', content: 'Breakfast is served from 7am to 10am in the garden café.\n\nCheck-in opens at 2pm and check-out is at noon.' });
await api('PATCH', `/agents/${agent.id}`, { tools: { capture_lead: { enabled: true, approval: 'auto' }, request_appointment: { enabled: true, approval: 'required' }, request_handover: { enabled: true, approval: 'auto' } }, note: 'Enable tools' });
await api('POST', `/agents/${agent.id}/deploy`);
const chat = await api('POST', `/agents/${agent.id}/chat`, { message: 'When is breakfast served?' });
await api('POST', `/agents/${agent.id}/chat`, { message: 'My name is Sara Khan, 0300 1234567. Please book an appointment tomorrow at 3pm', conversationId: chat.conversationId });
const widget = await api('PATCH', `/agents/${agent.id}/widget`, { enabled: true, origins: ['https://www.example.com'], greeting: 'Hello! Ask me about your stay.' });
const storageState = await setup.storageState();
await setup.close();

const found = new Map();
let pages = 0;
for (const locale of ['en', 'ur']) {
  for (const signedIn of [false, true]) {
    // The chat window's own policy forbids added scripts; the checker is allowed in for this run only.
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, bypassCSP: true, ...(signedIn ? { storageState } : {}) });
    await context.addCookies([{ name: 'wf_locale', value: locale, url: BASE }]);
    const page = await context.newPage();
    for (const route of signedIn ? APP_PAGES : [...PUBLIC_PAGES, '/widget/:key']) {
      const url = route.replace(':agent', agent.id).replace(':conversation', chat.conversationId).replace(':key', `${widget.key}?l=${locale}`);
      await page.goto(BASE + url, { waitUntil: 'networkidle' });
      await page.addScriptTag({ content: AXE });
      const result = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
      pages += 1;
      for (const violation of result.violations) {
        const key = `${violation.impact}: ${violation.id} — ${violation.help}`;
        const entry = found.get(key) ?? { impact: violation.impact, where: new Set(), example: '' };
        entry.where.add(`${locale} ${route}`);
        entry.example ||= `${violation.nodes[0].target.join(' ')}  ${violation.nodes[0].failureSummary?.split('\n')[1]?.trim() ?? ''}`.slice(0, 260);
        found.set(key, entry);
      }
    }
    await context.close();
  }
}
await browser.close();

console.log(`\naxe-core, WCAG 2.1 A/AA rules: ${pages} page loads checked (English and Urdu).`);
if (!found.size) console.log('No violations found by the automated rules.');
for (const [key, entry] of [...found.entries()].sort()) {
  console.log(`\n${key}\n  on ${entry.where.size} page(s): ${[...entry.where].slice(0, 6).join(', ')}${entry.where.size > 6 ? ', …' : ''}\n  e.g. ${entry.example}`);
}
process.exit([...found.values()].some((entry) => entry.impact === 'serious' || entry.impact === 'critical') ? 1 : 0);
