import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentStep, newRecoveryCodes, normaliseRecoveryCode, totpAt, verifyTotp, base32Decode, base32Encode } from '../src/server/auth/totp';
import { decryptSecret, encryptSecret } from '../src/server/crypto';
import { getDb, schema } from '../src/server/db/client';
import { devOutbox } from '../src/server/mail';
import { resetRateLimits } from '../src/server/ratelimit';
import { Client, inviteMember, newTenant, PASSWORD } from './helpers';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  resetRateLimits();
});

const verifyLink = (to: string) => [...devOutbox()].reverse().find((m) => m.to === to && m.text.includes('/verify-email/'))?.text.match(/\/verify-email\/([a-f0-9]{64})/)?.[1] ?? null;

/** A code the authenticator app would show `stepsAhead` steps from now. Each test uses a new step, as a code works once. */
const codeFor = (secret: string, stepsAhead = 0) => totpAt(secret, currentStep() + stepsAhead);

describe('authenticator codes', () => {
  it('matches the published RFC 6238 test values', () => {
    // RFC 6238 appendix B, SHA-1, secret "12345678901234567890"; the RFC lists 8 digits, the last 6 are compared.
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(secret, Math.floor(1234567890 / 30))).toBe('005924');
    expect(totpAt(secret, Math.floor(2000000000 / 30))).toBe('279037');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });

  it('accepts the current code and its neighbours, nothing else', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    const now = 1_700_000_000_000;
    const step = currentStep(now);
    expect(verifyTotp(secret, totpAt(secret, step), now)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(secret, totpAt(secret, step + 3), now)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
    expect(verifyTotp(secret, '12345', now)).toBeNull();
  });

  it('makes recovery codes that survive spacing and case', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
    expect(normaliseRecoveryCode(` ${codes[0].toUpperCase()} `)).toBe(codes[0].replace(/-/g, ''));
  });
});

describe('stored secrets', () => {
  it('encrypts and reads back; a changed key or damaged value reads as nothing', () => {
    vi.stubEnv('APP_SECRET', 'first-secret-of-enough-length');
    const stored = encryptSecret('JBSWY3DPEHPK3PXP');
    expect(stored).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(stored)).toBe('JBSWY3DPEHPK3PXP');
    expect(encryptSecret('JBSWY3DPEHPK3PXP')).not.toBe(stored);
    expect(decryptSecret(`${stored.slice(0, -2)}AA`)).toBeNull();
    vi.stubEnv('APP_SECRET', 'second-secret-of-enough-length');
    expect(decryptSecret(stored)).toBeNull();
  });

  it('refuses to store secrets in production without APP_SECRET', async () => {
    const { client } = await newTenant('No Secret Org');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_SECRET', '');
    expect((await client.get('/me/security')).data.twoFactorAvailable).toBe(false);
    const setup = await client.post('/me/two-factor/setup');
    expect(setup.status).toBe(503);
    expect(setup.error?.code).toBe('secret_storage_off');
  });
});

describe('email confirmation', () => {
  it('a new account is unconfirmed until its link is used, once', async () => {
    const { client, email } = await newTenant('Verify Org');
    expect((await client.get('/me/security')).data).toMatchObject({ emailVerified: false, emailDelivery: 'log' });
    await vi.waitFor(() => expect(verifyLink(email)).toBeTruthy());
    const token = verifyLink(email)!;

    const anonymous = new Client();
    expect((await anonymous.post('/auth/verify-email/not-a-token')).status).toBe(400);
    expect((await anonymous.post(`/auth/verify-email/${token}`)).status).toBe(200);
    expect((await anonymous.post(`/auth/verify-email/${token}`)).status).toBe(400);
    expect((await client.get('/me/security')).data.emailVerified).toBe(true);
    expect((await client.get('/me')).data.user.emailVerified).toBe(true);
  });

  it('a new link replaces the old one, and nothing is created when the server cannot send email', async () => {
    const { client, email } = await newTenant('Resend Org');
    await vi.waitFor(() => expect(verifyLink(email)).toBeTruthy());
    const first = verifyLink(email)!;
    expect((await client.post('/me/verify-email')).data.delivery).toBe('log');
    const second = verifyLink(email)!;
    expect(second).not.toBe(first);
    expect((await new Client().post(`/auth/verify-email/${first}`)).status).toBe(400);

    vi.stubEnv('NODE_ENV', 'production');
    const before = devOutbox().length;
    expect((await client.post('/me/verify-email')).data.delivery).toBe('none');
    expect(devOutbox().length).toBe(before);
    vi.unstubAllEnvs();
    expect((await new Client().post(`/auth/verify-email/${second}`)).status).toBe(200);
  });
});

describe('two-step sign-in', () => {
  async function withTwoFactor(name: string) {
    const { client, email } = await newTenant(name);
    const setup = await client.post('/me/two-factor/setup');
    expect(setup.status).toBe(200);
    expect(setup.data.qrSvg).toContain('<svg');
    expect(setup.data.uri).toContain(`secret=${setup.data.secret}`);
    const secret = setup.data.secret as string;
    return { client, email, secret };
  }

  it('stores the secret encrypted and only switches on after a correct code', async () => {
    const { client, email, secret } = await withTwoFactor('2FA Setup Org');
    const [row] = await getDb().select().from(schema.users).where(eq(schema.users.email, email));
    expect(row.totpSecret).toBeTruthy();
    expect(row.totpSecret).not.toContain(secret);
    expect(row.totpEnabledAt).toBeNull();

    // Until it is switched on, sign-in is unchanged.
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).data.twoFactor).toBe(false);
    const wrong = await client.post('/me/two-factor/enable', { code: '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.error?.code).toBe('wrong_code');

    const other = new Client();
    await other.post('/auth/login', { email, password: PASSWORD });
    const enabled = await client.post('/me/two-factor/enable', { code: codeFor(secret) });
    expect(enabled.status).toBe(200);
    expect(enabled.data.recoveryCodes).toHaveLength(10);
    // The device that switched it on stays signed in; the others must pass the second step.
    expect((await client.get('/me')).status).toBe(200);
    expect((await other.get('/me')).status).toBe(401);
    expect((await client.get('/me/security')).data).toMatchObject({ twoFactor: true, recoveryCodesLeft: 10 });
    const [after] = await getDb().select().from(schema.users).where(eq(schema.users.email, email));
    expect(JSON.stringify(after.recoveryCodes)).not.toContain(enabled.data.recoveryCodes[0]);
  });

  it('sign-in needs the code: no session from the password alone', async () => {
    const { client, email, secret } = await withTwoFactor('2FA Login Org');
    await client.post('/me/two-factor/enable', { code: codeFor(secret) });

    const browser = new Client();
    const first = await browser.post('/auth/login', { email, password: PASSWORD });
    expect(first.status).toBe(200);
    expect(first.data.twoFactor).toBe(true);
    expect(browser.cookie).toBe('');
    expect((await browser.get('/me')).status).toBe(401);

    const bad = await browser.post('/auth/login/two-factor', { challenge: first.data.challenge, code: '123456' });
    expect(bad.status).toBe(400);
    expect(bad.error?.code).toBe('wrong_code');
    expect(browser.cookie).toBe('');

    // The code already used to switch it on is refused.
    expect((await browser.post('/auth/login/two-factor', { challenge: first.data.challenge, code: codeFor(secret) })).status).toBe(400);
    const ok = await browser.post('/auth/login/two-factor', { challenge: first.data.challenge, code: codeFor(secret, 1) });
    expect(ok.status).toBe(200);
    expect((await browser.get('/me')).data.user.twoFactor).toBe(true);
    // A finished attempt cannot be replayed.
    expect((await new Client().post('/auth/login/two-factor', { challenge: first.data.challenge, code: codeFor(secret, 1) })).error?.code).toBe('challenge_expired');
  });

  it('gives up on an attempt after five wrong codes', async () => {
    const { client, email, secret } = await withTwoFactor('2FA Guess Org');
    await client.post('/me/two-factor/enable', { code: codeFor(secret) });
    const browser = new Client();
    const { data } = await browser.post('/auth/login', { email, password: PASSWORD });
    for (let i = 0; i < 5; i++) expect((await browser.post('/auth/login/two-factor', { challenge: data.challenge, code: String(100000 + i) })).error?.code).toBe('wrong_code');
    resetRateLimits();
    const locked = await browser.post('/auth/login/two-factor', { challenge: data.challenge, code: codeFor(secret, 1) });
    expect(locked.error?.code).toBe('challenge_expired');
    expect(browser.cookie).toBe('');
  });

  it('a recovery code signs in exactly once', async () => {
    const { client, email, secret } = await withTwoFactor('2FA Recovery Org');
    const { data } = await client.post('/me/two-factor/enable', { code: codeFor(secret) });
    const recovery = data.recoveryCodes[3] as string;

    const first = new Client();
    const a = await first.post('/auth/login', { email, password: PASSWORD });
    expect((await first.post('/auth/login/two-factor', { challenge: a.data.challenge, code: recovery.toUpperCase() })).status).toBe(200);
    expect((await first.get('/me/security')).data.recoveryCodesLeft).toBe(9);

    const second = new Client();
    const b = await second.post('/auth/login', { email, password: PASSWORD });
    expect((await second.post('/auth/login/two-factor', { challenge: b.data.challenge, code: recovery })).status).toBe(400);

    // New codes replace the old ones; the password is needed.
    expect((await first.post('/me/two-factor/recovery-codes', { password: 'wrong-password-here' })).error?.code).toBe('wrong_password');
    const fresh = await first.post('/me/two-factor/recovery-codes', { password: PASSWORD });
    expect(fresh.data.recoveryCodes).toHaveLength(10);
    expect(fresh.data.recoveryCodes).not.toContain(data.recoveryCodes[0]);
  });

  it('turning it off needs the password and removes the secret', async () => {
    const { client, email, secret } = await withTwoFactor('2FA Off Org');
    await client.post('/me/two-factor/enable', { code: codeFor(secret) });
    expect((await client.post('/me/two-factor/disable', { password: 'wrong-password-here' })).status).toBe(400);
    expect((await client.post('/me/two-factor/disable', { password: PASSWORD })).status).toBe(200);
    const [row] = await getDb().select().from(schema.users).where(eq(schema.users.email, email));
    expect(row).toMatchObject({ totpSecret: null, totpEnabledAt: null, recoveryCodes: [] });
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).data.twoFactor).toBe(false);
    const audit = await client.get('/audit');
    expect(audit.data.map((entry: { action: string }) => entry.action)).toEqual(expect.arrayContaining(['user.two_factor_enabled', 'user.two_factor_disabled']));
  });
});

describe('sessions', () => {
  it('signs out every other device and keeps this one', async () => {
    const { client, email } = await newTenant('Sessions Org');
    const laptop = new Client();
    const phone = new Client();
    await laptop.post('/auth/login', { email, password: PASSWORD });
    await phone.post('/auth/login', { email, password: PASSWORD });
    expect((await client.get('/me/security')).data.activeSessions).toBe(3);
    expect((await client.post('/me/sessions/sign-out-others')).data.ended).toBe(2);
    expect((await client.get('/me')).status).toBe(200);
    expect((await laptop.get('/me')).status).toBe(401);
    expect((await phone.get('/me')).status).toBe(401);
  });
});

describe('export and deletion', () => {
  it('only an owner can download the data, and it holds no secrets', async () => {
    const { client } = await newTenant('Export Org');
    const admin = await inviteMember(client, 'admin');
    await client.post('/knowledge/sources', { title: 'Hours', content: 'We are open from nine to five on weekdays.', visibility: 'public' });
    await client.post('/leads', { name: 'Ayesha Khan', email: 'ayesha@example.test', requirement: 'Wants a quote' });

    expect((await admin.client.get('/organizations/current/export')).status).toBe(403);
    const response = await client.get('/organizations/current/export');
    expect(response.status).toBe(200);
    expect(response.raw.headers.get('content-disposition')).toMatch(/attachment; filename="export-org-export-\d{4}-\d{2}-\d{2}\.json"/);
    const text = await response.raw.text();
    const data = JSON.parse(text);
    expect(data.organization.name).toBe('Export Org');
    expect(data.members).toHaveLength(2);
    expect(data.contacts[0].name).toBe('Ayesha Khan');
    expect(data.knowledgeSources[0].title).toBe('Hours');
    for (const secret of ['passwordHash', 'password_hash', 'tokenHash', 'totpSecret', 'embedding"', 'scrypt']) expect(text).not.toContain(secret);
    expect((await client.get('/audit')).data.some((entry: { action: string }) => entry.action === 'organization.exported')).toBe(true);
  });

  it('exports only this organization', async () => {
    const a = await newTenant('Export A');
    const b = await newTenant('Export B');
    await b.client.post('/leads', { name: 'Only In B', email: 'b-only@example.test', requirement: 'x' });
    const text = await (await a.client.get('/organizations/current/export')).raw.text();
    expect(text).not.toContain('Only In B');
    expect(text).not.toContain('Export B');
  });

  it('deleting the organization needs the owner, the password and the exact name', async () => {
    const { client, email } = await newTenant('Delete Me Org');
    const admin = await inviteMember(client, 'admin');
    await client.post('/leads', { name: 'Gone Soon', email: 'gone@example.test', requirement: 'x' });
    const body = { password: PASSWORD, confirmName: 'Delete Me Org' };

    expect((await admin.client.delete('/organizations/current', body)).status).toBe(403);
    expect((await client.delete('/organizations/current', { ...body, password: 'wrong-password-here' })).error?.code).toBe('wrong_password');
    expect((await client.delete('/organizations/current', { ...body, confirmName: 'delete me org' })).status).toBe(400);
    expect((await client.get('/me')).status).toBe(200);

    expect((await client.delete('/organizations/current', body)).status).toBe(200);
    expect((await client.get('/me')).status).toBe(401);
    expect((await admin.client.get('/me')).status).toBe(401);
    // Accounts that belonged only to this organization are gone.
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await new Client().post('/auth/login', { email: admin.email, password: PASSWORD })).status).toBe(401);
    expect(await getDb().select().from(schema.contacts).where(eq(schema.contacts.name, 'Gone Soon'))).toHaveLength(0);
  });

  it('a person in two organizations keeps their account when one is deleted', async () => {
    const first = await newTenant('Shared One');
    const second = await newTenant('Shared Two');
    const invitation = await second.client.post('/invitations', { email: first.email, role: 'admin' });
    const token = invitation.data.link.split('/invite/')[1];
    expect((await first.client.post(`/invitations/accept/${token}`, { password: PASSWORD })).status).toBe(200);

    expect((await second.client.delete('/organizations/current', { password: PASSWORD, confirmName: 'Shared Two' })).status).toBe(200);
    const again = new Client();
    expect((await again.post('/auth/login', { email: first.email, password: PASSWORD })).status).toBe(200);
    expect((await again.get('/me')).data.organization.name).toBe('Shared One');
  });

  it('an account can be deleted unless it would leave an organization without an owner', async () => {
    const { client } = await newTenant('Account Delete Org');
    const operator = await inviteMember(client, 'operator');

    const lastOwner = await client.delete('/me', { password: PASSWORD });
    expect(lastOwner.status).toBe(409);
    expect(lastOwner.error?.code).toBe('last_owner');

    expect((await operator.client.delete('/me', { password: 'wrong-password-here' })).error?.code).toBe('wrong_password');
    expect((await operator.client.delete('/me', { password: PASSWORD })).status).toBe(200);
    expect((await operator.client.get('/me')).status).toBe(401);
    expect((await new Client().post('/auth/login', { email: operator.email, password: PASSWORD })).status).toBe(401);
    expect((await client.get('/members')).data).toHaveLength(1);
    expect((await client.get('/audit')).data.some((entry: { action: string }) => entry.action === 'member.deleted_own_account')).toBe(true);
  });
});
