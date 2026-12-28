import { ArrowRight, Bot, CalendarClock, Check, ClipboardCheck, Gauge, Handshake, ListChecks, MessagesSquare, UserRoundSearch, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { Ago, T } from '@/components/i18n';
import { Badge, buttonClass, Card, CardHeader } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { titleCase } from '@/lib/format';
import { can } from '@/server/auth/rbac';
import { overview } from '@/server/overview';
import { planOf } from '@/server/plans';

export const metadata = { title: 'Overview' };

// Audit details the server writes as fixed words (a role, a plan, a stage…), not names or other stored text.
const FIXED_DETAILS = new Set(['lead.created', 'lead.stage_changed', 'calendar.link_created', 'calendar.link_removed', 'organization.opening_hours_updated', 'member.removed', 'member.reset_link_created', 'member.deleted_own_account', 'invitation.created', 'invitation.accepted', 'billing.plan_simulated', 'billing.plan_requested']);

export default async function OverviewPage() {
  const session = await requireSession('org:read');
  const t = await getT();
  const data = await overview(session.orgId, { includeActivity: can(session.role, 'audit:read') });
  const plan = planOf(session.plan);
  const canBuild = can(session.role, 'agents:write');

  const steps = [
    { done: data.employees > 0, label: 'Create an AI employee from a template', href: '/app/marketplace', show: canBuild },
    { done: data.readySources > 0, label: 'Add approved knowledge', href: '/app/knowledge', show: can(session.role, 'knowledge:write') },
    { done: data.activeEmployees > 0, label: 'Test it in the sandbox, then activate it', href: '/app/employees', show: canBuild },
    { done: data.liveConversations > 0, label: 'Start a live conversation', href: '/app/conversations', show: can(session.role, 'conversations:write') },
  ].filter((step) => step.show);
  const doneCount = steps.filter((step) => step.done).length;
  const setupDone = doneCount === steps.length;

  const stats: Array<{ label: string; value: number; note: string; href: string; show: boolean; icon: LucideIcon; alert?: boolean }> = [
    { label: 'Active employees', value: data.activeEmployees, note: t('{used} of {limit} on {plan}', { used: data.employees, limit: plan.employees, plan: t(plan.name) }), href: '/app/employees', show: can(session.role, 'agents:read'), icon: Bot },
    { label: 'Live conversations', value: data.liveConversations, note: t('Last 30 days'), href: '/app/conversations', show: can(session.role, 'conversations:read'), icon: MessagesSquare },
    { label: 'With a person', value: data.handovers, note: t('Handed over, AI paused'), href: '/app/conversations', show: can(session.role, 'conversations:read'), icon: Handshake, alert: data.handovers > 0 },
    { label: 'Awaiting approval', value: data.awaitingApproval, note: t('Actions waiting for a decision'), href: '/app/tasks', show: can(session.role, 'tasks:read'), icon: ClipboardCheck, alert: data.awaitingApproval > 0 },
    { label: 'Leads', value: data.leads, note: t('Last 30 days'), href: '/app/leads', show: can(session.role, 'crm:read'), icon: UserRoundSearch },
    { label: 'Appointments requested', value: data.appointmentsRequested, note: t('{n} confirmed by a person', { n: data.appointmentsConfirmed }), href: '/app/appointments', show: can(session.role, 'appointments:read'), icon: CalendarClock },
    { label: 'Tasks completed', value: data.completedTasks, note: t('{n} failed · last 30 days', { n: data.failedTasks }), href: '/app/tasks', show: can(session.role, 'tasks:read'), icon: ListChecks },
    { label: 'AI requests', value: data.requestsThisMonth, note: t('of {n} this month', { n: plan.monthlyRequests.toLocaleString('en') }), href: '/app/usage', show: can(session.role, 'usage:read'), icon: Gauge },
  ].filter((stat) => stat.show);

  return (
    <>
      <header className="relative isolate mb-6 overflow-hidden rounded-2xl bg-ink px-6 py-7 text-white sm:px-8">
        <div className="bg-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div className="glow-brand absolute -right-32 -top-48 -z-10 h-[420px] w-[620px] blur-2xl" aria-hidden="true" />
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="min-w-0">
            <p className="font-mono text-[0.7rem] uppercase tracking-[0.12em] text-white/55">{session.orgName}</p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-3xl">{t('Hello, {name}', { name: session.userName.split(' ')[0] })}</h1>
            <p className="mt-1.5 text-[15px] text-white/65">{t('Live counts from your own records. Nothing here is estimated.')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canBuild && (
              <Link href="/app/marketplace" className="inline-flex h-10 items-center gap-2 rounded-lg bg-citrus px-4 text-sm font-semibold text-ink transition-colors hover:bg-[#e6fa6e]">
                {t('New AI employee')} <ArrowRight size={16} className="flip-rtl" aria-hidden="true" />
              </Link>
            )}
            {can(session.role, 'conversations:read') && (
              <Link href="/app/conversations" className="inline-flex h-10 items-center rounded-lg border border-white/20 bg-white/[0.06] px-4 text-sm font-medium text-white transition-colors hover:bg-white/10">
                {t('Open conversations')}
              </Link>
            )}
          </div>
        </div>
      </header>

      {!setupDone && steps.length > 0 && (
        <Card className="mb-6 overflow-hidden">
          <CardHeader title="Get your first employee working" description={t('{done} of {total} done', { done: doneCount, total: steps.length })} />
          <div className="h-1 bg-line-soft" aria-hidden="true">
            <div className="h-full bg-ok transition-[width]" style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }} />
          </div>
          <ol className="divide-y divide-line-soft">
            {steps.map((step, index) => (
              <li key={step.label} className="flex items-center gap-3 px-5 py-3">
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${step.done ? 'bg-ok text-white' : 'border border-line text-muted'}`} aria-hidden="true">
                  {step.done ? <Check size={14} strokeWidth={3} /> : index + 1}
                </span>
                <span className={`flex-1 text-sm ${step.done ? 'text-muted line-through' : 'font-medium'}`}>
                  <T>{step.label}</T>
                </span>
                {!step.done && (
                  <Link href={step.href} className={buttonClass('secondary', 'sm')}>
                    {t('Open')}
                  </Link>
                )}
                {step.done && <span className="sr-only">{t('Done')}</span>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <li key={stat.label}>
            <Link href={stat.href} className="card-lift flex h-full flex-col rounded-2xl border border-line bg-surface p-4" data-stat={stat.label}>
              <span className="flex items-start justify-between gap-2">
                <span className="text-sm text-muted">
                  <T>{stat.label}</T>
                </span>
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${stat.alert ? 'bg-warn-soft text-warn' : 'bg-brand-soft text-brand'}`}>
                  <stat.icon size={17} strokeWidth={1.8} aria-hidden="true" />
                </span>
              </span>
              <span className="mt-1 font-display text-3xl font-bold tracking-tight tabular-nums" data-stat-value>
                {stat.value.toLocaleString('en')}
              </span>
              <span className="mt-1 text-xs text-muted">{stat.note}</span>
            </Link>
          </li>
        ))}
      </ul>

      {can(session.role, 'audit:read') && (
        <Card className="mt-6">
          <CardHeader
            title="Recent activity"
            description="From the audit log"
            action={
              <Link href="/app/settings" className={buttonClass('ghost', 'sm')}>
                {t('Full log')}
              </Link>
            }
          />
          {data.activity.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">{t('No activity yet.')}</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {data.activity.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm">
                  <Badge tone={entry.actorType === 'agent' ? 'brand' : 'neutral'}>{entry.actorType === 'user' ? (entry.actorName ?? 'Member') : entry.actorType === 'agent' ? 'AI employee' : 'System'}</Badge>
                  <span className="font-medium">{t(titleCase(entry.action))}</span>
                  {entry.summary && <span className="text-muted">{FIXED_DETAILS.has(entry.action) ? t(entry.summary) : entry.summary}</span>}
                  <span className="ms-auto text-xs text-faint"><Ago value={entry.createdAt} /></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
