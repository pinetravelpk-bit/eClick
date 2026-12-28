import { ApiError } from '../../errors';
import { health, metricsAllowed, metricsText } from '../../ops';
import { z } from 'zod';
import { ROLES, type Role } from '../../auth/rbac';
import { changePassword, confirmPasswordReset, createMemberResetLink, describeReset, requestPasswordReset } from '../../auth/reset';
import { destroySession, sessionCookie } from '../../auth/session';
import {
  completeLoginChallenge,
  confirmEmail,
  deleteOrganization,
  deleteOwnAccount,
  disableTwoFactor,
  enableTwoFactor,
  exportOrganization,
  regenerateRecoveryCodes,
  securityStatus,
  sendVerificationEmail,
  setLocale,
  signOutOtherSessions,
  startTwoFactorSetup,
} from '../../auth/account';
import { localeCookie, LOCALES } from '../../../lib/i18n';
import { config } from '../../config';
import { listAudit } from '../../audit';
import { enabledChannels } from '../../channels';
import { integrationCatalogue } from '../../integrations';
import { countLiveWidgets } from '../../widget';
import { mailTransport } from '../../mail';
import {
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  describeInvitation,
  listInvitations,
  listMembers,
  listMyOrganizations,
  login,
  register,
  removeMember,
  revokeInvitation,
  setPlan,
  switchOrganization,
  updateOrganization,
} from '../../orgs';
import { overview } from '../../overview';
import { PLAN_IDS, PLANS, planOf, type PlanId } from '../../plans';
import { billingState, getInvoice, listInvoices, requestPlan } from '../../platform';
import { rateLimit } from '../../ratelimit';
import { isValidTimeZone } from '../../time';
import { usageSummary } from '../../usage';
import { can } from '../../auth/rbac';
import { created, publicRoute, route } from '../router';


const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(150);
const password = z.string().min(10, 'Use a password of at least 10 characters').max(128);
const role = z.enum(ROLES);

publicRoute('GET', '/health', {}, () => health());

// For a monitoring system, not for people: needs the METRICS_TOKEN the operator set; without one it does not exist.
publicRoute('GET', '/metrics', {}, async ({ req, ip }) => {
  rateLimit(`metrics:${ip}`, 60);
  if (!metricsAllowed(req.headers.get('authorization'))) throw new ApiError(404, 'not_found', 'Endpoint not found');
  return new Response(await metricsText(), { headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' } });
});

publicRoute(
  'POST',
  '/auth/register',
  { body: z.object({ name: z.string().trim().min(1, 'Your name is required').max(120), organization: z.string().trim().min(1, 'Organization name is required').max(120), email, password }) },
  async ({ body, ip, setCookie }) => {
    rateLimit(`auth:${ip}`, 10);
    setCookie(sessionCookie(await register(body)));
    return created({ ok: true });
  },
);

publicRoute('POST', '/auth/login', { body: z.object({ email, password: z.string().min(1).max(128) }) }, async ({ body, ip, setCookie }) => {
  rateLimit(`auth:${ip}`, 10);
  const result = await login(body);
  // Two-step sign-in: no session yet, only a short-lived token that must come back with a code.
  if ('challenge' in result) return { ok: true, twoFactor: true, challenge: result.challenge };
  setCookie(sessionCookie(result.token));
  return { ok: true, twoFactor: false };
});

publicRoute('POST', '/auth/login/two-factor', { body: z.object({ challenge: z.string().max(100), code: z.string().trim().min(6).max(20) }) }, async ({ body, ip, setCookie }) => {
  rateLimit(`auth:${ip}`, 10);
  setCookie(sessionCookie(await completeLoginChallenge(body.challenge, body.code)));
  return { ok: true };
});

publicRoute('POST', '/auth/verify-email/:token', {}, async ({ params, ip }) => {
  rateLimit(`verify:${ip}`, 20);
  return confirmEmail(params.token);
});

route('GET', '/me/security', { permission: null }, ({ session }) => securityStatus(session));

route('POST', '/me/verify-email', { permission: null }, async ({ session }) => {
  rateLimit(`verify-to:${session.userId}`, 3, 60 * 60_000);
  return sendVerificationEmail(session.userId);
});

route('POST', '/me/two-factor/setup', { permission: null }, async ({ session, ip }) => {
  rateLimit(`2fa:${ip}`, 10);
  return startTwoFactorSetup(session);
});

route('POST', '/me/two-factor/enable', { permission: null, body: z.object({ code: z.string().trim().min(6).max(10) }) }, async ({ session, body, ip }) => {
  rateLimit(`2fa:${ip}`, 10);
  return enableTwoFactor(session, body.code);
});

route('POST', '/me/two-factor/disable', { permission: null, body: z.object({ password: z.string().min(1).max(128) }) }, async ({ session, body, ip }) => {
  rateLimit(`2fa:${ip}`, 10);
  await disableTwoFactor(session, body.password);
  return { ok: true };
});

route('POST', '/me/two-factor/recovery-codes', { permission: null, body: z.object({ password: z.string().min(1).max(128) }) }, async ({ session, body, ip }) => {
  rateLimit(`2fa:${ip}`, 10);
  return regenerateRecoveryCodes(session, body.password);
});

route('POST', '/me/sessions/sign-out-others', { permission: null }, ({ session }) => signOutOtherSessions(session));

route('PATCH', '/me/locale', { permission: null, body: z.object({ locale: z.enum(LOCALES) }) }, async ({ session, body, setCookie }) => {
  await setLocale(session, body.locale);
  setCookie(localeCookie(body.locale));
  return { ok: true };
});

publicRoute('POST', '/locale', { body: z.object({ locale: z.enum(LOCALES) }) }, async ({ body, session, setCookie }) => {
  if (session) await setLocale(session, body.locale);
  setCookie(localeCookie(body.locale));
  return { ok: true };
});

route('DELETE', '/me', { permission: null, body: z.object({ password: z.string().min(1).max(128) }) }, async ({ session, body, ip, setCookie }) => {
  rateLimit(`auth:${ip}`, 10);
  await deleteOwnAccount(session, body.password);
  setCookie(sessionCookie(null));
  return { ok: true };
});

route('GET', '/organizations/current/export', { permission: 'org:own' }, async ({ session }) => {
  rateLimit(`export:${session.orgId}`, 3, 10 * 60_000);
  const data = await exportOrganization(session);
  const name = session.orgName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'organization';
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}-export-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  });
});

route(
  'DELETE',
  '/organizations/current',
  { permission: 'org:own', body: z.object({ password: z.string().min(1).max(128), confirmName: z.string().max(200) }) },
  async ({ session, body, ip, setCookie }) => {
    rateLimit(`auth:${ip}`, 10);
    await deleteOrganization(session, body);
    setCookie(sessionCookie(null));
    return { ok: true };
  },
);

publicRoute('POST', '/auth/password-reset/request', { body: z.object({ email }) }, async ({ body, ip }) => {
  rateLimit(`reset:${ip}`, 5);
  // Per address as well, so one person cannot be flooded with reset emails from many places.
  rateLimit(`reset-to:${body.email}`, 3, 60 * 60_000);
  return requestPasswordReset(body.email);
});

publicRoute('GET', '/auth/password-reset/lookup/:token', {}, async ({ params, ip }) => {
  rateLimit(`reset:${ip}`, 20);
  return describeReset(params.token);
});

publicRoute('POST', '/auth/password-reset/confirm/:token', { body: z.object({ password }) }, async ({ params, body, ip }) => {
  rateLimit(`auth:${ip}`, 10);
  await confirmPasswordReset(params.token, body.password);
  return { ok: true };
});

route('POST', '/me/password', { permission: null, body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }) }, async ({ session, body, ip }) => {
  rateLimit(`auth:${ip}`, 10);
  await changePassword(session, body);
  return { ok: true };
});

publicRoute('POST', '/auth/logout', {}, async ({ token, setCookie }) => {
  await destroySession(token);
  setCookie(sessionCookie(null));
  return { ok: true };
});

publicRoute('GET', '/invitations/lookup/:token', {}, async ({ params, ip }) => {
  rateLimit(`invite:${ip}`, 20);
  return describeInvitation(params.token);
});

publicRoute(
  'POST',
  '/invitations/accept/:token',
  { body: z.object({ name: z.string().trim().max(120).optional(), password: z.string().min(1).max(128) }) },
  async ({ params, body, ip, setCookie }) => {
    rateLimit(`auth:${ip}`, 10);
    setCookie(sessionCookie(await acceptInvitation(params.token, body)));
    return { ok: true };
  },
);

route('GET', '/me', { permission: null }, async ({ session }) => ({
  user: { id: session.userId, name: session.userName, email: session.email, emailVerified: session.emailVerified, twoFactor: session.twoFactor, locale: session.locale, platformAdmin: session.platformAdmin },
  organization: { id: session.orgId, name: session.orgName, plan: session.plan, timezone: session.timezone },
  role: session.role,
  organizations: await listMyOrganizations(session.userId),
  aiProvider: config.aiProvider,
  email: mailTransport(),
}));

route('POST', '/organizations/switch', { permission: null, body: z.object({ orgId: z.string().uuid() }) }, async ({ session, body }) => {
  await switchOrganization(session, body.orgId);
  return { ok: true };
});

route('GET', '/organizations/current', { permission: 'org:read' }, ({ session }) => ({
  id: session.orgId,
  name: session.orgName,
  plan: session.plan,
  timezone: session.timezone,
}));

route(
  'PATCH',
  '/organizations/current',
  {
    permission: 'org:manage',
    body: z.object({
      name: z.string().trim().min(1).max(120).optional(),
      timezone: z.string().trim().max(60).refine(isValidTimeZone, 'Unknown timezone').optional(),
    }),
  },
  async ({ session, body }) => {
    await updateOrganization(session, body);
    return { ok: true };
  },
);

route('GET', '/members', { permission: 'members:read' }, ({ session }) => listMembers(session.orgId));

route('PATCH', '/members/:userId', { permission: 'members:manage', body: z.object({ role }) }, async ({ session, params, body }) => {
  await changeMemberRole(session, params.userId, body.role as Role);
  return { ok: true };
});

route('DELETE', '/members/:userId', { permission: 'members:manage' }, async ({ session, params }) => {
  await removeMember(session, params.userId);
  return { ok: true };
});

route('POST', '/members/:userId/reset-link', { permission: 'members:manage' }, async ({ session, params, ip }) => {
  rateLimit(`reset-link:${ip}`, 10);
  return created(await createMemberResetLink(session, params.userId));
});

route('GET', '/invitations', { permission: 'members:manage' }, ({ session }) => listInvitations(session.orgId));

route('POST', '/invitations', { permission: 'members:manage', body: z.object({ email, role }) }, async ({ session, body }) =>
  created(await createInvitation(session, { email: body.email, role: body.role as Role })),
);

route('DELETE', '/invitations/:invitationId', { permission: 'members:manage' }, async ({ session, params }) => {
  await revokeInvitation(session, params.invitationId);
  return { ok: true };
});

route('GET', '/analytics/overview', { permission: 'org:read' }, ({ session }) =>
  overview(session.orgId, { includeActivity: can(session.role, 'audit:read') }),
);

route('GET', '/billing/usage', { permission: 'usage:read' }, async ({ session }) => ({
  plan: session.plan,
  plans: PLANS,
  paymentMode: config.billingMode === 'invoice' ? 'manual-invoices-no-online-payment' : 'local-simulation-no-charge',
  ...(await usageSummary(session.orgId, session.plan)),
}));

route('PATCH', '/billing/plan', { permission: 'billing:manage', body: z.object({ plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]) }) }, async ({ session, body }) => {
  if (config.billingMode === 'invoice') {
    // The platform operator sets the plan after payment; the organization can only say which one it wants.
    await requestPlan(session, body.plan);
    return { ok: true, plan: session.plan, requested: body.plan === session.plan ? '' : body.plan, charged: false };
  }
  await setPlan(session, body.plan, planOf(body.plan).employees);
  return { ok: true, plan: body.plan, requested: '', charged: false };
});

route('GET', '/billing/invoices', { permission: 'usage:read' }, async ({ session }) => ({ ...(await billingState(session.orgId)), invoices: await listInvoices(session.orgId) }));

route('GET', '/billing/invoices/:invoiceId', { permission: 'usage:read' }, ({ session, params }) => getInvoice(session.orgId, params.invoiceId));

route('GET', '/audit', { permission: 'audit:read' }, ({ session }) => listAudit(session.orgId, 200));

route('GET', '/integrations', { permission: 'org:read' }, async ({ session }) => integrationCatalogue(await countLiveWidgets(session.orgId), await enabledChannels(session.orgId)));
