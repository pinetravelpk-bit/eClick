import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentStep, totpAt } from '../src/server/auth/totp';
import { listPlatformAdmins, setPlatformAdmin } from '../src/server/platform';
import { activeAgent, Client, inviteMember, newTenant } from './helpers';

afterEach(() => vi.unstubAllEnvs());

/** A signed-in platform administrator (granted the way the command-line script does it). */
async function platformAdmin() {
  const tenant = await newTenant('Platform Operator');
  expect(await setPlatformAdmin(tenant.email, true)).toMatchObject({ email: tenant.email });
  return tenant;
}
const orgIdOf = async (client: Client) => (await client.get('/organizations/current')).data.id as string;
const nextMonth = () => {
  const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { periodStart: start.toISOString().slice(0, 10), periodEnd: end.toISOString().slice(0, 10) };
};

describe('who may use platform administration', () => {
  it('is invisible to everyone who is not a platform administrator', async () => {
    const owner = await newTenant('Ordinary Org');
    const orgId = await orgIdOf(owner.client);
    for (const path of ['/admin/overview', '/admin/organizations', `/admin/organizations/${orgId}`, '/admin/audit']) {
      expect((await owner.client.get(path)).status, path).toBe(404);
    }
    // Even a malformed request is answered "not found" before the body is looked at.
    expect((await owner.client.post(`/admin/organizations/${orgId}/suspend`, { nonsense: true })).status).toBe(404);
    expect((await owner.client.patch(`/admin/organizations/${orgId}`, { plan: 'enterprise' })).status).toBe(404);
    expect((await new Client().get('/admin/overview')).status).toBe(401);
    // The flag cannot be set through the profile or any other web request.
    await owner.client.patch('/me', { platformAdmin: true, name: 'Owner' });
    expect((await owner.client.get('/me')).data.user.platformAdmin).toBe(false);
    expect((await owner.client.get('/admin/overview')).status).toBe(404);
  });

  it('the command line grants and removes it; in production two-step sign-in is required', async () => {
    const { client, email } = await platformAdmin();
    expect((await client.get('/admin/overview')).status).toBe(200);
    expect((await listPlatformAdmins()).some((admin) => admin.email === email)).toBe(true);
    expect(await setPlatformAdmin('nobody-here@example.test', true)).toBeNull();

    vi.stubEnv('NODE_ENV', 'production');
    const refused = await client.get('/admin/overview');
    expect(refused.status).toBe(403);
    expect(refused.error?.code).toBe('two_factor_required');
    vi.unstubAllEnvs();
    const setup = await client.post('/me/two-factor/setup');
    expect((await client.post('/me/two-factor/enable', { code: totpAt(setup.data.secret, currentStep()) })).status).toBe(200);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await client.get('/admin/overview')).status).toBe(200);
    vi.unstubAllEnvs();

    await setPlatformAdmin(email, false);
    expect((await client.get('/admin/overview')).status).toBe(404);
  });
});

describe('organizations', () => {
  it('lists organizations with counts and finds them by name or owner email, without their content', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Zebra Dental Clinic');
    await customer.client.post('/knowledge/sources', { title: 'Private price list', content: 'The whitening treatment costs PKR 45,000 and the secret door code is 9917.', visibility: 'internal' });
    await activeAgent(customer.client);
    const orgId = await orgIdOf(customer.client);

    const byName = (await admin.client.get('/admin/organizations?q=zebra dental')).data;
    expect(byName.some((org: { id: string }) => org.id === orgId)).toBe(true);
    const byEmail = (await admin.client.get(`/admin/organizations?q=${encodeURIComponent(customer.email)}`)).data;
    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]).toMatchObject({ id: orgId, name: 'Zebra Dental Clinic', plan: 'starter', planStatus: 'active', members: 1, employees: 1, suspended: false });
    // A wildcard typed into the search is taken literally.
    expect((await admin.client.get('/admin/organizations?q=%25%25%25')).data).toHaveLength(0);

    const detail = await admin.client.get(`/admin/organizations/${orgId}`);
    expect(detail.data).toMatchObject({ name: 'Zebra Dental Clinic', counts: { employees: 1, knowledgeSources: 1 }, limits: { employees: 1 } });
    expect(detail.data.members).toEqual([expect.objectContaining({ email: customer.email, role: 'owner' })]);
    expect(JSON.stringify(detail.data)).not.toContain('9917');
    expect(JSON.stringify(detail.data)).not.toContain('Private price list');
    expect((await admin.client.get('/admin/organizations/00000000-0000-4000-8000-000000000000')).status).toBe(404);

    const overview = (await admin.client.get('/admin/overview')).data;
    expect(overview.organizations).toBeGreaterThanOrEqual(2);
    expect(overview.byPlan.starter).toBeGreaterThanOrEqual(2);
    expect(overview.billingMode).toBe('simulation');
  });

  it('sets the plan, payment status and paid-until date, and both sides can see who changed what', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Plan Org');
    const orgId = await orgIdOf(customer.client);
    const changed = await admin.client.patch(`/admin/organizations/${orgId}`, { plan: 'business', planStatus: 'past_due', paidUntil: '2027-03-31' });
    expect(changed.status).toBe(200);
    expect(changed.data).toMatchObject({ plan: 'business', planStatus: 'past_due', limits: { employees: 15 } });
    expect(new Date(changed.data.paidUntil).toISOString().slice(0, 10)).toBe('2027-03-31');
    expect((await customer.client.get('/me')).data.organization.plan).toBe('business');

    expect((await admin.client.patch(`/admin/organizations/${orgId}`, { plan: 'platinum' })).status).toBe(400);
    expect((await admin.client.patch(`/admin/organizations/${orgId}`, { paidUntil: 'soon' })).status).toBe(400);
    expect((await admin.client.patch(`/admin/organizations/${orgId}`, { suspendedAt: null })).status).toBe(400);

    const platformLog = (await admin.client.get('/admin/audit')).data;
    expect(platformLog.find((entry: { orgId: string }) => entry.orgId === orgId)).toMatchObject({ action: 'organization.billing_updated', organization: 'Plan Org', summary: expect.stringContaining('plan starter → business') });
    const ownLog = (await customer.client.get('/audit')).data;
    expect(ownLog.some((entry: { action: string; actorType: string }) => entry.action === 'platform.billing_updated' && entry.actorType === 'system')).toBe(true);
  });

  it('will not move an organization to a plan that is too small for it', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Big Org');
    const orgId = await orgIdOf(customer.client);
    await admin.client.patch(`/admin/organizations/${orgId}`, { plan: 'professional' });
    await activeAgent(customer.client);
    await activeAgent(customer.client, {}, 'sales');
    const refused = await admin.client.patch(`/admin/organizations/${orgId}`, { plan: 'starter' });
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe('plan_limit');
  });

  it('suspending stops the organization everywhere and reactivating restores it', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Suspended Org');
    const orgId = await orgIdOf(customer.client);
    const agentId = await activeAgent(customer.client);
    const operator = await inviteMember(customer.client, 'operator');

    expect((await admin.client.post(`/admin/organizations/${orgId}/suspend`, { reason: '' })).status).toBe(400);
    const suspended = await admin.client.post(`/admin/organizations/${orgId}/suspend`, { reason: 'Invoice INV-1 unpaid for 60 days' });
    expect(suspended.data).toMatchObject({ suspended: true, suspendedReason: 'Invoice INV-1 unpaid for 60 days' });
    expect((await admin.client.post(`/admin/organizations/${orgId}/suspend`, { reason: 'again' })).status).toBe(409);

    for (const member of [customer.client, operator.client]) {
      const blocked = await member.post(`/agents/${agentId}/chat`, { message: 'hello' });
      expect(blocked.status).toBe(403);
      expect(blocked.error?.code).toBe('org_suspended');
      expect((await member.get('/leads')).status).toBe(403);
    }
    // The owner can still see who they are and take their data with them.
    expect((await customer.client.get('/me')).status).toBe(200);
    expect((await customer.client.get('/organizations/current/export')).status).toBe(200);

    expect((await admin.client.post(`/admin/organizations/${orgId}/reactivate`)).data.suspended).toBe(false);
    expect((await admin.client.post(`/admin/organizations/${orgId}/reactivate`)).status).toBe(409);
    expect((await customer.client.post(`/agents/${agentId}/chat`, { message: 'hello' })).status).toBe(200);
    const ownLog = (await customer.client.get('/audit')).data.map((entry: { action: string }) => entry.action);
    expect(ownLog).toEqual(expect.arrayContaining(['platform.suspended', 'platform.reactivated']));
  });

  it('an administrator cannot suspend the organization they are signed in to', async () => {
    const admin = await platformAdmin();
    const refused = await admin.client.post(`/admin/organizations/${await orgIdOf(admin.client)}/suspend`, { reason: 'testing' });
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe('own_organization');
  });
});

describe('invoices', () => {
  it('an invoice is numbered, visible to its organization only, and paying it activates the plan', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Invoice Org');
    const other = await newTenant('Other Org');
    const orgId = await orgIdOf(customer.client);
    const period = nextMonth();

    const first = await admin.client.post(`/admin/organizations/${orgId}/invoices`, { plan: 'professional', ...period, amount: 41500.5, currency: 'PKR', note: 'First month' });
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ plan: 'professional', amountMinor: 4150050, currency: 'PKR', status: 'due', organization: 'Invoice Org' });
    expect(first.data.number).toMatch(new RegExp(`^INV-${new Date().getUTCFullYear()}-\\d{5}$`));
    const second = await admin.client.post(`/admin/organizations/${orgId}/invoices`, { plan: 'professional', ...period, amount: 149, currency: 'USD' });
    expect(Number(second.data.number.split('-')[2])).toBeGreaterThan(Number(first.data.number.split('-')[2]));

    // The organization sees its invoices; nothing about the plan has changed yet.
    const mine = (await customer.client.get('/billing/invoices')).data;
    expect(mine.invoices.map((invoice: { number: string }) => invoice.number)).toEqual([second.data.number, first.data.number]);
    expect(mine).toMatchObject({ planStatus: 'active', paidUntil: null, mode: 'simulation' });
    expect((await customer.client.get('/me')).data.organization.plan).toBe('starter');
    expect((await customer.client.get(`/billing/invoices/${first.data.id}`)).data.number).toBe(first.data.number);
    expect((await other.client.get(`/billing/invoices/${first.data.id}`)).status).toBe(404);
    expect((await other.client.get('/billing/invoices')).data.invoices).toHaveLength(0);
    // An organization cannot mark its own invoice paid.
    expect((await customer.client.post(`/admin/invoices/${first.data.id}/paid`, { paymentMethod: 'Bank transfer' })).status).toBe(404);

    expect((await admin.client.post(`/admin/invoices/${first.data.id}/paid`, { paymentMethod: '' })).status).toBe(400);
    const paid = await admin.client.post(`/admin/invoices/${first.data.id}/paid`, { paymentMethod: 'Bank transfer', note: 'Ref 88213' });
    expect(paid.data).toMatchObject({ status: 'paid', paymentMethod: 'Bank transfer', note: 'Ref 88213' });
    expect(paid.data.paidAt).toBeTruthy();
    expect((await admin.client.post(`/admin/invoices/${first.data.id}/paid`, { paymentMethod: 'Bank transfer' })).status).toBe(409);
    const after = (await admin.client.get(`/admin/organizations/${orgId}`)).data;
    expect(after).toMatchObject({ plan: 'professional', planStatus: 'active' });
    expect(new Date(after.paidUntil).toISOString().slice(0, 10)).toBe(period.periodEnd);

    // The unpaid one can be cancelled; a paid one cannot.
    expect((await admin.client.post(`/admin/invoices/${second.data.id}/void`)).data.status).toBe('void');
    expect((await admin.client.post(`/admin/invoices/${first.data.id}/void`)).status).toBe(409);
    expect((await admin.client.post(`/admin/invoices/${second.data.id}/paid`, { paymentMethod: 'Cash' })).status).toBe(409);
    const overview = (await admin.client.get('/admin/overview')).data;
    expect(overview.invoicesDue.every((row: { count: number }) => row.count >= 0)).toBe(true);
  });

  it('checks the amount, the dates and the currency', async () => {
    const admin = await platformAdmin();
    const orgId = await orgIdOf((await newTenant('Check Org')).client);
    const base = { plan: 'starter', periodStart: '2027-01-01', periodEnd: '2027-01-31', amount: 100, currency: 'PKR' };
    const post = (change: object) => admin.client.post(`/admin/organizations/${orgId}/invoices`, { ...base, ...change });
    expect((await post({ amount: 0 })).status).toBe(400);
    expect((await post({ amount: -5 })).status).toBe(400);
    expect((await post({ currency: 'BTC' })).status).toBe(400);
    expect((await post({ periodEnd: '2026-12-31' })).error?.message).toMatch(/end after it starts/);
    expect((await post({ periodEnd: '2029-01-31' })).error?.message).toMatch(/about a year/);
    expect((await post({ periodStart: '01/01/2027' })).status).toBe(400);
    expect((await post({})).status).toBe(201);
  });

  it('in invoice mode an organization can only ask for a plan; the operator sets it', async () => {
    const admin = await platformAdmin();
    const customer = await newTenant('Request Org');
    const orgId = await orgIdOf(customer.client);
    vi.stubEnv('BILLING_MODE', 'invoice');
    const asked = await customer.client.patch('/billing/plan', { plan: 'business' });
    expect(asked.data).toMatchObject({ plan: 'starter', requested: 'business', charged: false });
    expect((await customer.client.get('/me')).data.organization.plan).toBe('starter');
    expect((await customer.client.get('/billing/invoices')).data).toMatchObject({ mode: 'invoice', requestedPlan: 'business' });
    expect((await admin.client.get(`/admin/organizations/${orgId}`)).data.requestedPlan).toBe('business');
    expect((await admin.client.get('/admin/overview')).data.planRequests).toBeGreaterThanOrEqual(1);
    // Granting it clears the request.
    expect((await admin.client.patch(`/admin/organizations/${orgId}`, { plan: 'business' })).data).toMatchObject({ plan: 'business', requestedPlan: '' });
    // Without invoice mode the old self-service switch still works and charges nothing.
    vi.unstubAllEnvs();
    expect((await customer.client.patch('/billing/plan', { plan: 'professional' })).data).toMatchObject({ plan: 'professional', charged: false });
  });
});
