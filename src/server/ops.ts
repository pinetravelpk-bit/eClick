import { timingSafeEqual } from 'node:crypto';
import { config } from './config';
import { getPool } from './db/client';

/** Whether the database answers within two seconds. Never throws. */
async function databaseAnswers(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), 2000);
    });
    await Promise.race([getPool().query('select 1'), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * For load balancers and uptime checks: 200 while the app can reach its database, 503 otherwise.
 * It names the configured providers but holds nothing about any organization.
 */
export async function health(): Promise<Response> {
  const database = await databaseAnswers();
  const data = { ok: database, database: database ? 'ok' : 'unreachable', aiProvider: config.aiProvider, embeddings: config.embeddingsProvider, queue: config.queueMode };
  return new Response(JSON.stringify({ data }), { status: database ? 200 : 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** True when the request carries the configured metrics token. Compared in constant time. */
export function metricsAllowed(authorization: string | null): boolean {
  const expected = config.metricsToken;
  if (!expected) return false;
  const given = /^Bearer\s+(.+)$/i.exec(authorization ?? '')?.[1] ?? '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Sample = { name: string; help: string; type: 'gauge' | 'counter'; rows: Array<{ labels?: Record<string, string>; value: number }> };

const escapeLabel = (value: string) => value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

function render(samples: Sample[]): string {
  const lines: string[] = [];
  for (const sample of samples) {
    lines.push(`# HELP ${sample.name} ${sample.help}`, `# TYPE ${sample.name} ${sample.type}`);
    for (const row of sample.rows) {
      const labels = Object.entries(row.labels ?? {});
      const suffix = labels.length ? `{${labels.map(([key, value]) => `${key}="${escapeLabel(value)}"`).join(',')}}` : '';
      lines.push(`${sample.name}${suffix} ${row.value}`);
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * Installation-wide numbers in the Prometheus text format: totals only, never a name, a message or
 * anything else that belongs to one organization.
 */
export async function metricsText(): Promise<string> {
  const pool = getPool();
  const count = async (sql: string) => Number((await pool.query(sql)).rows[0]?.n ?? 0);
  const grouped = async (sql: string) => (await pool.query(sql)).rows.map((row: { k: string; n: string }) => ({ key: row.k, value: Number(row.n) }));
  const byLabel = (label: string, rows: Array<{ key: string; value: number }>) => rows.map((row) => ({ labels: { [label]: row.key }, value: row.value }));

  const [organizations, users, sessions, agents, knowledge, conversations, replies, tasks, leads, appointments, outbound, usage] = await Promise.all([
    grouped(`select case when suspended_at is null then 'active' else 'suspended' end as k, count(*) as n from organizations group by 1`),
    count('select count(*) as n from users'),
    count('select count(*) as n from sessions where expires_at > now()'),
    grouped('select status as k, count(*) as n from agents group by 1'),
    grouped('select status as k, count(*) as n from knowledge_sources group by 1'),
    grouped(`select channel as k, count(*) as n from conversations where created_at > now() - interval '24 hours' group by 1`),
    count(`select count(*) as n from messages where role = 'assistant' and created_at > now() - interval '24 hours'`),
    grouped('select status as k, count(*) as n from tasks group by 1'),
    count('select count(*) as n from leads'),
    grouped('select status as k, count(*) as n from appointments group by 1'),
    grouped(`select channel || ':' || status as k, count(*) as n from outbound_messages where created_at > now() - interval '24 hours' group by 1`),
    count(`select count(*) as n from usage_events where created_at >= date_trunc('month', now())`),
  ]);
  const memory = process.memoryUsage();

  return render([
    { name: 'workforce_up', help: 'The app answered and could query its database.', type: 'gauge', rows: [{ value: 1 }] },
    { name: 'workforce_process_uptime_seconds', help: 'Seconds since this app process started.', type: 'gauge', rows: [{ value: Math.round(process.uptime()) }] },
    { name: 'workforce_process_resident_memory_bytes', help: 'Resident memory of this app process.', type: 'gauge', rows: [{ value: memory.rss }] },
    { name: 'workforce_organizations', help: 'Organizations, by state.', type: 'gauge', rows: byLabel('state', organizations) },
    { name: 'workforce_users', help: 'User accounts.', type: 'gauge', rows: [{ value: users }] },
    { name: 'workforce_sessions_active', help: 'Sign-in sessions that have not expired.', type: 'gauge', rows: [{ value: sessions }] },
    { name: 'workforce_agents', help: 'AI employees, by status.', type: 'gauge', rows: byLabel('status', agents) },
    { name: 'workforce_knowledge_sources', help: 'Knowledge sources, by indexing status.', type: 'gauge', rows: byLabel('status', knowledge) },
    { name: 'workforce_conversations_24h', help: 'Conversations started in the last 24 hours, by channel.', type: 'gauge', rows: byLabel('channel', conversations) },
    { name: 'workforce_ai_replies_24h', help: 'Replies written by AI employees in the last 24 hours.', type: 'gauge', rows: [{ value: replies }] },
    { name: 'workforce_ai_requests_month', help: 'AI requests counted against plan limits this calendar month.', type: 'gauge', rows: [{ value: usage }] },
    { name: 'workforce_tasks', help: 'Approvals and tasks, by status.', type: 'gauge', rows: byLabel('status', tasks) },
    { name: 'workforce_leads', help: 'Leads.', type: 'gauge', rows: [{ value: leads }] },
    { name: 'workforce_appointments', help: 'Appointment requests, by status.', type: 'gauge', rows: byLabel('status', appointments) },
    {
      name: 'workforce_outbound_messages_24h',
      help: 'Messages handed to email, WhatsApp or SMS providers in the last 24 hours.',
      type: 'gauge',
      rows: outbound.map((row) => ({ labels: { channel: row.key.split(':')[0], status: row.key.split(':')[1] }, value: row.value })),
    },
  ]);
}
