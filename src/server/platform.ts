import { and, desc, eq, gte, ilike, or, sql } from 'drizzle-orm';
import type { Session } from './auth/session';
import { audit } from './audit';
import { config } from './config';
import { getDb, schema } from './db/client';
import { ApiError, badRequest, conflict, notFound } from './errors';
import { PLAN_IDS, planOf, type PlanId } from './plans';

const { organizations, users, memberships, agents, invoices, platformAudit, usageEvents, conversations } = schema;

export const PLAN_STATUSES = ['active', 'past_due', 'cancelled'] as const;
export const INVOICE_CURRENCIES = ['PKR', 'USD'] as const;
export const INVOICE_STATUSES = ['due', 'paid', 'void'] as const;

/**
 * Platform administration is for the people who run the installation. It is a flag on the user,
 * granted only from the server's command line (`npm run admin -- grant <email>`), never through the
 * web. In production the administrator must also have two-step sign-in switched on.
 */
export function assertPlatformAdmin(session: Session | null): asserts session is Session {
  // Answer "not found" to everyone else, so the admin area does not advertise itself.
  if (!session?.platformAdmin) throw new ApiError(404, 'not_found', 'Endpoint not found');
  if (config.isProduction && !session.twoFactor) throw new ApiError(403, 'two_factor_required', 'Switch on two-step sign-in for your account before using platform administration.');
}

async function record(session: Session, action: string, orgId: string | null, summary: string) {
  await getDb().insert(platformAudit).values({ actorId: session.userId, action, orgId, summary: summary.slice(0, 300) });
}

const monthStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
};

export async function platformOverview() {
  const db = getDb();
  const since30 = new Date(Date.now() - 30 * 86_400_000);
  const [[orgs], [people], [replies], [talks], due, byPlan] = await Promise.all([
    db.select({ total: sql<number>`count(*)`, suspended: sql<number>`count(*) filter (where ${organizations.suspendedAt} is not null)`, pastDue: sql<number>`count(*) filter (where ${organizations.planStatus} = 'past_due')`, requested: sql<number>`count(*) filter (where ${organizations.requestedPlan} <> '')`, recent: sql<number>`count(*) filter (where ${organizations.createdAt} >= ${since30})` }).from(organizations),
    db.select({ total: sql<number>`count(*)` }).from(users),
    db.select({ total: sql<number>`count(*)` }).from(usageEvents).where(gte(usageEvents.createdAt, monthStart())),
    db.select({ total: sql<number>`count(*)` }).from(conversations).where(and(gte(conversations.createdAt, since30), sql`${conversations.channel} <> 'sandbox'`)),
    db.select({ currency: invoices.currency, count: sql<number>`count(*)`, amountMinor: sql<number>`coalesce(sum(${invoices.amountMinor}), 0)` }).from(invoices).where(eq(invoices.status, 'due')).groupBy(invoices.currency),
    db.select({ plan: organizations.plan, count: sql<number>`count(*)` }).from(organizations).groupBy(organizations.plan),
  ]);
  return {
    organizations: Number(orgs.total),
    suspended: Number(orgs.suspended),
    pastDue: Number(orgs.pastDue),
    planRequests: Number(orgs.requested),
    newOrganizations30d: Number(orgs.recent),
    users: Number(people.total),
    aiRepliesThisMonth: Number(replies.total),
    conversations30d: Number(talks.total),
    invoicesDue: due.map((row) => ({ currency: row.currency, count: Number(row.count), amountMinor: Number(row.amountMinor) })),
    byPlan: Object.fromEntries(byPlan.map((row) => [row.plan, Number(row.count)])),
    billingMode: config.billingMode,
  };
}

/** Organizations with counts only. Conversations, knowledge and customer records are never shown here. */
export async function listOrganizations(query = '') {
  const db = getDb();
  const q = query.trim().slice(0, 100);
  // Spelled out with the table name: inside a subquery a bare "id" would mean the subquery's own table.
  const orgRef = sql.raw('"organizations"."id"');
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      plan: organizations.plan,
      planStatus: organizations.planStatus,
      paidUntil: organizations.paidUntil,
      requestedPlan: organizations.requestedPlan,
      suspendedAt: organizations.suspendedAt,
      createdAt: organizations.createdAt,
      members: sql<number>`(select count(*) from memberships m where m.org_id = ${orgRef})`,
      employees: sql<number>`(select count(*) from agents a where a.org_id = ${orgRef} and a.status <> 'archived')`,
      repliesThisMonth: sql<number>`(select count(*) from usage_events u where u.org_id = ${orgRef} and u.created_at >= ${monthStart()})`,
      invoicesDue: sql<number>`(select count(*) from invoices i where i.org_id = ${orgRef} and i.status = 'due')`,
    })
    .from(organizations)
    .where(
      q
        ? or(
            ilike(organizations.name, `%${q.replace(/[%_\\]/g, '\\$&')}%`),
            sql`exists (select 1 from memberships m join users u on u.id = m.user_id where m.org_id = ${orgRef} and m.role = 'owner' and u.email ilike ${`%${q.replace(/[%_\\]/g, '\\$&')}%`})`,
          )
        : undefined,
    )
    .orderBy(desc(organizations.createdAt))
    .limit(200);
  return rows.map((row) => ({ ...row, members: Number(row.members), employees: Number(row.employees), repliesThisMonth: Number(row.repliesThisMonth), invoicesDue: Number(row.invoicesDue), suspended: Boolean(row.suspendedAt) }));
}

async function loadOrganization(orgId: string) {
  const [org] = await getDb().select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) throw notFound('Organization not found');
  return org;
}

export async function getOrganizationForAdmin(orgId: string) {
  const db = getDb();
  const org = await loadOrganization(orgId);
  const [people, bills, [counts]] = await Promise.all([
    db.select({ name: users.name, email: users.email, role: memberships.role, twoFactor: sql<boolean>`${users.totpEnabledAt} is not null`, joinedAt: memberships.createdAt }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.orgId, orgId)).orderBy(memberships.createdAt),
    listInvoices(orgId),
    db
      .select({
        employees: sql<number>`(select count(*) from agents a where a.org_id = ${orgId} and a.status <> 'archived')`,
        conversations30d: sql<number>`(select count(*) from conversations c where c.org_id = ${orgId} and c.channel <> 'sandbox' and c.created_at >= now() - interval '30 days')`,
        repliesThisMonth: sql<number>`(select count(*) from usage_events u where u.org_id = ${orgId} and u.created_at >= ${monthStart()})`,
        sources: sql<number>`(select count(*) from knowledge_sources k where k.org_id = ${orgId})`,
      })
      .from(sql`(select 1) as one`),
  ]);
  return {
    id: org.id,
    name: org.name,
    plan: org.plan,
    planStatus: org.planStatus,
    paidUntil: org.paidUntil,
    requestedPlan: org.requestedPlan,
    timezone: org.timezone,
    suspended: Boolean(org.suspendedAt),
    suspendedAt: org.suspendedAt,
    suspendedReason: org.suspendedReason,
    createdAt: org.createdAt,
    limits: planOf(org.plan),
    counts: { employees: Number(counts.employees), conversations30d: Number(counts.conversations30d), repliesThisMonth: Number(counts.repliesThisMonth), knowledgeSources: Number(counts.sources) },
    members: people,
    invoices: bills,
  };
}

export async function updateOrganizationBilling(session: Session, orgId: string, input: { plan?: PlanId; planStatus?: (typeof PLAN_STATUSES)[number]; paidUntil?: string | null }) {
  const org = await loadOrganization(orgId);
  const changes: Partial<typeof organizations.$inferInsert> = {};
  const notes: string[] = [];
  if (input.plan && input.plan !== org.plan) {
    const [{ count }] = await getDb().select({ count: sql<number>`count(*)` }).from(agents).where(and(eq(agents.orgId, orgId), sql`${agents.status} <> 'archived'`));
    if (Number(count) > planOf(input.plan).employees) throw conflict(`This organization has ${count} AI employees; ${planOf(input.plan).name} allows ${planOf(input.plan).employees}. They have to archive some first.`, 'plan_limit');
    changes.plan = input.plan;
    notes.push(`plan ${org.plan} → ${input.plan}`);
  }
  if (input.plan) changes.requestedPlan = '';
  if (input.planStatus && input.planStatus !== org.planStatus) {
    changes.planStatus = input.planStatus;
    notes.push(`status ${org.planStatus} → ${input.planStatus}`);
  }
  if (input.paidUntil !== undefined) {
    const date = input.paidUntil ? new Date(input.paidUntil) : null;
    if (date && Number.isNaN(date.getTime())) throw badRequest('paidUntil is not a valid date');
    changes.paidUntil = date;
    notes.push(`paid until ${date ? date.toISOString().slice(0, 10) : 'cleared'}`);
  }
  if (Object.keys(changes).length) {
    await getDb().update(organizations).set(changes).where(eq(organizations.id, orgId));
    if (notes.length) {
      await record(session, 'organization.billing_updated', orgId, notes.join(', '));
      // The organization sees in its own audit log what the platform operator changed.
      await audit(orgId, { type: 'system' }, 'platform.billing_updated', { type: 'organization', id: orgId, summary: notes.join(', ') });
    }
  }
  return getOrganizationForAdmin(orgId);
}

export async function suspendOrganization(session: Session, orgId: string, reason: string) {
  const org = await loadOrganization(orgId);
  if (org.id === session.orgId) throw conflict('You cannot suspend the organization you are signed in to.', 'own_organization');
  if (org.suspendedAt) throw conflict('This organization is already suspended.');
  await getDb().update(organizations).set({ suspendedAt: new Date(), suspendedReason: reason.trim().slice(0, 500) }).where(eq(organizations.id, orgId));
  await record(session, 'organization.suspended', orgId, reason);
  await audit(orgId, { type: 'system' }, 'platform.suspended', { type: 'organization', id: orgId, summary: reason });
  return getOrganizationForAdmin(orgId);
}

export async function reactivateOrganization(session: Session, orgId: string) {
  const org = await loadOrganization(orgId);
  if (!org.suspendedAt) throw conflict('This organization is not suspended.');
  await getDb().update(organizations).set({ suspendedAt: null, suspendedReason: '' }).where(eq(organizations.id, orgId));
  await record(session, 'organization.reactivated', orgId, '');
  await audit(orgId, { type: 'system' }, 'platform.reactivated', { type: 'organization', id: orgId });
  return getOrganizationForAdmin(orgId);
}

// ── Invoices ────────────────────────────────────────────────────────────────

export function listInvoices(orgId: string) {
  return getDb()
    .select({ id: invoices.id, number: invoices.number, plan: invoices.plan, periodStart: invoices.periodStart, periodEnd: invoices.periodEnd, amountMinor: invoices.amountMinor, currency: invoices.currency, status: invoices.status, paidAt: invoices.paidAt, paymentMethod: invoices.paymentMethod, note: invoices.note, createdAt: invoices.createdAt })
    .from(invoices)
    .where(eq(invoices.orgId, orgId))
    .orderBy(desc(invoices.createdAt));
}

export async function getInvoice(orgId: string, invoiceId: string) {
  const [row] = await getDb()
    .select({ invoice: invoices, organization: organizations.name })
    .from(invoices)
    .innerJoin(organizations, eq(organizations.id, invoices.orgId))
    .where(and(eq(invoices.orgId, orgId), eq(invoices.id, invoiceId)))
    .limit(1);
  if (!row) throw notFound('Invoice not found');
  return { ...row.invoice, organization: row.organization, issuer: config.billingIssuer, instructions: config.billingInstructions };
}

export async function createInvoice(session: Session, orgId: string, input: { plan: PlanId; periodStart: string; periodEnd: string; amount: number; currency: (typeof INVOICE_CURRENCIES)[number]; note?: string }) {
  await loadOrganization(orgId);
  const periodStart = new Date(`${input.periodStart}T00:00:00Z`);
  const periodEnd = new Date(`${input.periodEnd}T23:59:59Z`);
  if (Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime())) throw badRequest('The period dates are not valid.');
  if (periodEnd <= periodStart) throw badRequest('The period must end after it starts.');
  if (periodEnd.getTime() - periodStart.getTime() > 400 * 86_400_000) throw badRequest('One invoice can cover at most about a year.');
  const amountMinor = Math.round(input.amount * 100);
  const year = new Date().getUTCFullYear();
  // Invoice numbers run in one sequence per year for the whole installation; retry if two are made at once.
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ last }] = await getDb().select({ last: sql<string | null>`max(${invoices.number})` }).from(invoices).where(sql`${invoices.number} like ${`INV-${year}-%`}`);
    const next = (last ? Number(last.split('-')[2]) : 0) + 1;
    const number = `INV-${year}-${String(next).padStart(5, '0')}`;
    try {
      const [row] = await getDb().insert(invoices).values({ orgId, number, plan: input.plan, periodStart, periodEnd, amountMinor, currency: input.currency, note: (input.note ?? '').trim().slice(0, 500), createdBy: session.userId }).returning({ id: invoices.id });
      await record(session, 'invoice.created', orgId, `${number}: ${input.currency} ${input.amount.toFixed(2)} for ${input.plan}`);
      await audit(orgId, { type: 'system' }, 'platform.invoice_created', { type: 'invoice', id: row.id, summary: number });
      return getInvoice(orgId, row.id);
    } catch (error) {
      if ((error as { code?: string }).code !== '23505' && (error as { cause?: { code?: string } }).cause?.code !== '23505') throw error;
    }
  }
  throw conflict('Could not reserve an invoice number. Try again.');
}

async function loadInvoice(invoiceId: string) {
  const [row] = await getDb().select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  if (!row) throw notFound('Invoice not found');
  return row;
}

/** Records a payment the operator received outside the product (bank transfer, wallet, cash). */
export async function markInvoicePaid(session: Session, invoiceId: string, input: { paymentMethod: string; note?: string }) {
  const invoice = await loadInvoice(invoiceId);
  if (invoice.status !== 'due') throw conflict(`This invoice is already ${invoice.status}.`);
  const org = await loadOrganization(invoice.orgId);
  await getDb().transaction(async (tx) => {
    await tx.update(invoices).set({ status: 'paid', paidAt: new Date(), paymentMethod: input.paymentMethod.trim().slice(0, 100), note: input.note?.trim() ? input.note.trim().slice(0, 500) : invoice.note }).where(and(eq(invoices.id, invoiceId), eq(invoices.status, 'due')));
    const paidUntil = org.paidUntil && org.paidUntil > invoice.periodEnd ? org.paidUntil : invoice.periodEnd;
    // Paying for a plan puts the organization on it, unless it now has more employees than the plan allows.
    const [{ count }] = await tx.select({ count: sql<number>`count(*)` }).from(agents).where(and(eq(agents.orgId, org.id), sql`${agents.status} <> 'archived'`));
    const fits = (PLAN_IDS as string[]).includes(invoice.plan) && Number(count) <= planOf(invoice.plan).employees;
    await tx.update(organizations).set({ paidUntil, planStatus: 'active', ...(fits ? { plan: invoice.plan, requestedPlan: '' } : {}) }).where(eq(organizations.id, org.id));
  });
  await record(session, 'invoice.paid', invoice.orgId, `${invoice.number} by ${input.paymentMethod}`);
  await audit(invoice.orgId, { type: 'system' }, 'platform.invoice_paid', { type: 'invoice', id: invoice.id, summary: invoice.number });
  return getInvoice(invoice.orgId, invoiceId);
}

export async function voidInvoice(session: Session, invoiceId: string) {
  const invoice = await loadInvoice(invoiceId);
  if (invoice.status !== 'due') throw conflict(`Only an unpaid invoice can be cancelled; this one is ${invoice.status}.`);
  await getDb().update(invoices).set({ status: 'void' }).where(eq(invoices.id, invoiceId));
  await record(session, 'invoice.voided', invoice.orgId, invoice.number);
  await audit(invoice.orgId, { type: 'system' }, 'platform.invoice_voided', { type: 'invoice', id: invoice.id, summary: invoice.number });
  return getInvoice(invoice.orgId, invoiceId);
}

export function listPlatformAudit(limit = 200) {
  return getDb()
    .select({ id: platformAudit.id, action: platformAudit.action, summary: platformAudit.summary, createdAt: platformAudit.createdAt, actorName: users.name, orgId: platformAudit.orgId, organization: organizations.name })
    .from(platformAudit)
    .leftJoin(users, eq(users.id, platformAudit.actorId))
    .leftJoin(organizations, eq(organizations.id, platformAudit.orgId))
    .orderBy(desc(platformAudit.createdAt))
    .limit(limit);
}

// ── What an organization can do itself ──────────────────────────────────────

/** In invoice mode an organization cannot switch plan itself; it records which plan it wants. */
export async function requestPlan(session: Session, plan: PlanId) {
  if (plan === session.plan) {
    await getDb().update(organizations).set({ requestedPlan: '' }).where(eq(organizations.id, session.orgId));
    return;
  }
  await getDb().update(organizations).set({ requestedPlan: plan }).where(eq(organizations.id, session.orgId));
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'billing.plan_requested', { type: 'organization', id: session.orgId, summary: plan });
}

export async function billingState(orgId: string) {
  const [org] = await getDb().select({ planStatus: organizations.planStatus, paidUntil: organizations.paidUntil, requestedPlan: organizations.requestedPlan }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  return { ...org, mode: config.billingMode, instructions: config.billingInstructions };
}

/** Grants or removes the platform administrator flag. Only called from the command line script. */
export async function setPlatformAdmin(email: string, value: boolean) {
  const [user] = await getDb().update(users).set({ platformAdmin: value }).where(eq(users.email, email.trim().toLowerCase())).returning({ id: users.id, email: users.email, twoFactor: sql<boolean>`${users.totpEnabledAt} is not null` });
  if (!user) return null;
  await getDb().insert(platformAudit).values({ actorId: null, action: value ? 'admin.granted' : 'admin.revoked', orgId: null, summary: `${user.email} (from the command line)` });
  return user;
}

export function listPlatformAdmins() {
  return getDb().select({ email: users.email, name: users.name, twoFactor: sql<boolean>`${users.totpEnabledAt} is not null` }).from(users).where(eq(users.platformAdmin, true));
}
