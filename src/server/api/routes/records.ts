import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { APPOINTMENT_STATUSES, createAppointment, listAppointments, updateAppointmentStatus } from '../../appointments';
import { createLead, LEAD_STAGES, listLeads, updateLeadStage } from '../../crm';
import { createSource, deleteSource, getSource, listSources, MAX_SOURCE_CHARS, reindexSource, retrieve, updateSource } from '../../knowledge';
import { decideTask, listTasks } from '../../tasks';
import { createWorkflow, deleteWorkflow, listRuns, listWorkflows, runWorkflowManually, setWorkflowEnabled, WORKFLOW_ACTIONS, WORKFLOW_TRIGGERS } from '../../workflows';
import { ANALYTICS_RANGES, analyticsCsv, getAnalytics, type AnalyticsRange } from '../../analytics';
import { ApiError, badRequest } from '../../errors';
import { calendarFeed, createCalendarLink, freeSlots, removeCalendarLink, SLOT_LENGTHS, updateAvailabilitySettings } from '../../availability';
import { can } from '../../auth/rbac';
import { CHANNEL_PROVIDERS, type ChannelProvider, handleWhatsappHook, listChannels, listOutbound, messageContact, removeChannel, saveChannel, sendTestMessage, verifyWhatsappHook } from '../../channels';
import { config } from '../../config';
import { importFile, importWebsite, refreshWebSource } from '../../knowledge/import';
import { rateLimit } from '../../ratelimit';
import { zonedTimeToUtc } from '../../time';
import { created, publicRoute, route } from '../router';

// ── Knowledge ───────────────────────────────────────────────────────────────

const visibility = z.enum(['internal', 'public']);
const content = z.string().trim().min(1, 'Add some content').max(MAX_SOURCE_CHARS, `Content is limited to ${MAX_SOURCE_CHARS.toLocaleString('en')} characters`);

route('GET', '/knowledge/sources', { permission: 'knowledge:read' }, ({ session }) => listSources(session.orgId));

route(
  'POST',
  '/knowledge/sources',
  { permission: 'knowledge:write', body: z.object({ title: z.string().trim().min(1, 'Give the source a title').max(150), content, kind: z.enum(['text', 'file']).default('text'), visibility: visibility.default('internal') }) },
  async ({ session, body }) => created(await createSource(session.orgId, session.userId, body)),
);

// Files arrive as multipart form data, so this route reads the request itself instead of a JSON body.
route('POST', '/knowledge/import/file', { permission: 'knowledge:write' }, async ({ req, session }) => {
  rateLimit(`import:${session.orgId}`, 20, 10 * 60_000);
  const limit = config.maxUploadMb * 1024 * 1024;
  if (Number(req.headers.get('content-length') ?? 0) > limit + 64 * 1024) throw new ApiError(413, 'too_large', `That file is larger than ${config.maxUploadMb} MB.`);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest('The upload could not be read. Try again.');
  }
  const file = form.get('file');
  if (!(file instanceof File)) throw badRequest('Choose a file to import.');
  if (file.size > limit) throw new ApiError(413, 'too_large', `That file is larger than ${config.maxUploadMb} MB.`);
  const chosen = visibility.safeParse(form.get('visibility') ?? 'internal');
  if (!chosen.success) throw badRequest('Choose who the knowledge may be used for.');
  const title = String(form.get('title') ?? '').trim().slice(0, 140);
  return created(await importFile(session.orgId, session.userId, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), title, visibility: chosen.data }));
});

route(
  'POST',
  '/knowledge/import/website',
  { permission: 'knowledge:write', body: z.object({ url: z.string().trim().min(4).max(2000), visibility: visibility.default('internal'), followLinks: z.boolean().default(false) }) },
  async ({ session, body }) => {
    rateLimit(`import-web:${session.orgId}`, 10, 10 * 60_000);
    return created(await importWebsite(session.orgId, session.userId, { ...body, url: /^https?:\/\//i.test(body.url) ? body.url : `https://${body.url}` }));
  },
);

route('POST', '/knowledge/sources/:sourceId/refresh', { permission: 'knowledge:write' }, async ({ session, params }) => {
  rateLimit(`import-web:${session.orgId}`, 10, 10 * 60_000);
  return refreshWebSource(session.orgId, session.userId, params.sourceId);
});

route('GET', '/knowledge/sources/:sourceId', { permission: 'knowledge:read' }, ({ session, params }) => getSource(session.orgId, params.sourceId));

route(
  'PATCH',
  '/knowledge/sources/:sourceId',
  { permission: 'knowledge:write', body: z.object({ title: z.string().trim().min(1).max(150).optional(), content: content.optional(), visibility: visibility.optional() }) },
  ({ session, params, body }) => updateSource(session.orgId, session.userId, params.sourceId, body),
);

route('POST', '/knowledge/sources/:sourceId/reindex', { permission: 'knowledge:write' }, ({ session, params }) =>
  reindexSource(session.orgId, session.userId, params.sourceId),
);

route('DELETE', '/knowledge/sources/:sourceId', { permission: 'knowledge:write' }, async ({ session, params }) => {
  await deleteSource(session.orgId, session.userId, params.sourceId);
  return { ok: true };
});

route('POST', '/knowledge/search', { permission: 'knowledge:read', body: z.object({ query: z.string().trim().min(1).max(500) }) }, async ({ session, body }) =>
  (await retrieve(session.orgId, body.query, { limit: 6 })).map((hit) => ({ sourceId: hit.sourceId, title: hit.title, ordinal: hit.ordinal, score: hit.score, excerpt: hit.content.slice(0, 400) })),
);

// ── Leads ───────────────────────────────────────────────────────────────────

route('GET', '/leads', { permission: 'crm:read' }, ({ session }) => listLeads(session.orgId));

route(
  'POST',
  '/leads',
  {
    permission: 'crm:write',
    body: z.object({
      name: z.string().trim().min(1, 'Name is required').max(120),
      email: z.union([z.literal(''), z.string().trim().email('Enter a valid email address').max(150)]).optional(),
      phone: z.string().trim().max(40).optional(),
      requirement: z.string().trim().max(2000).optional(),
      consent: z.boolean().optional(),
    }),
  },
  async ({ session, body, req }) => {
    const result = await createLead(session.orgId, { type: 'user', userId: session.userId }, {
      ...body,
      email: body.email || undefined,
      source: 'manual',
      idempotencyKey: req.headers.get('idempotency-key')?.slice(0, 100) || null,
    });
    return created({ lead: result.lead, contactWasExisting: result.contactWasExisting, replayed: result.replayed });
  },
);

route('PATCH', '/leads/:leadId', { permission: 'crm:write', body: z.object({ stage: z.enum(LEAD_STAGES) }) }, async ({ session, params, body }) => {
  await updateLeadStage(session.orgId, session.userId, params.leadId, body.stage);
  return { ok: true };
});

// ── Appointments ────────────────────────────────────────────────────────────

route('GET', '/appointments', { permission: 'appointments:read' }, ({ session }) => listAppointments(session.orgId));

route(
  'POST',
  '/appointments',
  {
    permission: 'appointments:write',
    body: z.object({
      title: z.string().trim().min(1, 'Title is required').max(150),
      person: z.string().trim().min(1, 'Who is it for?').max(120),
      // Either an absolute instant, or a wall-clock time ("2026-05-01T10:30") read in the organization's timezone.
      startsAt: z.string().datetime({ offset: true, message: 'Choose a valid date and time' }).optional(),
      localStart: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose a valid date and time').optional(),
      durationMinutes: z.number().int().min(15).max(480).default(30),
      notes: z.string().trim().max(1000).optional(),
    }),
  },
  async ({ session, body, req }) => {
    const { startsAt, localStart, ...rest } = body;
    let start: Date;
    if (startsAt) start = new Date(startsAt);
    else if (localStart) {
      const [year, month, day, hour, minute] = localStart.split(/[-T:]/).map(Number);
      start = zonedTimeToUtc(year, month, day, hour, minute, session.timezone);
    } else throw badRequest('Choose a date and time');
    if (Number.isNaN(start.getTime())) throw badRequest('Choose a valid date and time');
    return created(
      await createAppointment(session.orgId, { type: 'user', userId: session.userId }, {
        ...rest,
        startsAt: start,
        timezone: session.timezone,
        source: 'manual',
        idempotencyKey: req.headers.get('idempotency-key')?.slice(0, 100) || null,
      }),
    );
  },
);

// Opening hours, slot length and free times.
route('GET', '/availability', { permission: 'appointments:read' }, async ({ session, url }) => {
  const days = Number(url.searchParams.get('days') ?? 7);
  return freeSlots(session.orgId, { from: url.searchParams.get('from') ?? undefined, days: Number.isFinite(days) ? days : 7 });
});

route(
  'PATCH',
  '/availability',
  {
    permission: 'org:manage',
    body: z.object({
      openingHours: z.record(z.string(), z.array(z.tuple([z.number().int(), z.number().int()]))).nullable().optional(),
      slotMinutes: z.number().int().refine((value) => (SLOT_LENGTHS as readonly number[]).includes(value), 'Choose one of the listed lengths').optional(),
    }),
  },
  ({ session, body }) => updateAvailabilitySettings(session, body),
);

route('POST', '/calendar/link', { permission: 'org:manage' }, async ({ session }) => created(await createCalendarLink(session)));
route('DELETE', '/calendar/link', { permission: 'org:manage' }, ({ session }) => removeCalendarLink(session));

// The calendar feed itself: opened by calendar apps, which cannot sign in. The long random link is the key.
publicRoute('GET', '/calendar/:token', {}, async ({ params, ip }) => {
  rateLimit(`calendar:${ip}`, 60);
  return new Response(await calendarFeed(params.token), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="appointments.ics"', 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' },
  });
});

route(
  'PATCH',
  '/appointments/:appointmentId',
  { permission: 'appointments:write', body: z.object({ status: z.enum(APPOINTMENT_STATUSES) }) },
  ({ session, params, body }) => updateAppointmentStatus(session.orgId, session.userId, params.appointmentId, body.status),
);

// ── Tasks & approvals ───────────────────────────────────────────────────────

route('GET', '/tasks', { permission: 'tasks:read' }, ({ session }) => listTasks(session.orgId));

for (const decision of ['approve', 'reject', 'retry', 'complete', 'cancel'] as const) {
  route(
    'POST',
    `/tasks/:taskId/${decision}`,
    { permission: 'tasks:decide', body: z.object({ note: z.string().trim().max(500).optional() }) },
    ({ session, params, body }) => decideTask(session.orgId, session.userId, session.timezone, params.taskId, decision, body.note),
  );
}

// ── Workflows ───────────────────────────────────────────────────────────────

route('GET', '/workflows', { permission: 'workflows:read' }, ({ session }) => listWorkflows(session.orgId));
route('GET', '/workflow-runs', { permission: 'workflows:read' }, ({ session }) => listRuns(session.orgId));

route(
  'POST',
  '/workflows',
  {
    permission: 'workflows:write',
    body: z.object({
      name: z.string().trim().min(1, 'Name is required').max(120),
      trigger: z.enum(WORKFLOW_TRIGGERS).default('manual'),
      action: z.enum(WORKFLOW_ACTIONS),
      template: z.string().trim().min(1, 'Write the task or draft text').max(2000),
      requiresApproval: z.boolean().default(true),
    }),
  },
  async ({ session, body }) => created(await createWorkflow(session.orgId, session.userId, body)),
);

route('PATCH', '/workflows/:workflowId', { permission: 'workflows:write', body: z.object({ enabled: z.boolean() }) }, async ({ session, params, body }) => {
  await setWorkflowEnabled(session.orgId, session.userId, params.workflowId, body.enabled);
  return { ok: true };
});

route('DELETE', '/workflows/:workflowId', { permission: 'workflows:write' }, async ({ session, params }) => {
  await deleteWorkflow(session.orgId, session.userId, params.workflowId);
  return { ok: true };
});

route(
  'POST',
  '/workflows/:workflowId/run',
  { permission: 'workflows:run', body: z.object({ input: z.string().trim().max(2000).default('') }) },
  async ({ session, params, body, req }) =>
    created(
      await runWorkflowManually(session.orgId, session.userId, params.workflowId, body.input || 'Manual run', req.headers.get('idempotency-key')?.slice(0, 100) || randomUUID()),
    ),
);

// ── Channels and messages to customers ──────────────────────────────────────

/** An unknown provider name in the address is simply not found. */
const channelProvider = {
  parse(value: string): ChannelProvider {
    if (!(CHANNEL_PROVIDERS as readonly string[]).includes(value)) throw new ApiError(404, 'not_found', 'Unknown channel');
    return value as ChannelProvider;
  },
};
const messageChannel = z.enum(['email', 'whatsapp', 'sms']);

route('GET', '/channels', { permission: 'messages:send' }, async ({ session }) => {
  const channels = await listChannels(session.orgId);
  // Only people who manage channels see the connection details; others see what is switched on.
  return can(session.role, 'channels:manage') ? channels : channels.map(({ provider, channel, enabled }) => ({ provider, channel, enabled }));
});

route(
  'PATCH',
  '/channels/:provider',
  { permission: 'channels:manage', body: z.object({ enabled: z.boolean(), settings: z.record(z.string(), z.string().max(1000)), secret: z.record(z.string(), z.string().max(1000)).optional() }) },
  ({ session, params, body }) => saveChannel(session, channelProvider.parse(params.provider), body),
);

route('DELETE', '/channels/:provider', { permission: 'channels:manage' }, ({ session, params }) => removeChannel(session, channelProvider.parse(params.provider)));

route('POST', '/channels/:provider/test', { permission: 'channels:manage', body: z.object({ to: z.string().trim().min(3).max(200) }) }, async ({ session, params, body }) => {
  rateLimit(`channel-test:${session.orgId}`, 10, 10 * 60_000);
  return created(await sendTestMessage(session, channelProvider.parse(params.provider), body.to));
});

route('GET', '/messages/outbound', { permission: 'messages:send' }, ({ session }) => listOutbound(session.orgId));

route(
  'POST',
  '/messages/send',
  {
    permission: 'messages:send',
    body: z.object({
      leadId: z.string().uuid(),
      channel: messageChannel,
      subject: z.string().trim().max(200).optional(),
      body: z.string().trim().min(1, 'Write a message first').max(4000),
      acknowledgeNoConsent: z.boolean().optional(),
    }),
  },
  async ({ session, body }) => {
    rateLimit(`send:${session.userId}`, 30, 10 * 60_000);
    return created(await messageContact(session, body));
  },
);

// Meta calls these two. They cannot sign in: the address holds a random key and each delivery is signed.
publicRoute('GET', '/hooks/whatsapp/:hookKey', {}, async ({ params, url, ip }) => {
  rateLimit(`hook:${ip}`, 30);
  return new Response(await verifyWhatsappHook(params.hookKey, url.searchParams), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
});

publicRoute('POST', '/hooks/whatsapp/:hookKey', {}, async ({ params, req, ip }) => {
  rateLimit(`hook:${ip}`, 600);
  const raw = await req.text();
  if (raw.length > 1024 * 1024) throw new ApiError(413, 'too_large', 'Too large');
  return handleWhatsappHook(params.hookKey, raw, req.headers.get('x-hub-signature-256'));
});

// ── Analytics ───────────────────────────────────────────────────────────────

const analyticsRange = (url: URL): AnalyticsRange => {
  const days = Number(url.searchParams.get('days') ?? 30);
  return (ANALYTICS_RANGES as readonly number[]).includes(days) ? (days as AnalyticsRange) : 30;
};

route('GET', '/analytics', { permission: 'analytics:read' }, ({ session, url }) => getAnalytics(session.orgId, session.timezone, analyticsRange(url)));

route('GET', '/analytics/export', { permission: 'analytics:read' }, async ({ session, url }) => {
  const data = await getAnalytics(session.orgId, session.timezone, analyticsRange(url));
  return new Response(analyticsCsv(data), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="analytics-${data.from}-to-${data.to}.csv"`, 'Cache-Control': 'no-store' },
  });
});
