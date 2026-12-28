import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDb, schema } from '../src/server/db/client';
import { devOutbox, mailTransport, sendMail } from '../src/server/mail';
import { resetRateLimits } from '../src/server/ratelimit';
import { sha256 } from '../src/server/auth/session';
import { eq } from 'drizzle-orm';
import { Client, inviteMember, newTenant, PASSWORD, uniqueEmail } from './helpers';

const NEW_PASSWORD = 'another-long-passphrase';
const tokenOf = (link: string) => link.split('/reset-password/')[1];

/** The reset link "sent" to an address in development mode (printed, kept in memory, never delivered). */
function lastResetLink(to: string) {
  const message = [...devOutbox()].reverse().find((m) => m.to === to);
  return message?.text.match(/https?:\/\/\S+\/reset-password\/[a-f0-9]{64}/)?.[0] ?? null;
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetRateLimits();
});

describe('password reset', () => {
  it('a reset link sets a new password, works once and ends every session', async () => {
    const { client, email } = await newTenant('Reset Org');
    const anonymous = new Client();

    const requested = await anonymous.post('/auth/password-reset/request', { email });
    expect(requested.status).toBe(200);
    expect(requested.data.delivery).toBe('log');
    const link = lastResetLink(email);
    expect(link).toBeTruthy();
    const token = tokenOf(link!);

    // Only a hash is stored.
    const rows = await getDb().select().from(schema.passwordResets).where(eq(schema.passwordResets.tokenHash, sha256(token)));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);

    expect((await anonymous.get(`/auth/password-reset/lookup/${token}`)).data.valid).toBe(true);
    expect((await anonymous.post(`/auth/password-reset/confirm/${token}`, { password: 'short' })).status).toBe(400);
    expect((await anonymous.post(`/auth/password-reset/confirm/${token}`, { password: NEW_PASSWORD })).status).toBe(200);

    // The session that existed before the reset is gone.
    expect((await client.get('/me')).status).toBe(401);
    // Old password no longer works, the new one does.
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).status).toBe(401);
    const signedIn = new Client();
    expect((await signedIn.post('/auth/login', { email, password: NEW_PASSWORD })).status).toBe(200);

    // The link cannot be used a second time.
    expect((await anonymous.get(`/auth/password-reset/lookup/${token}`)).data.valid).toBe(false);
    expect((await anonymous.post(`/auth/password-reset/confirm/${token}`, { password: 'yet-another-passphrase' })).status).toBe(400);
    expect((await new Client().post('/auth/login', { email, password: NEW_PASSWORD })).status).toBe(200);

    const audit = await signedIn.get('/audit');
    expect(audit.data.some((entry: { action: string }) => entry.action === 'user.password_reset')).toBe(true);
  });

  it('answers the same for an unknown address and creates nothing', async () => {
    const unknown = uniqueEmail('nobody');
    const before = devOutbox().length;
    const response = await new Client().post('/auth/password-reset/request', { email: unknown });
    expect(response.status).toBe(200);
    expect(response.data).toEqual({ delivery: 'log' });
    expect(devOutbox().length).toBe(before);
  });

  it('a newer link replaces the older one, and an expired link is refused', async () => {
    const { email } = await newTenant('Reset Org 2');
    const anonymous = new Client();
    await anonymous.post('/auth/password-reset/request', { email });
    const first = tokenOf(lastResetLink(email)!);
    await anonymous.post('/auth/password-reset/request', { email });
    const second = tokenOf(lastResetLink(email)!);
    expect(second).not.toBe(first);
    expect((await anonymous.get(`/auth/password-reset/lookup/${first}`)).data.valid).toBe(false);

    await getDb().update(schema.passwordResets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.passwordResets.tokenHash, sha256(second)));
    expect((await anonymous.get(`/auth/password-reset/lookup/${second}`)).data.valid).toBe(false);
    expect((await anonymous.post(`/auth/password-reset/confirm/${second}`, { password: NEW_PASSWORD })).status).toBe(400);
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).status).toBe(200);
  });

  it('two requests with the same link cannot both succeed', async () => {
    const { email } = await newTenant('Reset Org 3');
    await new Client().post('/auth/password-reset/request', { email });
    const token = tokenOf(lastResetLink(email)!);
    const results = await Promise.all([
      new Client().post(`/auth/password-reset/confirm/${token}`, { password: 'first-winner-passphrase' }),
      new Client().post(`/auth/password-reset/confirm/${token}`, { password: 'second-winner-passphrase' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('limits how often a reset can be requested for one address', async () => {
    const email = uniqueEmail('flood');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await new Client().post('/auth/password-reset/request', { email }, { 'x-forwarded-for': `10.0.0.${i}` })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('in production without email it says so and creates no link', async () => {
    const { email } = await newTenant('Reset Org 4');
    const before = devOutbox().length;
    vi.stubEnv('NODE_ENV', 'production');
    expect(mailTransport()).toBe('none');
    const response = await new Client().post('/auth/password-reset/request', { email });
    expect(response.data).toEqual({ delivery: 'none' });
    expect(devOutbox().length).toBe(before);
    const rows = await getDb()
      .select({ id: schema.passwordResets.id })
      .from(schema.passwordResets)
      .innerJoin(schema.users, eq(schema.users.id, schema.passwordResets.userId))
      .where(eq(schema.users.email, email));
    expect(rows).toHaveLength(0);
  });
});

describe('change password', () => {
  it('needs the current password and signs out the other sessions', async () => {
    const { client, email } = await newTenant('Change Org');
    const otherDevice = new Client();
    await otherDevice.post('/auth/login', { email, password: PASSWORD });

    const wrong = await client.post('/me/password', { currentPassword: 'wrong-password-here', newPassword: NEW_PASSWORD });
    expect(wrong.status).toBe(400);
    expect(wrong.error?.code).toBe('wrong_password');
    expect((await client.get('/me')).status).toBe(200);
    expect((await client.post('/me/password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    expect((await client.post('/me/password', { currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400);
    expect((await client.post('/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(200);

    expect((await client.get('/me')).status).toBe(200);
    expect((await otherDevice.get('/me')).status).toBe(401);
    expect((await new Client().post('/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await new Client().post('/auth/login', { email, password: NEW_PASSWORD })).status).toBe(200);
    expect((await new Client().post('/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(401);
  });
});

describe('reset link created by an owner or admin', () => {
  it('lets a member back in, is audited, and follows the role rules', async () => {
    const { client: owner } = await newTenant('Link Org');
    const operator = await inviteMember(owner, 'operator');
    const admin = await inviteMember(owner, 'admin');
    const members = (await owner.get('/members')).data as Array<{ userId: string; email: string; role: string }>;
    const idOf = (email: string) => members.find((m) => m.email === email)!.userId;
    const ownerId = members.find((m) => m.role === 'owner')!.userId;

    // Operators cannot create links; nobody can create one for themselves; an admin cannot for an owner.
    expect((await operator.client.post(`/members/${idOf(admin.email)}/reset-link`)).status).toBe(403);
    expect((await owner.post(`/members/${ownerId}/reset-link`)).status).toBe(403);
    expect((await admin.client.post(`/members/${ownerId}/reset-link`)).status).toBe(403);

    const created = await admin.client.post(`/members/${idOf(operator.email)}/reset-link`);
    expect(created.status).toBe(201);
    const token = tokenOf(created.data.link);
    expect((await new Client().post(`/auth/password-reset/confirm/${token}`, { password: NEW_PASSWORD })).status).toBe(200);
    expect((await operator.client.get('/me')).status).toBe(401);
    expect((await new Client().post('/auth/login', { email: operator.email, password: NEW_PASSWORD })).status).toBe(200);

    const audit = await owner.get('/audit');
    expect(audit.data.some((entry: { action: string }) => entry.action === 'member.reset_link_created')).toBe(true);
  });

  it('is refused for someone from another organization, or who also belongs to one', async () => {
    const { client: ownerA } = await newTenant('Link Org A');
    const { client: ownerB, email: emailB } = await newTenant('Link Org B');
    const ownerBId = ((await ownerB.get('/me')).data as { user: { id: string } }).user.id;

    // Not a member here: indistinguishable from "does not exist".
    expect((await ownerA.post(`/members/${ownerBId}/reset-link`)).status).toBe(404);

    // Owner B also joins organization A. Organization A must not be able to take over that account.
    const invitation = await ownerA.post('/invitations', { email: emailB, role: 'operator' });
    const inviteToken = invitation.data.link.split('/invite/')[1];
    expect((await new Client().post(`/invitations/accept/${inviteToken}`, { password: PASSWORD })).status).toBe(200);
    const refused = await ownerA.post(`/members/${ownerBId}/reset-link`);
    expect(refused.status).toBe(409);
    expect(refused.error?.code).toBe('shared_account');
  });
});

describe('email delivery', () => {
  it('in development nothing is sent: the message is only kept for the log', async () => {
    const result = await sendMail({ to: 'someone@example.test', subject: 'Hello', text: 'Body' });
    expect(result).toEqual({ delivered: false, transport: 'log' });
    expect(devOutbox().at(-1)).toEqual({ to: 'someone@example.test', subject: 'Hello', text: 'Body' });
  });

  it('with SMTP configured, the invitation is handed to the mail server', async () => {
    // A minimal SMTP server on a local port: enough of the protocol to accept one message.
    const received: { from: string; to: string; data: string }[] = [];
    const server = net.createServer((socket) => {
      let inData = false;
      let buffer = '';
      const current = { from: '', to: '', data: '' };
      socket.write('220 test ESMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          received.push({ ...current });
          socket.write('250 queued\r\n');
        }
        let newline: number;
        while (!inData && (newline = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 2);
          const command = line.slice(0, 4).toUpperCase();
          if (command === 'EHLO') socket.write('250-test\r\n250 8BITMIME\r\n');
          else if (command === 'MAIL') { current.from = line; socket.write('250 ok\r\n'); }
          else if (command === 'RCPT') { current.to = line; socket.write('250 ok\r\n'); }
          else if (command === 'DATA') { inData = true; socket.write('354 go ahead\r\n'); }
          else if (command === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      vi.stubEnv('SMTP_URL', `smtp://127.0.0.1:${port}`);
      vi.stubEnv('MAIL_FROM', 'Workforce AI <no-reply@example.test>');
      expect(mailTransport()).toBe('smtp');

      const { client: owner } = await newTenant('Mail Org');
      const invitee = uniqueEmail('invitee');
      const invitation = await owner.post('/invitations', { email: invitee, role: 'analyst' });
      expect(invitation.status).toBe(201);
      expect(invitation.data.emailed).toBe(true);

      // Two messages reach the mail server: the owner's "confirm your email" and the invitation.
      await vi.waitFor(() => expect(received).toHaveLength(2));
      const decode = (data: string) => data.replace(/=\r\n/g, '').replace(/=3D/g, '=');
      const invite = received.find((message) => message.to.includes(invitee));
      expect(invite).toBeTruthy();
      expect(invite!.from).toContain('no-reply@example.test');
      // The body may be transfer-encoded with soft line breaks; undo them before looking for the link.
      expect(decode(invite!.data)).toContain(invitation.data.link);
      const confirm = received.find((message) => message !== invite)!;
      expect(decode(confirm.data)).toMatch(/\/verify-email\/[a-f0-9]{64}/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('without SMTP an invitation is not emailed and says so', async () => {
    const { client: owner } = await newTenant('No Mail Org');
    const invitation = await owner.post('/invitations', { email: uniqueEmail('invitee'), role: 'analyst' });
    expect(invitation.data.emailed).toBe(false);
    expect(invitation.data.link).toContain('/invite/');
  });
});
