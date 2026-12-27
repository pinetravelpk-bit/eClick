import { randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { audit } from '../audit';
import { config } from '../config';
import { getDb, schema } from '../db/client';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../errors';
import { mailTransport, sendMail, type MailTransport } from '../mail';
import { hashPassword, verifyPassword } from './password';
import { sha256, type Session } from './session';

const { users, memberships, passwordResets, sessions } = schema;

export const RESET_MINUTES = 60;
const TOKEN = /^[a-f0-9]{64}$/;

/** Creates a single-use link. Any earlier unused link for the same person stops working. */
async function issueResetToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await getDb().transaction(async (tx) => {
    await tx.delete(passwordResets).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
    await tx.insert(passwordResets).values({ userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) });
  });
  return `${config.appUrl}/reset-password/${token}`;
}

/**
 * "Forgot password". The answer never says whether the address has an account; it only reports how this
 * server delivers email, which is the same for every address:
 *   smtp → a link is emailed, log → development: the link is printed in the server log,
 *   none → nothing can be sent, so no link is created at all.
 */
export async function requestPasswordReset(emailAddress: string): Promise<{ delivery: MailTransport }> {
  const delivery = mailTransport();
  if (delivery === 'none') return { delivery };
  const [user] = await getDb()
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.email, emailAddress.toLowerCase()))
    .limit(1);
  if (user) {
    const link = await issueResetToken(user.id);
    // Not awaited: waiting for the mail server only for real accounts would reveal which addresses exist.
    void sendMail({
      to: user.email,
      subject: 'Reset your Workforce AI password',
      text: [
        `Hello ${user.name},`,
        '',
        'Someone asked to reset the password for this Workforce AI account. Open this link to choose a new one:',
        link,
        '',
        `The link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for it, ignore this message — your password stays the same.`,
      ].join('\n'),
    }).catch((error) => console.error('[mail] password reset message failed', error instanceof Error ? error.message : error));
  }
  return { delivery };
}

export async function describeReset(token: string): Promise<{ valid: boolean }> {
  if (!TOKEN.test(token)) return { valid: false };
  const [row] = await getDb()
    .select({ id: passwordResets.id })
    .from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
    .limit(1);
  return { valid: Boolean(row) };
}

/** Sets the new password, uses up the link and signs the person out everywhere. They sign in again afterwards. */
export async function confirmPasswordReset(token: string, password: string) {
  const invalid = () => badRequest('This reset link is invalid, already used or expired. Request a new one.');
  if (!TOKEN.test(token)) throw invalid();
  const passwordHash = await hashPassword(password);
  const userId = await getDb().transaction(async (tx) => {
    // Claiming the row in one statement means two requests with the same link cannot both succeed.
    const [claimed] = await tx
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .returning({ userId: passwordResets.userId });
    if (!claimed) return null;
    await tx.update(users).set({ passwordHash }).where(eq(users.id, claimed.userId));
    await tx.delete(sessions).where(eq(sessions.userId, claimed.userId));
    const orgs = await tx.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, claimed.userId));
    for (const { orgId } of orgs) {
      await audit(orgId, { type: 'user', userId: claimed.userId }, 'user.password_reset', { type: 'user', id: claimed.userId }, tx);
    }
    return claimed.userId;
  });
  if (!userId) throw invalid();
}

/** Signed-in change. Needs the current password; every other session of this person is ended. */
export async function changePassword(session: Session, input: { currentPassword: string; newPassword: string }) {
  const [user] = await getDb().select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, session.userId)).limit(1);
  // Not a 401: the person is signed in, they only mistyped. A 401 would send the browser to the sign-in page.
  if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) throw new ApiError(400, 'wrong_password', 'Your current password is not correct.');
  if (input.currentPassword === input.newPassword) throw badRequest('Choose a password that is different from the current one.');
  const passwordHash = await hashPassword(input.newPassword);
  await getDb().transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, session.userId));
    await tx.delete(sessions).where(and(eq(sessions.userId, session.userId), ne(sessions.tokenHash, session.tokenHash)));
    await tx.delete(passwordResets).where(and(eq(passwordResets.userId, session.userId), isNull(passwordResets.usedAt)));
    await audit(session.orgId, { type: 'user', userId: session.userId }, 'user.password_changed', { type: 'user', id: session.userId }, tx);
  });
}

/**
 * An owner or admin creates a reset link for a member and hands it over — the way back in when the server
 * has no email. Whoever holds the link controls the account, so it is limited to people whose only
 * organization is this one, an admin cannot create one for an owner, and it is written to the audit log.
 */
export async function createMemberResetLink(session: Session, userId: string) {
  if (userId === session.userId) throw forbidden('Use "Change password" in Settings for your own account.');
  const [member] = await getDb()
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.orgId, session.orgId), eq(memberships.userId, userId)))
    .limit(1);
  if (!member) throw notFound('Member not found');
  if (member.role === 'owner' && session.role !== 'owner') throw forbidden('Only an owner can create a reset link for an owner.');
  const [{ count }] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  if (Number(count) > 1) {
    throw conflict('This person also belongs to another organization, so only they can reset their password (with "Forgot password").', 'shared_account');
  }
  const link = await issueResetToken(userId);
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'member.reset_link_created', { type: 'user', id: userId, summary: member.role });
  return { link, expiresInMinutes: RESET_MINUTES };
}
