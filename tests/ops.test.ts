import { afterEach, describe, expect, it } from 'vitest';
import { translate, dirOf, LOCALES } from '../src/lib/i18n';
import { timeAgo } from '../src/lib/format';
import { Client, newTenant } from './helpers';

describe('health check', () => {
  it('answers without a session and says the database is reachable', async () => {
    const response = await new Client().get('/health');
    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ ok: true, database: 'ok', aiProvider: 'offline' });
    // Nothing about any organization.
    expect(Object.keys(response.data).sort()).toEqual(['aiProvider', 'database', 'embeddings', 'ok', 'queue']);
  });
});

describe('metrics', () => {
  const token = `metrics-${'x'.repeat(24)}`;
  afterEach(() => {
    delete process.env.METRICS_TOKEN;
  });

  it('does not exist until the operator sets a token', async () => {
    const anonymous = new Client();
    expect((await anonymous.get('/metrics')).status).toBe(404);
    expect((await anonymous.request('GET', '/metrics', undefined, { authorization: 'Bearer anything' })).status).toBe(404);
    // A token too short to be a secret is treated as not set.
    process.env.METRICS_TOKEN = 'short';
    expect((await anonymous.request('GET', '/metrics', undefined, { authorization: 'Bearer short' })).status).toBe(404);
  });

  it('needs the exact token, and a signed-in owner is not enough', async () => {
    process.env.METRICS_TOKEN = token;
    const { client } = await newTenant('Metrics Org');
    expect((await client.get('/metrics')).status).toBe(404);
    expect((await client.request('GET', '/metrics', undefined, { authorization: `Bearer ${token}x` })).status).toBe(404);
    expect((await client.request('GET', '/metrics', undefined, { authorization: token })).status).toBe(404);
  });

  it('reports installation totals and nothing that names an organization', async () => {
    process.env.METRICS_TOKEN = token;
    const { client } = await newTenant('Secret Name Org');
    await client.post('/agents', { templateId: 'reception' });
    const response = await new Client().request('GET', '/metrics', undefined, { authorization: `Bearer ${token}` });
    expect(response.status).toBe(200);
    expect(response.raw.headers.get('content-type')).toContain('text/plain');
    const text = await response.raw.text();
    expect(text).toMatch(/^workforce_up 1$/m);
    expect(text).toMatch(/^workforce_organizations\{state="active"\} \d+$/m);
    expect(text).toMatch(/^workforce_agents\{status="draft"\} \d+$/m);
    expect(text).toMatch(/^workforce_users \d+$/m);
    expect(text).not.toContain('Secret Name Org');
    expect(text).not.toContain('@example.test');
    // Every line is a comment or "name{labels} number".
    for (const line of text.trim().split('\n')) expect(line).toMatch(/^(# (HELP|TYPE) workforce_\w+ .+|workforce_\w+(\{[^}]*\})? \d+)$/);
  });
});

describe('interface language', () => {
  it('shows a known phrase in Urdu and falls back to English', () => {
    expect(translate('en', 'AI employees')).toBe('AI employees');
    expect(translate('ur', 'AI employees')).toBe('اے آئی ملازمین');
    expect(translate('ur', 'A phrase nobody translated')).toBe('A phrase nobody translated');
    expect(LOCALES).toEqual(['en', 'ur']);
    expect(dirOf('ur')).toBe('rtl');
    expect(dirOf('en')).toBe('ltr');
  });

  it('fills placeholders in both languages', () => {
    expect(translate('en', '{n} confirmed by a person', { n: 3 })).toBe('3 confirmed by a person');
    expect(translate('ur', '{n} confirmed by a person', { n: 3 })).toContain('3');
    expect(translate('ur', '{n} confirmed by a person', { n: 3 })).not.toContain('{n}');
  });

  it('words elapsed time in the chosen language', () => {
    const now = Date.parse('2031-01-10T12:00:00Z');
    expect(timeAgo('2031-01-10T11:59:40Z', now)).toBe('just now');
    expect(timeAgo('2031-01-10T11:55:00Z', now)).toBe('5 min ago');
    expect(timeAgo('2031-01-10T09:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo('2031-01-08T12:00:00Z', now)).toBe('2 d ago');
    expect(timeAgo('2031-01-10T11:55:00Z', now, 'ur')).toBe('5 منٹ پہلے');
    expect(timeAgo('2031-01-10T11:59:40Z', now, 'ur')).toBe('ابھی ابھی');
  });
});
