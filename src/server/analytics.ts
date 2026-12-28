import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { getDb, schema } from './db/client';
import { todayInZone, zonedTimeToUtc } from './time';

const { conversations, messages, leads, appointments, tasks, outboundMessages } = schema;

export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

/** How an AI reply was produced, grouped into what a manager needs to know. */
export const REPLY_KINDS = ['answered', 'no_answer', 'action', 'safety', 'unavailable'] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];
export const REPLY_KIND_LABELS: Record<ReplyKind, string> = {
  answered: 'Answered from your knowledge',
  no_answer: 'No information found',
  action: 'Recorded a request only',
  safety: 'Fixed safety reply',
  unavailable: 'Model unavailable',
};

export function replyKind(mode: string | null, cited: boolean): ReplyKind {
  if (mode === 'action') return 'action';
  if (mode === 'guard') return 'safety';
  if (mode === 'unavailable') return 'unavailable';
  if (mode === 'no_match') return 'no_answer';
  // Offline and model replies: an answer counts as "answered" only when it used a source.
  return cited ? 'answered' : 'no_answer';
}

/**
 * Counts for the last N days, bucketed by calendar day in the organization's timezone.
 * Sandbox tests are left out everywhere: they are not customers. Everything is counted from the
 * organization's own records; nothing is estimated.
 */
export async function getAnalytics(orgId: string, timeZone: string, days: AnalyticsRange, now = new Date()) {
  const db = getDb();
  const today = todayInZone(timeZone, now);
  const pad = (value: number) => String(value).padStart(2, '0');
  const dates: string[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day - offset, 12));
    dates.push(`${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`);
  }
  const [startYear, startMonth, startDay] = dates[0].split('-').map(Number);
  const since = zonedTimeToUtc(startYear, startMonth, startDay, 0, 0, timeZone);
  const localDay = (column: unknown) => sql<string>`to_char((${column} at time zone ${timeZone})::date, 'YYYY-MM-DD')`;
  const live = sql`${conversations.channel} <> 'sandbox'`;

  const [conversationRows, replyRows, leadRows, leadStages, appointmentRows, taskRows, outboundRows, handoverRows, unanswered] = await Promise.all([
    db
      .select({ day: localDay(conversations.createdAt), channel: conversations.channel, n: sql<number>`count(*)` })
      .from(conversations)
      .where(and(eq(conversations.orgId, orgId), gte(conversations.createdAt, since), live))
      .groupBy(sql`1`, conversations.channel),
    db
      .select({ day: localDay(messages.createdAt), mode: messages.mode, cited: sql<boolean>`jsonb_array_length(${messages.citations}) > 0`, n: sql<number>`count(*)` })
      .from(messages)
      .innerJoin(conversations, and(eq(conversations.orgId, messages.orgId), eq(conversations.id, messages.conversationId)))
      .where(and(eq(messages.orgId, orgId), eq(messages.role, 'assistant'), gte(messages.createdAt, since), live))
      .groupBy(sql`1`, messages.mode, sql`3`),
    db.select({ day: localDay(leads.createdAt), n: sql<number>`count(*)` }).from(leads).where(and(eq(leads.orgId, orgId), gte(leads.createdAt, since))).groupBy(sql`1`),
    db.select({ stage: leads.stage, n: sql<number>`count(*)` }).from(leads).where(and(eq(leads.orgId, orgId), gte(leads.createdAt, since))).groupBy(leads.stage),
    db.select({ status: appointments.status, n: sql<number>`count(*)` }).from(appointments).where(and(eq(appointments.orgId, orgId), gte(appointments.createdAt, since))).groupBy(appointments.status),
    db.select({ status: tasks.status, n: sql<number>`count(*)` }).from(tasks).where(and(eq(tasks.orgId, orgId), gte(tasks.createdAt, since))).groupBy(tasks.status),
    db.select({ channel: outboundMessages.channel, status: outboundMessages.status, n: sql<number>`count(*)` }).from(outboundMessages).where(and(eq(outboundMessages.orgId, orgId), gte(outboundMessages.createdAt, since))).groupBy(outboundMessages.channel, outboundMessages.status),
    // Conversations that reached a person: handed over by the employee or taken over by the team.
    db
      .select({ n: sql<number>`count(distinct ${schema.auditLogs.targetId})` })
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.orgId, orgId),
          gte(schema.auditLogs.createdAt, since),
          sql`${schema.auditLogs.action} in ('conversation.request_handover', 'conversation.take_over')`,
          // Table names are spelled out: a bare column name inside the subquery would mean the subquery's own table.
          sql`exists (select 1 from conversations c where c.org_id = "audit_logs"."org_id" and c.id::text = "audit_logs"."target_id" and c.channel <> 'sandbox')`,
        ),
      ),
    // The customer's question just before a reply that found nothing: what to add to the knowledge base.
    db
      .select({
        conversationId: messages.conversationId,
        at: messages.createdAt,
        question: sql<string>`(select m2.content from messages m2 where m2.org_id = ${messages.orgId} and m2.conversation_id = ${messages.conversationId} and m2.seq < ${messages.seq} and m2.role = 'user' order by m2.seq desc limit 1)`,
      })
      .from(messages)
      .innerJoin(conversations, and(eq(conversations.orgId, messages.orgId), eq(conversations.id, messages.conversationId)))
      .where(and(eq(messages.orgId, orgId), eq(messages.role, 'assistant'), gte(messages.createdAt, since), live, sql`(${messages.mode} = 'no_match' or (${messages.mode} in ('offline', 'ollama') and jsonb_array_length(${messages.citations}) = 0))`))
      .orderBy(desc(messages.createdAt))
      .limit(25),
  ]);

  const daily = dates.map((date) => ({ date, conversations: 0, replies: 0, answered: 0, leads: 0 }));
  const byDate = new Map(daily.map((row) => [row.date, row]));
  const channels: Record<string, number> = {};
  for (const row of conversationRows) {
    const count = Number(row.n);
    channels[row.channel] = (channels[row.channel] ?? 0) + count;
    const day = byDate.get(row.day);
    if (day) day.conversations += count;
  }
  const replies = Object.fromEntries(REPLY_KINDS.map((kind) => [kind, 0])) as Record<ReplyKind, number>;
  for (const row of replyRows) {
    const count = Number(row.n);
    const kind = replyKind(row.mode, Boolean(row.cited));
    replies[kind] += count;
    const day = byDate.get(row.day);
    if (day) {
      day.replies += count;
      if (kind === 'answered') day.answered += count;
    }
  }
  for (const row of leadRows) {
    const day = byDate.get(row.day);
    if (day) day.leads += Number(row.n);
  }
  const totalReplies = Object.values(replies).reduce((sum, value) => sum + value, 0);
  // The answer rate looks only at replies to questions: a reply that just records a request is neither.
  const questions = replies.answered + replies.no_answer;
  const count = <T extends string>(rows: Array<{ n: number } & Record<string, unknown>>, key: string) => Object.fromEntries(rows.map((row) => [String(row[key]), Number(row.n)])) as Record<T, number>;
  const appointmentCounts = count<string>(appointmentRows, 'status');
  const taskCounts = count<string>(taskRows, 'status');

  return {
    days,
    from: dates[0],
    to: dates[dates.length - 1],
    timeZone,
    totals: {
      conversations: Object.values(channels).reduce((sum, value) => sum + value, 0),
      replies: totalReplies,
      answerRate: questions ? Math.round((replies.answered / questions) * 100) : null,
      questions,
      handovers: Number(handoverRows[0]?.n ?? 0),
      leads: leadRows.reduce((sum, row) => sum + Number(row.n), 0),
      appointments: Object.values(appointmentCounts).reduce((sum, value) => sum + value, 0),
      appointmentsConfirmed: (appointmentCounts.confirmed ?? 0) + (appointmentCounts.completed ?? 0),
      approvalsDecided: (taskCounts.completed ?? 0) + (taskCounts.rejected ?? 0) + (taskCounts.failed ?? 0),
      approvalsWaiting: taskCounts.awaiting_approval ?? 0,
    },
    daily,
    replies,
    channels,
    leadStages: count<string>(leadStages, 'stage'),
    appointments: appointmentCounts,
    outbound: outboundRows.map((row) => ({ channel: row.channel, status: row.status, count: Number(row.n) })),
    unanswered: unanswered.filter((row) => row.question).map((row) => ({ conversationId: row.conversationId, at: row.at, question: row.question.slice(0, 300) })),
  };
}

export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;

const csvCell = (value: string | number) => {
  let text = String(value);
  // A cell that starts with = + - or @ could be run as a formula by a spreadsheet; a leading apostrophe stops that.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function analyticsCsv(data: Analytics): string {
  const rows: Array<Array<string | number>> = [['Date', 'Conversations', 'AI replies', 'Answered from knowledge', 'Leads']];
  for (const day of data.daily) rows.push([day.date, day.conversations, day.replies, day.answered, day.leads]);
  rows.push([], ['Questions without an answer'], ['When (UTC)', 'Question']);
  for (const item of data.unanswered) rows.push([new Date(item.at).toISOString(), item.question]);
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
