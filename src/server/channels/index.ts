import { and, desc, eq, ne } from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import { audit } from '../audit';
import type { Session } from '../auth/session';
import { config } from '../config';
import { addMessage } from '../conversations';
import { decryptSecret, encryptSecret, secretStorageAvailable } from '../crypto';
import { getDb, schema } from '../db/client';
import { ApiError, badRequest, notFound } from '../errors';
import { resolveSafeTarget } from '../knowledge/fetch-page';
import { rateLimit } from '../ratelimit';

const { orgIntegrations, outboundMessages, inboundEvents, conversations, organizations, contacts } = schema;

/**
 * Channels an organization connects with ITS OWN accounts and credentials. Nothing here is switched
 * on by default and the platform never pays for a message: every connection uses the organization's
 * own mail server, Meta (WhatsApp) account or Twilio account, entered by an owner or admin.
 * Credentials are encrypted before they are stored and are never sent back to the browser.
 *
 * What was verified: the three senders and the WhatsApp webhook run against stand-in servers in
 * the tests. None was run against the real Meta or Twilio services (that needs paid accounts).
 */
export const CHANNEL_PROVIDERS = ['smtp', 'whatsapp_cloud', 'twilio_sms'] as const;
export type ChannelProvider = (typeof CHANNEL_PROVIDERS)[number];
export type MessageChannel = 'email' | 'whatsapp' | 'sms';
const CHANNEL_OF: Record<ChannelProvider, MessageChannel> = { smtp: 'email', whatsapp_cloud: 'whatsapp', twilio_sms: 'sms' };
const PROVIDER_OF: Record<MessageChannel, ChannelProvider> = { email: 'smtp', whatsapp: 'whatsapp_cloud', sms: 'twilio_sms' };

const emailAddress = z.string().trim().toLowerCase().email('Enter a valid email address').max(150);
const SHAPES = {
  smtp: {
    settings: z.object({
      host: z.string().trim().toLowerCase().min(3, 'Enter the mail server address').max(200).regex(/^[a-z0-9.-]+$/, 'Enter a host name such as smtp.example.com'),
      port: z.string().regex(/^\d{2,5}$/, 'Choose a port'),
      username: z.string().trim().max(200).default(''),
      fromName: z.string().trim().max(80).regex(/^[^\r\n<>"]*$/, 'The sender name cannot contain < > or quotes').default(''),
      fromAddress: emailAddress,
    }),
    secret: z.object({ password: z.string().max(500).default('') }),
    requiredSecrets: [] as string[],
  },
  whatsapp_cloud: {
    settings: z.object({
      phoneNumberId: z.string().trim().regex(/^\d{5,20}$/, 'The phone number ID is a long number from Meta’s WhatsApp setup page'),
      agentId: z.string().uuid('Choose which AI employee answers'),
    }),
    secret: z.object({
      accessToken: z.string().trim().min(20, 'Enter the access token').max(1000),
      appSecret: z.string().trim().min(16, 'Enter the app secret').max(200),
      verifyToken: z.string().trim().min(8, 'Use at least 8 characters').max(200),
    }),
    requiredSecrets: ['accessToken', 'appSecret', 'verifyToken'],
  },
  twilio_sms: {
    settings: z.object({
      accountSid: z.string().trim().regex(/^AC[0-9a-fA-F]{32}$/, 'The account SID starts with AC and has 34 characters'),
      from: z.string().trim().regex(/^(\+[1-9]\d{6,14}|MG[0-9a-fA-F]{32})$/, 'Enter your Twilio number in international form (+1…) or a messaging service SID (MG…)'),
    }),
    secret: z.object({ authToken: z.string().trim().min(16, 'Enter the auth token').max(200) }),
    requiredSecrets: ['authToken'],
  },
} as const;

export const SMTP_PORTS = ['587', '465', '25', '2525'];

type Row = typeof orgIntegrations.$inferSelect;
type Connection = { provider: ChannelProvider; enabled: boolean; settings: Record<string, string>; secret: Record<string, string>; hookKey: string | null };

function readSecret(row: Row | undefined): Record<string, string> {
  if (!row?.secret) return {};
  const plain = decryptSecret(row.secret);
  if (!plain) return {};
  try {
    return JSON.parse(plain) as Record<string, string>;
  } catch {
    return {};
  }
}

async function getRow(orgId: string, provider: ChannelProvider) {
  const [row] = await getDb().select().from(orgIntegrations).where(and(eq(orgIntegrations.orgId, orgId), eq(orgIntegrations.provider, provider))).limit(1);
  return row;
}

async function getConnection(orgId: string, provider: ChannelProvider): Promise<Connection | null> {
  const row = await getRow(orgId, provider);
  if (!row) return null;
  return { provider, enabled: row.enabled, settings: row.settings, secret: readSecret(row), hookKey: row.hookKey };
}

const hookUrl = (hookKey: string | null) => (hookKey ? `${config.appUrl}/api/v1/hooks/whatsapp/${hookKey}` : null);

/** What the settings page shows. Secret values never leave the server: only whether each one is stored. */
export async function listChannels(orgId: string) {
  const rows = await getDb().select().from(orgIntegrations).where(eq(orgIntegrations.orgId, orgId));
  return CHANNEL_PROVIDERS.map((provider) => {
    const row = rows.find((item) => item.provider === provider);
    const secret = readSecret(row);
    return {
      provider,
      channel: CHANNEL_OF[provider],
      configured: Boolean(row),
      enabled: row?.enabled ?? false,
      settings: row?.settings ?? {},
      secretsStored: Object.fromEntries(Object.keys(SHAPES[provider].secret.shape).map((key) => [key, Boolean(secret[key])])),
      hookUrl: provider === 'whatsapp_cloud' ? hookUrl(row?.hookKey ?? null) : null,
      lastError: row?.lastError ?? '',
      updatedAt: row?.updatedAt ?? null,
    };
  });
}

/** Which channels a message can be sent on right now. */
export async function enabledChannels(orgId: string): Promise<MessageChannel[]> {
  const rows = await getDb().select({ provider: orgIntegrations.provider }).from(orgIntegrations).where(and(eq(orgIntegrations.orgId, orgId), eq(orgIntegrations.enabled, true)));
  return rows.map((row) => CHANNEL_OF[row.provider as ChannelProvider]).filter(Boolean);
}

export async function saveChannel(session: Session, provider: ChannelProvider, input: { enabled: boolean; settings: unknown; secret?: unknown }) {
  if (!secretStorageAvailable()) {
    throw new ApiError(503, 'secret_storage_off', 'Credentials cannot be stored safely on this server yet. The person who runs it has to set APP_SECRET first.');
  }
  const shape = SHAPES[provider];
  const parse = <T>(schemaToUse: z.ZodType<T>, value: unknown): T => {
    const result = schemaToUse.safeParse(value ?? {});
    if (!result.success) {
      const issue = result.error.issues[0];
      throw badRequest(issue?.message ?? 'Check the values and try again', result.error.issues.map((item) => ({ field: item.path.join('.'), message: item.message })));
    }
    return result.data;
  };
  const settings = parse(shape.settings as unknown as z.ZodType<Record<string, string>>, input.settings);
  const existing = await getRow(session.orgId, provider);
  const stored = readSecret(existing);
  // A secret left empty in the form keeps the stored value; one that is typed replaces it.
  const typed = Object.fromEntries(Object.entries((input.secret ?? {}) as Record<string, unknown>).filter(([, value]) => typeof value === 'string' && value !== ''));
  const merged = { ...stored, ...typed };
  const missing = shape.requiredSecrets.filter((key) => !merged[key]);
  if (missing.length) throw badRequest(`Enter the ${missing.map((key) => key.replace(/([A-Z])/g, ' $1').toLowerCase()).join(' and ')}.`);
  const secret = parse(shape.secret as unknown as z.ZodType<Record<string, string>>, merged);

  if (provider === 'smtp') {
    if (!config.allowPrivateFetch && !SMTP_PORTS.includes(settings.port)) throw badRequest(`Mail is sent on port ${SMTP_PORTS.join(', ')}.`);
    // The mail server must be a public one: this stops the form being used to reach machines next to this server.
    await resolveSafeTarget(`https://${settings.host}/`).catch((error) => {
      throw error instanceof ApiError && error.code === 'private_address' ? badRequest('That mail server is on a private or local network. Use your mail provider’s public server.') : badRequest(`The mail server "${settings.host}" could not be found.`);
    });
  }
  if (provider === 'whatsapp_cloud') {
    const [agent] = await getDb().select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.orgId, session.orgId), eq(schema.agents.id, settings.agentId), ne(schema.agents.status, 'archived'))).limit(1);
    if (!agent) throw badRequest('Choose one of your AI employees to answer WhatsApp messages.');
  }

  const values = {
    enabled: input.enabled,
    settings,
    secret: encryptSecret(JSON.stringify(secret)),
    hookKey: existing?.hookKey ?? (provider === 'whatsapp_cloud' ? randomBytes(24).toString('base64url') : null),
    lastError: '',
    updatedBy: session.userId,
    updatedAt: new Date(),
  };
  await getDb()
    .insert(orgIntegrations)
    .values({ orgId: session.orgId, provider, ...values })
    .onConflictDoUpdate({ target: [orgIntegrations.orgId, orgIntegrations.provider], set: values });
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'channel.saved', { type: 'channel', summary: `${provider} ${input.enabled ? 'on' : 'off'}` });
  return (await listChannels(session.orgId)).find((item) => item.provider === provider)!;
}

export async function removeChannel(session: Session, provider: ChannelProvider) {
  await getDb().delete(orgIntegrations).where(and(eq(orgIntegrations.orgId, session.orgId), eq(orgIntegrations.provider, provider)));
  await audit(session.orgId, { type: 'user', userId: session.userId }, 'channel.removed', { type: 'channel', summary: provider });
  return { ok: true };
}

// ── Sending ─────────────────────────────────────────────────────────────────

type SendResult = { providerMessageId: string };
const TIMEOUT_MS = 15_000;

/** International phone number: digits with a leading +. "00" is accepted as the + sign. */
export function normalisePhoneNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s().-]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{6,14}$/.test(cleaned) ? cleaned : null;
}

async function sendEmail(connection: Connection, to: string, subject: string, body: string): Promise<SendResult> {
  const { host, port, username, fromName, fromAddress } = connection.settings;
  const target = await resolveSafeTarget(`https://${host}/`);
  const transporter = createTransport({
    // Connect to the address that was just checked; the host name is still used to verify the certificate.
    host: target.address,
    port: Number(port),
    secure: port === '465',
    name: new URL(config.appUrl).hostname,
    tls: { servername: host },
    auth: username ? { user: username, pass: connection.secret.password ?? '' } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: TIMEOUT_MS,
  });
  const info = await transporter.sendMail({
    from: fromName ? { name: fromName, address: fromAddress } : fromAddress,
    to,
    subject: subject.replace(/[\r\n\t]+/g, ' ').slice(0, 200),
    text: body,
  });
  return { providerMessageId: String(info.messageId ?? '') };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function sendWhatsapp(connection: Connection, to: string, body: string): Promise<SendResult> {
  const response = await fetch(`${config.whatsappApiBase}/${connection.settings.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${connection.secret.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'text', text: { preview_url: false, body: body.slice(0, 4096) } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'error',
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const error = payload.error as { message?: string; code?: number } | undefined;
    throw new Error(`WhatsApp refused the message${error?.code ? ` (code ${error.code})` : ` (${response.status})`}: ${String(error?.message ?? 'no reason given').slice(0, 300)}`);
  }
  const messages = payload.messages as Array<{ id?: string }> | undefined;
  return { providerMessageId: String(messages?.[0]?.id ?? '') };
}

async function sendSms(connection: Connection, to: string, body: string): Promise<SendResult> {
  const { accountSid, from } = connection.settings;
  const form = new URLSearchParams({ To: to, Body: body.slice(0, 1600) });
  form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);
  const response = await fetch(`${config.twilioApiBase}/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${accountSid}:${connection.secret.authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'error',
  });
  const payload = await readJson(response);
  if (!response.ok) throw new Error(`Twilio refused the message${payload.code ? ` (code ${String(payload.code)})` : ` (${response.status})`}: ${String(payload.message ?? 'no reason given').slice(0, 300)}`);
  return { providerMessageId: String(payload.sid ?? '') };
}

export type OutboundInput = {
  channel: MessageChannel;
  to: string;
  subject?: string;
  body: string;
  contactId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  /** The person who decided to send it; null for an AI reply on a messaging channel. */
  sentBy: string | null;
};

/**
 * Sends one message and records the attempt, whether it worked or not. The returned record's
 * status is "sent" only when the provider accepted the message — callers show the error otherwise.
 * "Accepted" is not "delivered": a provider can still fail to deliver it later.
 */
export async function sendCustomerMessage(orgId: string, input: OutboundInput) {
  rateLimit(`outbound:${orgId}`, 200, 60 * 60_000);
  const body = input.body.trim();
  if (!body) throw badRequest('Write a message first.');
  let recipient = input.to.trim();
  if (input.channel === 'email') {
    const parsed = emailAddress.safeParse(recipient);
    if (!parsed.success) throw badRequest('That is not a valid email address.');
    recipient = parsed.data;
    if (!input.subject?.trim()) throw badRequest('An email needs a subject.');
  } else {
    const phone = normalisePhoneNumber(recipient);
    if (!phone) throw badRequest('Use the international form of the phone number, for example +923001234567.');
    recipient = phone;
  }

  const provider = PROVIDER_OF[input.channel];
  const connection = await getConnection(orgId, provider);
  if (!connection || !connection.enabled) {
    throw new ApiError(409, 'channel_off', `${{ email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS' }[input.channel]} is not connected for this organization. An owner or admin can connect it under Channels.`);
  }

  let status: 'sent' | 'failed' = 'sent';
  let providerMessageId = '';
  let error = '';
  try {
    const result = input.channel === 'email' ? await sendEmail(connection, recipient, input.subject ?? '', body) : input.channel === 'whatsapp' ? await sendWhatsapp(connection, recipient, body) : await sendSms(connection, recipient, body);
    providerMessageId = result.providerMessageId;
  } catch (failure) {
    status = 'failed';
    error = (failure instanceof Error ? failure.message : 'The message could not be sent').slice(0, 500);
  }

  const db = getDb();
  const [record] = await db
    .insert(outboundMessages)
    .values({ orgId, channel: input.channel, recipient, subject: input.channel === 'email' ? (input.subject ?? '').slice(0, 200) : '', body, status, provider, providerMessageId, error, contactId: input.contactId ?? null, conversationId: input.conversationId ?? null, taskId: input.taskId ?? null, sentBy: input.sentBy })
    .returning();
  await db.update(orgIntegrations).set({ lastError: error }).where(and(eq(orgIntegrations.orgId, orgId), eq(orgIntegrations.provider, provider)));
  // The audit entry names the channel and outcome only: no recipient and no message text.
  await audit(orgId, input.sentBy ? { type: 'user', userId: input.sentBy } : { type: 'system' }, status === 'sent' ? 'message.sent' : 'message.failed', { type: 'outbound_message', id: record.id, summary: input.channel });
  return record;
}

export async function listOutbound(orgId: string, limit = 100) {
  return getDb()
    .select({
      id: outboundMessages.id,
      channel: outboundMessages.channel,
      recipient: outboundMessages.recipient,
      subject: outboundMessages.subject,
      body: outboundMessages.body,
      status: outboundMessages.status,
      error: outboundMessages.error,
      createdAt: outboundMessages.createdAt,
      sentByName: schema.users.name,
      automatic: outboundMessages.sentBy,
    })
    .from(outboundMessages)
    .leftJoin(schema.users, eq(schema.users.id, outboundMessages.sentBy))
    .where(eq(outboundMessages.orgId, orgId))
    .orderBy(desc(outboundMessages.createdAt))
    .limit(limit);
}

/** A message from a team member to a lead's contact, on a channel the contact has details for. */
export async function messageContact(session: Session, input: { leadId: string; channel: MessageChannel; subject?: string; body: string; acknowledgeNoConsent?: boolean }) {
  const [lead] = await getDb()
    .select({ contactId: contacts.id, email: contacts.email, phone: contacts.phone, consent: contacts.consent, name: contacts.name })
    .from(schema.leads)
    .innerJoin(contacts, and(eq(contacts.orgId, schema.leads.orgId), eq(contacts.id, schema.leads.contactId)))
    .where(and(eq(schema.leads.orgId, session.orgId), eq(schema.leads.id, input.leadId)))
    .limit(1);
  if (!lead) throw notFound('Lead not found');
  const to = input.channel === 'email' ? lead.email : lead.phone;
  if (!to) throw badRequest(input.channel === 'email' ? 'This contact has no email address.' : 'This contact has no phone number.');
  // Without recorded consent the sender has to confirm the person asked to be contacted.
  if (!lead.consent && !input.acknowledgeNoConsent) {
    throw new ApiError(409, 'consent_needed', 'This contact has not agreed to be contacted. Confirm that they asked you to get in touch before sending.');
  }
  return sendCustomerMessage(session.orgId, { channel: input.channel, to, subject: input.subject, body: input.body, contactId: lead.contactId, sentBy: session.userId });
}

export async function sendTestMessage(session: Session, provider: ChannelProvider, to: string) {
  const channel = CHANNEL_OF[provider];
  return sendCustomerMessage(session.orgId, {
    channel,
    to,
    subject: 'Test message from Workforce AI',
    body: `This is a test message from ${session.orgName}. If you received it, the ${{ email: 'email', whatsapp: 'WhatsApp', sms: 'SMS' }[channel]} connection works.`,
    sentBy: session.userId,
  });
}

// ── WhatsApp: receiving ─────────────────────────────────────────────────────

const safeEqual = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

async function connectionByHook(hookKey: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(hookKey)) throw notFound('Not found');
  const [row] = await getDb()
    .select({ row: orgIntegrations, plan: organizations.plan, timezone: organizations.timezone, suspendedAt: organizations.suspendedAt })
    .from(orgIntegrations)
    .innerJoin(organizations, eq(organizations.id, orgIntegrations.orgId))
    .where(and(eq(orgIntegrations.hookKey, hookKey), eq(orgIntegrations.provider, 'whatsapp_cloud')))
    .limit(1);
  if (!row || !row.row.enabled || row.suspendedAt) throw notFound('Not found');
  return { orgId: row.row.orgId, plan: row.plan, timezone: row.timezone, settings: row.row.settings, secret: readSecret(row.row) };
}

/** Meta's one-time check when the webhook address is entered: echo the challenge if the token matches. */
export async function verifyWhatsappHook(hookKey: string, query: URLSearchParams): Promise<string> {
  const connection = await connectionByHook(hookKey);
  if (query.get('hub.mode') !== 'subscribe' || !safeEqual(query.get('hub.verify_token') ?? '', connection.secret.verifyToken ?? '')) throw new ApiError(403, 'forbidden', 'Verification failed');
  return query.get('hub.challenge') ?? '';
}

type WhatsappMessage = { id?: string; from?: string; type?: string; text?: { body?: string } };
type WhatsappPayload = { entry?: Array<{ changes?: Array<{ field?: string; value?: { metadata?: { phone_number_id?: string }; contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>; messages?: WhatsappMessage[] } }> }> };

/**
 * Handles a delivery from Meta. The body must carry Meta's signature made with the app secret;
 * anything else is refused. Each message is handled once, even if Meta delivers it again.
 */
export async function handleWhatsappHook(hookKey: string, rawBody: string, signature: string | null) {
  const connection = await connectionByHook(hookKey);
  const expected = `sha256=${createHmac('sha256', connection.secret.appSecret ?? '').update(rawBody, 'utf8').digest('hex')}`;
  if (!connection.secret.appSecret || !signature || !safeEqual(signature, expected)) throw new ApiError(401, 'bad_signature', 'Signature check failed');
  let payload: WhatsappPayload;
  try {
    payload = JSON.parse(rawBody) as WhatsappPayload;
  } catch {
    throw badRequest('Not JSON');
  }

  let handled = 0;
  for (const change of (payload.entry ?? []).flatMap((entry) => entry.changes ?? [])) {
    const value = change.value;
    // Only messages addressed to the connected number.
    if (change.field !== 'messages' || !value || value.metadata?.phone_number_id !== connection.settings.phoneNumberId) continue;
    for (const message of value.messages ?? []) {
      if (!message.id || !message.from || !/^\d{6,15}$/.test(message.from)) continue;
      const [fresh] = await getDb().insert(inboundEvents).values({ orgId: connection.orgId, provider: 'whatsapp_cloud', externalId: message.id.slice(0, 200) }).onConflictDoNothing().returning();
      if (!fresh) continue; // delivered before
      try {
        rateLimit(`whatsapp:${connection.orgId}:${message.from}`, 20);
      } catch {
        continue; // one number sending a flood is ignored for the rest of the minute
      }
      const name = value.contacts?.find((contact) => contact.wa_id === message.from)?.profile?.name;
      await receiveWhatsappMessage(connection, message, name);
      handled += 1;
    }
  }
  return { handled };
}

async function receiveWhatsappMessage(connection: Awaited<ReturnType<typeof connectionByHook>>, message: WhatsappMessage, profileName: string | undefined) {
  const { orgId } = connection;
  const from = message.from!;
  const reply = async (text: string, conversationId: string | null) => {
    await sendCustomerMessage(orgId, { channel: 'whatsapp', to: `+${from}`, body: text, conversationId, sentBy: null }).catch((error) => console.warn('[whatsapp] reply not sent:', error instanceof Error ? error.message : error));
  };
  const [open] = await getDb()
    .select({ id: conversations.id, status: conversations.status })
    .from(conversations)
    .where(and(eq(conversations.orgId, orgId), eq(conversations.channel, 'whatsapp'), eq(conversations.externalId, from), ne(conversations.status, 'closed')))
    .orderBy(desc(conversations.createdAt))
    .limit(1);

  const text = message.type === 'text' ? (message.text?.body ?? '').trim().slice(0, 1000) : '';
  if (!text) {
    // Pictures, voice notes, locations and so on are not read.
    await reply('Sorry, I can only read text messages here. Please type your question.', open?.id ?? null);
    return;
  }
  if (open?.status === 'human') {
    // A team member has taken over: keep the message for them and let them answer.
    await addMessage(orgId, open.id, { role: 'user', content: text });
    return;
  }
  // Imported here because the chat engine imports modules that import this one.
  const { runChat } = await import('../engine/chat');
  try {
    const result = await runChat(
      { orgId, plan: connection.plan, timezone: connection.timezone, userId: null },
      { agentId: connection.settings.agentId, message: text, conversationId: open?.id, mode: 'live', external: { channel: 'whatsapp', externalId: from, title: `WhatsApp · ${(profileName ?? '').replace(/[\r\n]+/g, ' ').slice(0, 40) || `+${from}`}` } },
    );
    await reply(result.answer, result.conversationId);
  } catch (error) {
    // Over the plan's limit, a paused employee, or a model that is down: nothing is sent, and the settings page shows why.
    const reason = error instanceof Error ? error.message : 'unknown error';
    await getDb().update(orgIntegrations).set({ lastError: `A WhatsApp message could not be answered: ${reason}`.slice(0, 500) }).where(and(eq(orgIntegrations.orgId, orgId), eq(orgIntegrations.provider, 'whatsapp_cloud')));
  }
}
