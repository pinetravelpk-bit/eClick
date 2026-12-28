import { T } from '@/components/i18n';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { DailyColumns, RankedBars } from '@/components/charts';
import { buttonClass, Card, CardHeader, cx, EmptyState, PageHeader, Table } from '@/components/ui';
import { formatDateTime, titleCase } from '@/lib/format';
import { getLocale, getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { ANALYTICS_RANGES, getAnalytics, REPLY_KIND_LABELS, REPLY_KINDS, type AnalyticsRange } from '@/server/analytics';
import { APPOINTMENT_STATUSES } from '@/server/appointments';
import { LEAD_STAGES } from '@/server/crm';

export const metadata = { title: 'Analytics' };

const CHANNEL_LABELS: Record<string, string> = { widget: 'Website chat', whatsapp: 'WhatsApp', internal: 'Started by your team' };
const REPLY_NOTES: Partial<Record<(typeof REPLY_KINDS)[number], string>> = {
  no_answer: 'The employee said it did not have the information. See the questions below.',
  action: 'For example a lead, an appointment request or a handover.',
  safety: 'A fixed reply instead of a model answer that broke a rule.',
  unavailable: 'The local model did not respond.',
};

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const session = await requireSession('analytics:read');
  const requested = Number((await searchParams).days);
  const days = ((ANALYTICS_RANGES as readonly number[]).includes(requested) ? requested : 30) as AnalyticsRange;
  const data = await getAnalytics(session.orgId, session.timezone, days);
  const { totals } = data;
  const t = await getT();
  const locale = await getLocale();

  const tiles: Array<{ label: string; value: string; note: string }> = [
    { label: 'Conversations', value: totals.conversations.toLocaleString('en'), note: t('With customers; sandbox tests are not counted') },
    { label: 'AI replies', value: totals.replies.toLocaleString('en'), note: t('Sent by AI employees') },
    { label: 'Answered from knowledge', value: totals.answerRate === null ? '—' : `${totals.answerRate}%`, note: totals.questions ? t('of {n} replies to questions', { n: totals.questions.toLocaleString('en') }) : t('No questions yet') },
    { label: 'Reached a person', value: totals.handovers.toLocaleString('en'), note: t('Handed over or taken over') },
    { label: 'Leads', value: totals.leads.toLocaleString('en'), note: t('Contact details captured') },
    { label: 'Appointments', value: totals.appointments.toLocaleString('en'), note: t('{n} confirmed by a person', { n: totals.appointmentsConfirmed.toLocaleString('en') }) },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Organization"
        title="Analytics"
        description={t('Counted from your own records for the last {days} days ({timezone} days). Nothing is estimated.', { days, timezone: session.timezone })}
        action={
          <a href={`/api/v1/analytics/export?days=${days}`} className={buttonClass('secondary', 'sm')} download>
            <Download size={15} aria-hidden="true" /> {t('Download CSV')}
          </a>
        }
      />
      <nav aria-label={t('Period')} className="mb-5 inline-flex rounded-lg border border-line bg-surface p-0.5 text-sm">
        {ANALYTICS_RANGES.map((range) => (
          <Link key={range} href={`/app/analytics?days=${range}`} aria-current={range === days ? 'page' : undefined} className={cx('rounded-md px-3 py-1.5 font-medium', range === days ? 'bg-ink text-white' : 'text-muted hover:text-ink')}>
            {t('{n} days', { n: range })}
          </Link>
        ))}
      </nav>

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => (
          <li key={tile.label} className="rounded-[14px] border border-line bg-surface p-4" data-stat={tile.label}>
            <p className="text-sm text-muted">{t(tile.label)}</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums" data-stat-value>{tile.value}</p>
            <p className="mt-1 text-xs text-muted">{tile.note}</p>
          </li>
        ))}
      </ul>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader title="Conversations per day" description="New conversations with customers" />
          <div className="p-5 pb-3">
            <DailyColumns label="Conversations per day" unit={['conversation', 'conversations']} data={data.daily.map((day) => ({ date: day.date, value: day.conversations }))} />
          </div>
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Leads per day" description="People who left contact details" />
          <div className="p-5 pb-3">
            <DailyColumns label="Leads per day" unit={['lead', 'leads']} data={data.daily.map((day) => ({ date: day.date, value: day.leads }))} />
          </div>
        </Card>

        <Card>
          <CardHeader title="How the AI employees replied" description="Each reply is counted once" />
          <RankedBars empty="No AI replies in this period." rows={REPLY_KINDS.map((kind) => ({ label: REPLY_KIND_LABELS[kind], value: data.replies[kind], note: REPLY_NOTES[kind] }))} />
        </Card>
        <Card>
          <CardHeader title="Where conversations started" />
          <RankedBars empty="No conversations in this period." rows={Object.entries(CHANNEL_LABELS).map(([channel, label]) => ({ label, value: data.channels[channel] ?? 0 }))} />
        </Card>
        <Card>
          <CardHeader title="Leads by stage" description="Leads created in this period, by where they are now" />
          <RankedBars empty="No leads in this period." rows={LEAD_STAGES.map((stage) => ({ label: titleCase(stage), value: data.leadStages[stage] ?? 0 }))} />
        </Card>
        <Card>
          <CardHeader title="Appointments by status" description="Requested in this period" />
          <RankedBars empty="No appointment requests in this period." rows={APPOINTMENT_STATUSES.map((status) => ({ label: titleCase(status), value: data.appointments[status] ?? 0 }))} />
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Questions without an answer" description="What customers asked when the employee had nothing to answer from. Adding this to your knowledge is the fastest way to improve answers." />
        {data.unanswered.length === 0 ? (
          <EmptyState title="Nothing unanswered in this period" />
        ) : (
          <ul className="divide-y divide-line-soft">
            {data.unanswered.map((item, index) => (
              <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 basis-64">“{item.question}”</span>
                <Link href={`/app/conversations/${item.conversationId}`} className="shrink-0 text-xs font-medium text-brand hover:underline">
                  {formatDateTime(item.at, session.timezone, locale)} · {t('open conversation')}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {data.outbound.length > 0 && (
        <Card className="mt-5">
          <CardHeader title="Messages sent to customers" description="By channel, as accepted or refused by the provider" />
          <Table>
            <thead>
              <tr>
                <th><T>Channel</T></th>
                <th><T>Result</T></th>
                <th className="text-end"><T>Messages</T></th>
              </tr>
            </thead>
            <tbody>
              {data.outbound.map((row) => (
                <tr key={`${row.channel}-${row.status}`}>
                  <td>{t({ email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' }[row.channel] ?? titleCase(row.channel))}</td>
                  <td>{row.status === 'sent' ? t('Accepted by the provider') : t('Failed')}</td>
                  <td className="text-end tabular-nums">{row.count.toLocaleString('en')}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <details className="mt-5 rounded-[14px] border border-line bg-surface">
        <summary className="cursor-pointer px-5 py-3 text-sm font-medium"><T>Show the daily numbers as a table</T></summary>
        <Table>
          <thead>
            <tr>
              <th><T>Date</T></th>
              <th className="text-end"><T>Conversations</T></th>
              <th className="text-end"><T>AI replies</T></th>
              <th className="text-end"><T>Answered from knowledge</T></th>
              <th className="text-end"><T>Leads</T></th>
            </tr>
          </thead>
          <tbody>
            {[...data.daily].reverse().map((day) => (
              <tr key={day.date}>
                <td className="whitespace-nowrap">{day.date}</td>
                <td className="text-end tabular-nums">{day.conversations}</td>
                <td className="text-end tabular-nums">{day.replies}</td>
                <td className="text-end tabular-nums">{day.answered}</td>
                <td className="text-end tabular-nums">{day.leads}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </details>
    </>
  );
}
