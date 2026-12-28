import { describe, expect, it } from 'vitest';
import { analyticsCsv, getAnalytics, replyKind } from '../src/server/analytics';
import { niceMax } from '../src/components/charts';
import { activeAgent, inviteMember, newTenant } from './helpers';

async function busyTenant(name: string) {
  const tenant = await newTenant(name);
  await tenant.client.post('/knowledge/sources', { title: 'Guest info', content: 'Breakfast is served from 7:00 to 10:30 in the garden room.', visibility: 'public' });
  const agentId = await activeAgent(tenant.client, { capture_lead: { enabled: true, approval: 'auto' }, request_handover: { enabled: true, approval: 'auto' } });
  return { ...tenant, agentId };
}

describe('analytics', () => {
  it('counts conversations, replies, answers, handovers and leads from real records', async () => {
    const { client, agentId } = await busyTenant('Analytics Org');
    const empty = (await client.get('/analytics')).data;
    expect(empty.totals).toMatchObject({ conversations: 0, replies: 0, answerRate: null, handovers: 0, leads: 0 });
    expect(empty.daily).toHaveLength(30);

    const first = await client.post(`/agents/${agentId}/chat`, { message: 'When is breakfast served?' });
    expect(first.status).toBe(200);
    await client.post(`/agents/${agentId}/chat`, { message: 'Do you have a helicopter pad on the roof?', conversationId: first.data.conversationId });
    await client.post(`/agents/${agentId}/chat`, { message: 'My name is Hamza and my email is hamza@customer.test, I need two rooms in March' });
    await client.post(`/agents/${agentId}/chat`, { message: 'I want to talk to a person please' });
    // Sandbox tests in the builder are not customers and must not be counted.
    await client.post(`/agents/${agentId}/test`, { message: 'When is breakfast served?' });
    await client.post(`/agents/${agentId}/test`, { message: 'I want to talk to a person please' });

    const data = (await client.get('/analytics?days=7')).data;
    expect(data.days).toBe(7);
    expect(data.daily).toHaveLength(7);
    expect(data.totals.conversations).toBe(3);
    expect(data.totals.replies).toBe(4);
    expect(data.replies.answered).toBe(1);
    expect(data.replies.no_answer).toBe(1);
    expect(data.replies.action).toBe(2);
    expect(data.totals.answerRate).toBe(50);
    expect(data.totals.handovers).toBe(1);
    expect(data.totals.leads).toBe(1);
    expect(data.channels).toEqual({ internal: 3 });
    expect(data.leadStages).toEqual({ new: 1 });
    // Everything happened today (in the organization's timezone), which is the last bucket.
    const today = data.daily[data.daily.length - 1];
    expect(today).toMatchObject({ conversations: 3, replies: 4, answered: 1, leads: 1 });
    expect(data.daily.slice(0, -1).every((day: { conversations: number }) => day.conversations === 0)).toBe(true);
    expect(today.date).toBe(data.to);
    // The question nobody could answer is listed so that knowledge can be added.
    expect(data.unanswered).toHaveLength(1);
    expect(data.unanswered[0].question).toBe('Do you have a helicopter pad on the roof?');
    expect(data.unanswered[0].conversationId).toBe(first.data.conversationId);
  });

  it('buckets by the organization’s own calendar day', async () => {
    const { client, agentId } = await busyTenant('Zone Org');
    await client.post(`/agents/${agentId}/chat`, { message: 'When is breakfast served?' });
    const orgId = (await client.get('/organizations/current')).data.id as string;
    // Seen from a date line far ahead, "now" is already tomorrow there, so today's conversation is yesterday's bucket.
    const now = new Date();
    const ahead = await getAnalytics(orgId, 'Pacific/Kiritimati', 7, now);
    const behind = await getAnalytics(orgId, 'Pacific/Pago_Pago', 7, now);
    const bucket = (data: typeof ahead) => data.daily.find((day) => day.conversations === 1)?.date;
    expect(ahead.totals.conversations).toBe(1);
    expect(behind.totals.conversations).toBe(1);
    // UTC+14 and UTC-11 are 25 hours apart: the same moment always falls on different calendar days.
    expect(bucket(ahead)).not.toBe(bucket(behind));
    expect(new Date(`${bucket(ahead)}T00:00:00Z`).getTime() - new Date(`${bucket(behind)}T00:00:00Z`).getTime()).toBeGreaterThanOrEqual(86_400_000);
  });

  it('is limited to the organization and to roles that may read analytics', async () => {
    const a = await busyTenant('Analytics A');
    const b = await newTenant('Analytics B');
    await a.client.post(`/agents/${a.agentId}/chat`, { message: 'When is breakfast served?' });
    expect((await b.client.get('/analytics')).data.totals.conversations).toBe(0);
    expect((await (await inviteMember(a.client, 'analyst')).client.get('/analytics')).status).toBe(200);
    expect((await (await inviteMember(a.client, 'billing')).client.get('/analytics')).status).toBe(403);
    expect((await (await inviteMember(a.client, 'billing')).client.get('/analytics/export')).status).toBe(403);
    // An unknown period falls back to 30 days instead of running an arbitrary range.
    expect((await a.client.get('/analytics?days=100000')).data.days).toBe(30);
  });

  it('exports the daily numbers as CSV, safely', async () => {
    const { client, agentId } = await busyTenant('Export Org');
    await client.post(`/agents/${agentId}/chat`, { message: '=HYPERLINK("http://evil.test","click") what, is "this"?' });
    const response = await client.get('/analytics/export?days=7');
    expect(response.status).toBe(200);
    expect(response.raw.headers.get('content-type')).toContain('text/csv');
    expect(response.raw.headers.get('content-disposition')).toMatch(/attachment; filename="analytics-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv"/);
    const lines = (await response.raw.text()).split('\r\n');
    expect(lines[0]).toBe('Date,Conversations,AI replies,Answered from knowledge,Leads');
    expect(lines.slice(1, 8).every((line) => /^\d{4}-\d\d-\d\d,\d+,\d+,\d+,\d+$/.test(line))).toBe(true);
    expect(lines[7]).toMatch(/,1,1,0,0$/);
    // A question that starts like a formula is neutralised and quoted.
    const question = lines.find((line) => line.includes('HYPERLINK'));
    expect(question).toMatch(/,"'=HYPERLINK\(""http:\/\/evil\.test"",""click""\) what, is ""this""\?"$/);
  });

  it('classifies replies and picks clean axis tops', () => {
    expect(replyKind('offline', true)).toBe('answered');
    expect(replyKind('ollama', true)).toBe('answered');
    expect(replyKind('offline', false)).toBe('no_answer');
    expect(replyKind('no_match', false)).toBe('no_answer');
    expect(replyKind('action', false)).toBe('action');
    expect(replyKind('guard', false)).toBe('safety');
    expect(replyKind('unavailable', false)).toBe('unavailable');
    expect([0, 3, 4, 5, 7, 11, 37, 50, 51, 180, 999].map(niceMax)).toEqual([4, 4, 4, 5, 10, 20, 40, 50, 100, 200, 1000]);
    expect(analyticsCsv({ daily: [{ date: '2026-01-01', conversations: 1, replies: 2, answered: 1, leads: 0 }], unanswered: [] } as never)).toBe(
      'Date,Conversations,AI replies,Answered from knowledge,Leads\r\n2026-01-01,1,2,1,0\r\n\r\nQuestions without an answer\r\nWhen (UTC),Question\r\n',
    );
  });
});
