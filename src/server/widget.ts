import { randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { audit } from './audit';
import { sha256 } from './auth/session';
import { config } from './config';
import { addMessage, listMessages, type Citation } from './conversations';
import { getDb, schema } from './db/client';
import { runChat } from './engine/chat';
import { ApiError, badRequest, notFound } from './errors';
import { rateLimit } from './ratelimit';

const { agents, organizations, conversations, knowledgeSources } = schema;

/**
 * The key identifies one employee's widget. It is printed in the embed snippet, so it is public, not a
 * secret. What limits the channel is: the list of sites allowed to embed it (enforced by the browser
 * through the frame's Content-Security-Policy), rate limits, the monthly budget, and public-only knowledge.
 */
export const WIDGET_KEY = /^wk_[A-Za-z0-9_-]{32}$/;
export const MAX_WIDGET_ORIGINS = 10;
const newKey = () => `wk_${randomBytes(24).toString('base64url')}`;

const UNAVAILABLE = () => new ApiError(503, 'widget_unavailable', 'Chat is unavailable right now. Please try again later.');

/**
 * Turns what a person typed ("https://www.example.com/") into an origin, or refuses it. Only https sites
 * are accepted, plus http on localhost for trying it out. No wildcards: every site is listed exactly.
 */
export function normalizeOrigin(value: string): string {
  const text = value.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw badRequest(`"${text.slice(0, 80)}" is not a website address. Use the form https://www.example.com`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw badRequest(`"${text.slice(0, 80)}" must start with https:// (http:// is accepted for localhost only).`);
  }
  if (url.username || url.password || text.includes('*') || !url.hostname.includes('.') && !local) {
    throw badRequest(`"${text.slice(0, 80)}" is not a website address. Use the form https://www.example.com`);
  }
  return url.origin;
}

async function loadAgent(orgId: string, agentId: string) {
  const [agent] = await getDb()
    .select({
      id: agents.id,
      name: agents.name,
      status: agents.status,
      publishedVersionId: agents.publishedVersionId,
      widgetEnabled: agents.widgetEnabled,
      widgetKey: agents.widgetKey,
      widgetOrigins: agents.widgetOrigins,
      widgetGreeting: agents.widgetGreeting,
    })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId)))
    .limit(1);
  if (!agent) throw notFound('Employee not found');
  return agent;
}

/** What the builder shows: the settings, the snippet to paste, and what a visitor would currently get. */
/** How many of this organization's employees are on a website right now (switched on, active and published). */
export async function countLiveWidgets(orgId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.widgetEnabled, true), eq(schema.agents.status, 'active'), sql`${schema.agents.publishedVersionId} is not null`));
  return row?.n ?? 0;
}

export async function getWidgetSettings(orgId: string, agentId: string) {
  const agent = await loadAgent(orgId, agentId);
  const [counts] = await getDb()
    .select({
      total: sql<number>`count(*)`,
      open: sql<number>`count(*) filter (where ${knowledgeSources.visibility} = 'public')`,
    })
    .from(knowledgeSources)
    .where(eq(knowledgeSources.orgId, orgId));
  const key = agent.widgetKey;
  return {
    enabled: agent.widgetEnabled,
    key,
    origins: agent.widgetOrigins,
    greeting: agent.widgetGreeting,
    /** The employee answers visitors only while it is active. */
    live: agent.widgetEnabled && agent.status === 'active' && Boolean(agent.publishedVersionId),
    agentStatus: agent.status,
    embedCode: key ? `<script src="${config.appUrl}/widget.js" data-key="${key}" async></script>` : null,
    previewUrl: key ? `${config.appUrl}/widget/${key}` : null,
    knowledge: { total: Number(counts.total), public: Number(counts.open) },
  };
}

export async function updateWidgetSettings(
  orgId: string,
  userId: string,
  agentId: string,
  patch: { enabled?: boolean; origins?: string[]; greeting?: string; rotateKey?: boolean },
) {
  const agent = await loadAgent(orgId, agentId);
  const origins = patch.origins ? [...new Set(patch.origins.map(normalizeOrigin))] : agent.widgetOrigins;
  if (origins.length > MAX_WIDGET_ORIGINS) throw badRequest(`List at most ${MAX_WIDGET_ORIGINS} websites.`);
  const enabled = patch.enabled ?? agent.widgetEnabled;
  // A new key makes every snippet with the old key stop working: that is how a leaked embed is cut off.
  const key = patch.rotateKey || (enabled && !agent.widgetKey) ? newKey() : agent.widgetKey;
  await getDb()
    .update(agents)
    .set({ widgetEnabled: enabled, widgetKey: key, widgetOrigins: origins, widgetGreeting: patch.greeting ?? agent.widgetGreeting, updatedAt: new Date() })
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId)));
  const changes = [
    patch.enabled !== undefined && patch.enabled !== agent.widgetEnabled ? (enabled ? 'switched on' : 'switched off') : '',
    patch.origins ? `${origins.length} allowed site${origins.length === 1 ? '' : 's'}` : '',
    patch.rotateKey ? 'new key' : '',
    patch.greeting !== undefined && patch.greeting !== agent.widgetGreeting ? 'greeting changed' : '',
  ].filter(Boolean);
  await audit(orgId, { type: 'user', userId }, 'agent.widget_updated', { type: 'agent', id: agentId, summary: `${agent.name}: ${changes.join(', ') || 'no change'}` });
  return getWidgetSettings(orgId, agentId);
}

// ── Public side: called by the widget in a visitor's browser, without any sign-in ──────────────────

async function resolveWidget(key: string) {
  if (!WIDGET_KEY.test(key)) throw notFound('Chat not found');
  const [row] = await getDb()
    .select({
      agentId: agents.id,
      name: agents.name,
      status: agents.status,
      publishedVersionId: agents.publishedVersionId,
      origins: agents.widgetOrigins,
      greeting: agents.widgetGreeting,
      orgId: agents.orgId,
      plan: organizations.plan,
      timezone: organizations.timezone,
    })
    .from(agents)
    .innerJoin(organizations, eq(organizations.id, agents.orgId))
    .where(and(eq(agents.widgetKey, key), eq(agents.widgetEnabled, true)))
    .limit(1);
  // A switched-off widget looks exactly like a key that never existed.
  if (!row) throw notFound('Chat not found');
  return { ...row, available: row.status === 'active' && Boolean(row.publishedVersionId) };
}

export async function widgetConfig(key: string) {
  const widget = await resolveWidget(key);
  return { name: widget.name, greeting: widget.greeting, available: widget.available, origins: widget.origins };
}

export type WidgetMessage = { id: string; from: 'visitor' | 'assistant' | 'team'; text: string; at: Date; sources: string[] };

/** What a visitor may see of a transcript: the text and the titles of the public sources quoted. No staff names, no record ids. */
async function transcript(orgId: string, conversationId: string): Promise<WidgetMessage[]> {
  const rows = await listMessages(orgId, conversationId);
  return rows
    .filter((row) => row.role === 'user' || row.role === 'assistant' || row.role === 'operator')
    .map((row) => ({
      id: row.id,
      from: row.role === 'user' ? ('visitor' as const) : row.role === 'operator' ? ('team' as const) : ('assistant' as const),
      text: row.content,
      at: row.createdAt,
      sources: [...new Set(((row.citations ?? []) as Citation[]).map((citation) => citation.title))],
    }));
}

/** A widget conversation is only reachable with the token the visitor's browser was given when it started. */
async function visitorConversation(orgId: string, agentId: string, conversationId: string, visitorToken: string | undefined) {
  const [row] = await getDb()
    .select({ id: conversations.id, status: conversations.status, visitorTokenHash: conversations.visitorTokenHash })
    .from(conversations)
    .where(and(eq(conversations.orgId, orgId), eq(conversations.id, conversationId), eq(conversations.agentId, agentId), eq(conversations.channel, 'widget')))
    .limit(1);
  const given = Buffer.from(sha256(visitorToken ?? ''), 'hex');
  const stored = Buffer.from(row?.visitorTokenHash ?? '', 'hex');
  if (!row || !visitorToken || stored.length !== given.length || !timingSafeEqual(stored, given)) throw notFound('Conversation not found');
  return row;
}

export async function widgetConversation(key: string, conversationId: string, visitorToken: string | undefined) {
  const widget = await resolveWidget(key);
  const conversation = await visitorConversation(widget.orgId, widget.agentId, conversationId, visitorToken);
  return { conversationId: conversation.id, status: conversation.status, messages: await transcript(widget.orgId, conversation.id) };
}

export async function widgetSend(key: string, input: { message: string; conversationId?: string; visitorToken?: string }, ip: string) {
  // Per visitor address and per widget: the key is public, so anyone can call this without a browser.
  rateLimit(`widget:ip:${ip}`, 20);
  rateLimit(`widget:key:${key}`, 120);
  const widget = await resolveWidget(key);
  if (!widget.available) throw UNAVAILABLE();

  let conversationId: string | undefined;
  let visitorToken = input.visitorToken;
  let restarted = false;
  if (input.conversationId) {
    const conversation = await visitorConversation(widget.orgId, widget.agentId, input.conversationId, input.visitorToken);
    if (conversation.status === 'human') {
      // A team member has taken over: keep the visitor's message for them, and do not let the AI answer.
      await addMessage(widget.orgId, conversation.id, { role: 'user', content: input.message });
      return { conversationId: conversation.id, visitorToken: undefined, restarted, status: 'human', messages: await transcript(widget.orgId, conversation.id) };
    }
    if (conversation.status === 'closed') restarted = true;
    else conversationId = conversation.id;
  }
  if (!conversationId) {
    rateLimit(`widget:new:${ip}`, 5);
    visitorToken = randomBytes(24).toString('base64url');
  }

  try {
    const result = await runChat(
      { orgId: widget.orgId, plan: widget.plan, timezone: widget.timezone, userId: null },
      { agentId: widget.agentId, message: input.message, conversationId, mode: 'live', widget: { visitorTokenHash: sha256(visitorToken!) } },
    );
    return {
      conversationId: result.conversationId,
      // Sent once, when the conversation starts. The browser keeps it; only its hash is stored here.
      visitorToken: conversationId ? undefined : visitorToken,
      restarted,
      status: result.conversationStatus,
      messages: await transcript(widget.orgId, result.conversationId),
    };
  } catch (error) {
    if (error instanceof ApiError && error.code === 'handover_active' && conversationId) {
      // A team member took over between our check and the reply: keep the message for them instead.
      await addMessage(widget.orgId, conversationId, { role: 'user', content: input.message });
      return { conversationId, visitorToken: undefined, restarted, status: 'human', messages: await transcript(widget.orgId, conversationId) };
    }
    // The plan's limit or a paused employee is the business's matter; the visitor only learns the chat is unavailable.
    if (error instanceof ApiError && ['usage_limit', 'agent_not_active', 'conflict', 'conversation_closed'].includes(error.code)) throw UNAVAILABLE();
    throw error;
  }
}
