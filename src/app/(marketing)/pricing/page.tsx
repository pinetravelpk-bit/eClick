import { Check, Cpu, CreditCard, MessageCircle, Server } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { buttonClass, Notice } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { config } from '@/server/config';
import { PLANS } from '@/server/plans';

export const metadata: Metadata = { title: 'Pricing', description: 'Plans for Workforce AI, and an honest list of what running it costs.' };

export default async function PricingPage() {
  const t = await getT();
  const included = [t('Knowledge base with cited answers'), t('Website chat, WhatsApp, email and SMS channels'), t('Leads, appointments and approvals'), t('Analytics, audit log and data export')];
  const costs = [
    { icon: Server, title: t('A server'), text: t('The app, its database and the built-in offline mode run on one ordinary server. This is the only cost you cannot avoid.') },
    { icon: Cpu, title: t('A local AI model — optional'), text: t('Generated answers use Ollama on your own machine. Small models run on a normal processor; larger ones want a graphics card.') },
    { icon: MessageCircle, title: t('Message providers — optional'), text: t('WhatsApp (Meta), SMS (Twilio) and your mail service charge their own fees for messages. Nothing is sent until you connect an account.') },
    { icon: CreditCard, title: t('Payments'), text: t('No card or wallet payment is taken inside the product, so there are no processing fees. Plans are invoiced by hand.') },
  ];
  return (
    <>
      <section className="relative isolate overflow-hidden bg-ink text-white">
        <div className="bg-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div className="glow-brand absolute -top-64 left-1/2 -z-10 h-[560px] w-[900px] -translate-x-1/2 blur-2xl" aria-hidden="true" />
        <div className="mx-auto max-w-6xl px-5 pb-28 pt-14 text-center lg:pt-20">
          <p className="font-mono text-[0.7rem] uppercase tracking-[0.12em] text-white/55">{t('Pricing')}</p>
          <h1 className="headline mx-auto mt-3 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">{t('Simple plans. Honest costs.')}</h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-white/70">{t('Every plan has the same features. Plans differ only in how many AI employees you can run and how many AI replies they can give each month.')}</p>
        </div>
      </section>

      <div className="mx-auto -mt-16 max-w-6xl px-5">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(PLANS).map(([id, plan]) => {
            const featured = id === 'professional';
            return (
              <li key={id} className={`relative flex flex-col rounded-2xl border bg-surface p-6 shadow-[var(--shadow-card)] ${featured ? 'border-brand ring-2 ring-brand/20' : 'border-line'}`}>
                {featured && <span className="absolute -top-3 start-6 rounded-full bg-brand px-3 py-0.5 text-xs font-semibold text-white">{t('Most teams start here')}</span>}
                <h2 className="text-lg font-semibold tracking-tight">{t(plan.name)}</h2>
                <p className="mt-3 flex items-baseline gap-1" dir="ltr">
                  <span className="font-display text-4xl font-bold tracking-tight">${plan.priceUsd.toLocaleString('en')}</span>
                  <span className="text-sm text-muted">{id === 'enterprise' ? '+' : ''} / {t('month')}</span>
                </p>
                <ul className="mt-5 flex-1 space-y-2.5 text-sm text-ink-soft">
                  <li className="flex gap-2">
                    <Check size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                    {plan.employees === 1 ? t('1 AI employee') : t('Up to {n} AI employees', { n: plan.employees })}
                  </li>
                  <li className="flex gap-2">
                    <Check size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                    {t('{n} AI replies a month', { n: plan.monthlyRequests.toLocaleString('en') })}
                  </li>
                  <li className="flex gap-2">
                    <Check size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                    {t('All features included')}
                  </li>
                </ul>
                <Link href="/register" className={`${buttonClass(featured ? 'primary' : 'secondary')} mt-6`}>
                  {t('Start with {plan}', { plan: t(plan.name) })}
                </Link>
              </li>
            );
          })}
        </ul>

        {config.billingMode === 'invoice' ? (
          <Notice tone="info" title="Plans are paid by invoice" className="mt-6">
            {t('No card or wallet payment is taken inside the product. You ask for a plan in the app, receive an invoice, and the plan is switched on when your payment arrives.')}
          </Notice>
        ) : (
          <Notice tone="info" title="Nothing is charged today" className="mt-6">
            {t('This installation lets you switch plans freely and collects no money. The prices above are list prices; the operator can switch to invoicing later.')}
          </Notice>
        )}

        <section className="mt-14 grid gap-8 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="included">
          <div>
            <h2 id="included" className="headline text-2xl font-bold tracking-tight sm:text-3xl">
              {t('Included in every plan')}
            </h2>
            <ul className="mt-5 space-y-3 text-[15px] text-ink-soft">
              {included.map((item) => (
                <li key={item} className="flex gap-2.5">
                  <Check size={18} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="headline text-2xl font-bold tracking-tight sm:text-3xl">{t('What running it actually costs')}</h2>
            <p className="mt-2 text-muted">{t('The software itself has no licence fee. These are the real costs, and none of them is switched on without your decision.')}</p>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {costs.map((cost) => (
                <li key={cost.title} className="rounded-2xl border border-line bg-surface p-5">
                  <cost.icon size={20} className="text-brand" strokeWidth={1.8} aria-hidden="true" />
                  <h3 className="mt-3 font-semibold tracking-tight">{cost.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{cost.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <div className="py-14" />
      </div>
    </>
  );
}
