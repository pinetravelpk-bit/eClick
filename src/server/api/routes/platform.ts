import { z } from 'zod';
import { PLAN_IDS, type PlanId } from '../../plans';
import {
  createInvoice,
  getOrganizationForAdmin,
  INVOICE_CURRENCIES,
  listOrganizations,
  listPlatformAudit,
  markInvoicePaid,
  PLAN_STATUSES,
  platformOverview,
  reactivateOrganization,
  suspendOrganization,
  updateOrganizationBilling,
  voidInvoice,
} from '../../platform';
import { created, platformRoute } from '../router';

/**
 * Platform administration: for the people who run the installation, across all organizations.
 * These routes carry no organization permission; the router checks the platform administrator flag
 * before anything else. They show counts and billing, never conversations, knowledge or customer records.
 */
const plan = z.enum(PLAN_IDS as [PlanId, ...PlanId[]]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-31');

platformRoute('GET', '/admin/overview', {}, () => platformOverview());

platformRoute('GET', '/admin/organizations', {}, ({ session, url }) => {
  return listOrganizations(url.searchParams.get('q') ?? '');
});

platformRoute('GET', '/admin/organizations/:orgId', {}, ({ session, params }) => {
  return getOrganizationForAdmin(params.orgId);
});

platformRoute(
  'PATCH',
  '/admin/organizations/:orgId',
  { body: z.object({ plan: plan.optional(), planStatus: z.enum(PLAN_STATUSES).optional(), paidUntil: day.nullable().optional() }).strict() },
  ({ session, params, body }) => {
    return updateOrganizationBilling(session, params.orgId, body);
  },
);

platformRoute('POST', '/admin/organizations/:orgId/suspend', { body: z.object({ reason: z.string().trim().min(3, 'Give a reason; the organization sees it.').max(500) }) }, ({ session, params, body }) => {
  return suspendOrganization(session, params.orgId, body.reason);
});

platformRoute('POST', '/admin/organizations/:orgId/reactivate', {}, ({ session, params }) => {
  return reactivateOrganization(session, params.orgId);
});

platformRoute(
  'POST',
  '/admin/organizations/:orgId/invoices',
  { body: z.object({ plan, periodStart: day, periodEnd: day, amount: z.number().positive().max(100_000_000), currency: z.enum(INVOICE_CURRENCIES), note: z.string().max(500).optional() }) },
  async ({ session, params, body }) => {
    return created(await createInvoice(session, params.orgId, body));
  },
);

platformRoute('POST', '/admin/invoices/:invoiceId/paid', { body: z.object({ paymentMethod: z.string().trim().min(2, 'Say how it was paid, for example "Bank transfer".').max(100), note: z.string().max(500).optional() }) }, ({ session, params, body }) => {
  return markInvoicePaid(session, params.invoiceId, body);
});

platformRoute('POST', '/admin/invoices/:invoiceId/void', {}, ({ session, params }) => {
  return voidInvoice(session, params.invoiceId);
});

platformRoute('GET', '/admin/audit', {}, ({ session }) => {
  return listPlatformAudit();
});
