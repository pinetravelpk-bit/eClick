import { randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { audit } from '../audit';
import { config } from '../config';
import { decryptSecret, encryptSecret, secretStorageAvailable } from '../crypto';
import { getDb, schema } from '../db/client';
import { ApiError, badRequest, conflict, forbidden, unauthorized } from '../errors';
import { mailTransport, sendMail, type MailTransport } from '../mail';
import { verifyPassword } from './password';
import { createSession, sha256, type Session } from './session';
import { newRecoveryCodes, newTotpSecret, normaliseRecoveryCode, otpauthUri, verifyTotp } from './totp';

const { users, memberships, organizations, sessions, emailVerifications, loginChallenges } = schema;
const TOKEN = /^[a-f0-9]{64}$/;

// ── Email verification ──────────────────────────────────────────────────────

export const VERIFY_HOURS = 48;

/**
 * Sends a link that confirms the address. Returns how this server delivers email:
 * smtp → emailed; log → development, printed in the server log; none → nothing can be sent, so no
 * link is created and the address stays unconfirmed.
 */
export async function sendVerificationEmail(userId: string): Promise<{ delivery: MailTransport }> {
  const delivery = mailTransport();
  if (delivery === 'none') return { delivery };
  const [user] = await getDb().select({ email: users.email, name: users.name, verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.verifiedAt) return { delivery };
  const token = randomBytes(32).toString('hex');
  await getDb().transaction(async (tx) => {
    await tx.delete(emailVerifications).where(and(eq(emailVerifications.userId, userId), isNull(emailVerifications.usedAt)));
    await tx.insert(emailVerifications).values({ userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_HOURS * 3_600_000) });
  });
  await sendMail({
    to: user.email,
    subject: 'Confirm your email address for Workforce AI',
    text: [
      `Hello ${user.name},`,
      '',
      'Open this link to confirm that this email address is yours:',
      `${config.appUrl}/verify-email/${token}`,
      '',
      `The link works once and expires in ${VERIFY_HOURS} hours. If you did not create a Workforce AI account, ignore this message.`,
    ].join('\n'),
  });
  return { delivery };
}

export async function confirmEmail(token: string): Promise<{ ok: true }> {
  const invalid = () => badRequest('This confirmation link is invalid, already used or expired. Sign in and ask for a new one in Settings.');
  if (!TOKEN.test(token)) throw invalid();
  const done = await getDb().transaction(async (tx) => {
    const [claimed] = await tx
      .update(emailVerifications)
      .set({ usedAt: new Date() })
      .where(and(eq(emailVerifications.tokenHash, sha256(token)), isNull(emailVerifications.usedAt), gt(emailVerifications.expiresAt, new Date())))
      .returning({ userId: emailVerifications.userId });
    if (!claimed) return false;
    await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, claimed.userId));
    return true;
  });
  if (!done) throw invalid();
  return { ok: true };
}

// ── Two-step sign-in ────────────────────────────────────────────────────────

// The same code is refused a second time. Kept in memory: enough for one web process.
const usedSteps = new Map<string, number>();
function claimStep(userId: string, step: number): boolean {
  if ((usedSteps.get(userId) ?? -1) >= step) return false;
  usedSteps.set(userId, step);
  return true;
}

async function loadUser(userId: string) {
  const [user] = await getDb().select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw unauthorized();
  return user;
}

/** Step 1 of setup: a new secret is stored (not yet active) and shown once as a QR code and as text. */
export async function startTwoFactorSetup(session: Session) {
  if (!secretStorageAvailable()) {
    throw new ApiError(503, 'secret_storage_off', 'Two-step sign-in is unavailable: this server has no APP_SECRET set. Ask the person who runs the server to set it.');
  }
  const user = await loadUser(session.userId);
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on. Turn it off first to set it up again.');
  const secret = newTotpSecret();
  await getDb().update(users).set({ totpSecret: encryptSecret(secret) }).where(eq(users.id, user.id));
  const uri = otpauthUri(secret, user.email);
  return { secret, uri, qrSvg: await QRCode.toString(uri, { type: 'svg', margin: 1, width: 200, errorCorrectionLevel: 'M' }) };
}

/** Step 2: a code from the app proves the secret was saved. Recovery codes are returned once. */
export async function enableTwoFactor(session: Session, code: string) {
  const user = await loadUser(session.userId);
  if (user.totpEnabledAt) throw conflict('Two-step sign-in is already on.');
  const secret = decryptSecret(user.totpSecret);
  if (!secret) throw badRequest('Start the setup again: no pending authenticator secret was found.');
  const step = verifyTotp(secret, code);
  if (step === null || !claimStep(user.id, step)) throw new ApiError(400, 'wrong_code', 'That code is not correct. Check the time on your phone and enter the newest code.');
  const recoveryCodes = newRecoveryCodes();
  await getDb().transaction(async (tx) => {
    await tx
      .update(users)
      .set({ totpEnabledAt: new Date(), recoveryCodes: recoveryCodes.map((item) => sha256(normaliseRecoveryCode(item))) })
      .where(eq(users.id, user.id));
    // Other devices stay signed in only if they pass the second step again.
    await tx.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.tokenHash, session.tokenHash)));
    await audit(session.orgId, { type: 'user', userId: user.id }, 'user.two_factor_enabled', { type: 'user', id: user.id }, tx);
  });
  return { recoveryCodes };
}

export async function disableTwoFactor(session: Session, password: string) {
  const user = await loadUser(session.userId);
  if (!(await verifyPassword(password, user.passwordHash))) throw new ApiError(400, 'wrong_password', 'Your password is not correct.');
  await getDb().transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, recoveryCodes: [] }).where(eq(users.id, user.id));
    await audit(session.orgId, { type: 'user', userId: user.id }, 'user.two_factor_disabled', { type: 'user', id: user.id }, tx);
  });
}

export async function regenerateRecoveryCodes(session: Session, password: string) {
  const user = await loadUser(session.userId);
  if (!user.totpEnabledAt) throw badRequest('Two-step sign-in is not on.');
  if (!(await verifyPassword(password, user.passwordHash))) throw new ApiError(400, 'wrong_password', 'Your password is not correct.');
  const recoveryCodes = newRecoveryCodes();
  await getDb()
    .update(users)
    .set({ recoveryCodes: recoveryCodes.map((item) => sha256(normaliseRecoveryCode(item))) })
    .where(eq(users.id, user.id));
  return { recoveryCodes };
}

export const CHALLENGE_MINUTES = 5;
const CHALLENGE_ATTEMPTS = 5;

/** After a correct password: a short-lived token that is only useful together with a code. */
export async function createLoginChallenge(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await getDb().delete(loginChallenges).where(lt(loginChallenges.expiresAt, new Date()));
  await getDb().insert(loginChallenges).values({ tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60_000) });
  return token;
}

/** Second step of sign-in: an authenticator code or an unused recovery code. Returns a session token. */
export async function completeLoginChallenge(challenge: string, code: string): Promise<string> {
  const expired = () => new ApiError(400, 'challenge_expired', 'This sign-in attempt expired. Enter your email and password again.');
  if (!TOKEN.test(challenge)) throw expired();
  const tokenHash = sha256(challenge);
  // Counting the attempt first means a stolen password cannot be used to guess codes without limit.
  const [row] = await getDb()
    .update(loginChallenges)
    .set({ attempts: sql`${loginChallenges.attempts} + 1` })
    .where(and(eq(loginChallenges.tokenHash, tokenHash), gt(loginChallenges.expiresAt, new Date())))
    .returning();
  if (!row) throw expired();
  if (row.attempts > CHALLENGE_ATTEMPTS) {
    await getDb().delete(loginChallenges).where(eq(loginChallenges.tokenHash, tokenHash));
    throw expired();
  }
  const user = await loadUser(row.userId);
  const secret = decryptSecret(user.totpSecret);
  let ok = false;
  if (secret) {
    const step = verifyTotp(secret, code);
    ok = step !== null && claimStep(user.id, step);
  }
  if (!ok) {
    const hash = sha256(normaliseRecoveryCode(code));
    if (user.recoveryCodes.includes(hash)) {
      // Removing the code in the same statement that checks it makes each code usable exactly once.
      const [used] = await getDb()
        .update(users)
        .set({ recoveryCodes: sql`${users.recoveryCodes} - ${hash}::text` })
        .where(and(eq(users.id, user.id), sql`${users.recoveryCodes} ? ${hash}`))
        .returning({ id: users.id });
      ok = Boolean(used);
    }
  }
  if (!ok) throw new ApiError(400, 'wrong_code', 'That code is not correct.');
  await getDb().delete(loginChallenges).where(eq(loginChallenges.tokenHash, tokenHash));
  const [membership] = await getDb().select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, user.id)).orderBy(asc(memberships.createdAt)).limit(1);
  if (!membership) throw new ApiError(403, 'no_organization', 'This account no longer belongs to any organization.');
  return createSession(user.id, membership.orgId);
}

export async function securityStatus(session: Session) {
  const user = await loadUser(session.userId);
  const [{ count }] = await getDb().select({ count: sql<number>`count(*)` }).from(sessions).where(and(eq(sessions.userId, user.id), gt(sessions.expiresAt, new Date())));
  return {
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    emailDelivery: mailTransport(),
    twoFactor: Boolean(user.totpEnabledAt),
    twoFactorAvailable: secretStorageAvailable(),
    recoveryCodesLeft: user.totpEnabledAt ? user.recoveryCodes.length : 0,
    activeSessions: Number(count),
    locale: user.locale,
  };
}

export async function signOutOtherSessions(session: Session) {
  const removed = await getDb().delete(sessions).where(and(eq(sessions.userId, session.userId), ne(sessions.tokenHash, session.tokenHash))).returning({ tokenHash: sessions.tokenHash });
  return { ended: removed.length };
}

export async function setLocale(session: Session, locale: string) {
  await getDb().update(users).set({ locale }).where(eq(users.id, session.userId));
}

// ── Export and deletion ─────────────────────────────────────────────────────

/**
 * Everything this organization holds, as one JSON document. Password hashes, session tokens,
 * authenticator secrets, stored channel credentials and embeddings are left out.
 */
export async function exportOrganization(session: Session) {
  const db = getDb();
  const orgId = session.orgId;
  const of = <T extends { orgId: unknown }>(table: T) => eq(table.orgId as never, orgId);
  const s = schema;
  const [organization] = await db
    .select({ id: organizations.id, name: organizations.name, plan: organizations.plan, timezone: organizations.timezone, openingHours: organizations.openingHours, slotMinutes: organizations.slotMinutes, createdAt: organizations.createdAt })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const members = await db
    .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, joinedAt: memberships.createdAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId));
  const data = {
    exportedAt: new Date().toISOString(),
    exportedBy: session.email,
    note: 'Password hashes, sign-in sessions, authenticator secrets, channel credentials and search vectors are not included.',
    organization,
    members,
    employees: await db.select().from(s.agents).where(of(s.agents)),
    employeeVersions: await db.select().from(s.agentVersions).where(of(s.agentVersions)),
    knowledgeSources: await db.select().from(s.knowledgeSources).where(of(s.knowledgeSources)),
    contacts: await db.select().from(s.contacts).where(of(s.contacts)),
    leads: await db.select().from(s.leads).where(of(s.leads)),
    conversations: (await db.select().from(s.conversations).where(of(s.conversations))).map(({ visitorTokenHash: _hidden, ...row }) => row),
    messages: await db.select().from(s.messages).where(of(s.messages)).orderBy(asc(s.messages.seq)),
    appointments: await db.select().from(s.appointments).where(of(s.appointments)),
    workflows: await db.select().from(s.workflows).where(of(s.workflows)),
    workflowRuns: await db.select().from(s.workflowRuns).where(of(s.workflowRuns)),
    tasks: await db.select().from(s.tasks).where(of(s.tasks)),
    outboundMessages: await db.select().from(s.outboundMessages).where(of(s.outboundMessages)),
    invoices: await db.select().from(s.invoices).where(of(s.invoices)),
    usageEvents: await db.select().from(s.usageEvents).where(of(s.usageEvents)),
    auditLog: await db.select().from(s.auditLogs).where(of(s.auditLogs)),
  };
  await audit(orgId, { type: 'user', userId: session.userId }, 'organization.exported', { type: 'organization', id: orgId });
  return data;
}

/**
 * Deletes the organization and everything in it. Accounts that belonged only to this organization
 * are deleted too; people who also belong to another organization keep their account.
 */
export async function deleteOrganization(session: Session, input: { password: string; confirmName: string }) {
  if (session.role !== 'owner') throw forbidden('Only an owner can delete the organization.');
  const user = await loadUser(session.userId);
  if (!(await verifyPassword(input.password, user.passwordHash))) throw new ApiError(400, 'wrong_password', 'Your password is not correct.');
  if (input.confirmName.trim() !== session.orgName) throw badRequest('Type the organization name exactly as shown to confirm.');
  await getDb().transaction(async (tx) => {
    const memberIds = (await tx.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.orgId, session.orgId))).map((row) => row.userId);
    await tx.delete(organizations).where(eq(organizations.id, session.orgId));
    for (const userId of memberIds) {
      const [other] = await tx.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, userId)).limit(1);
      if (!other) await tx.delete(users).where(eq(users.id, userId));
    }
    await tx.insert(schema.platformAudit).values({ actorId: null, action: 'organization.deleted_by_owner', orgId: session.orgId, summary: session.orgName.slice(0, 200) });
  });
}

/** Deletes the signed-in person's account. Refused while an organization would be left without an owner. */
export async function deleteOwnAccount(session: Session, password: string) {
  const user = await loadUser(session.userId);
  if (!(await verifyPassword(password, user.passwordHash))) throw new ApiError(400, 'wrong_password', 'Your password is not correct.');
  const mine = await getDb().select({ orgId: memberships.orgId, role: memberships.role, name: organizations.name }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId)).where(eq(memberships.userId, user.id));
  for (const membership of mine) {
    if (membership.role !== 'owner') continue;
    const [{ owners, total }] = await getDb()
      .select({ owners: sql<number>`count(*) filter (where ${memberships.role} = 'owner')`, total: sql<number>`count(*)` })
      .from(memberships)
      .where(eq(memberships.orgId, membership.orgId));
    if (Number(owners) <= 1) {
      throw conflict(
        Number(total) > 1
          ? `You are the only owner of "${membership.name}". Make someone else an owner first, or delete the organization.`
          : `You are the only member of "${membership.name}". Delete the organization instead — that removes your account too.`,
        'last_owner',
      );
    }
  }
  await getDb().transaction(async (tx) => {
    for (const membership of mine) await audit(membership.orgId, { type: 'system' }, 'member.deleted_own_account', { type: 'user', id: user.id, summary: membership.role }, tx);
    await tx.delete(users).where(eq(users.id, user.id));
  });
}
