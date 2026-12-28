import { T } from '@/components/i18n';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/print-button';
import { Badge } from '@/components/ui';
import { formatDay, formatMoney } from '@/lib/format';
import { getLocale, getT } from '@/lib/i18n-server';
import { requireSession } from '@/lib/page-session';
import { ApiError } from '@/server/errors';
import { planOf } from '@/server/plans';
import { getInvoice } from '@/server/platform';

export const metadata = { title: 'Invoice' };

export default async function InvoicePage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const session = await requireSession('usage:read');
  const t = await getT();
  const locale = await getLocale();
  const { invoiceId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) notFound();
  const invoice = await getInvoice(session.orgId, invoiceId).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/app/usage" className="text-sm font-medium text-brand hover:underline">
          {t('← Usage & plan')}
        </Link>
        <PrintButton />
      </div>
      <article className="rounded-[14px] border border-line bg-surface p-6 sm:p-10 print:border-0 print:p-0" data-invoice>
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted"><T>Invoice</T></p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{invoice.number}</h1>
            <p className="mt-1 text-sm text-muted">{t('Issued {date}', { date: formatDay(invoice.createdAt, locale) })}</p>
          </div>
          <div className="text-end">
            {invoice.status === 'paid' ? <Badge tone="ok"><T>Paid</T></Badge> : invoice.status === 'void' ? <Badge><T>Cancelled</T></Badge> : <Badge tone="warn"><T>Unpaid</T></Badge>}
            {invoice.paidAt && (
              <p className="mt-1 text-xs text-muted">
                {formatDay(invoice.paidAt, locale)} · {invoice.paymentMethod}
              </p>
            )}
          </div>
        </header>
        <div className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted"><T>From</T></p>
            <p className="mt-1 whitespace-pre-line text-sm">{invoice.issuer || t('The operator of this Workforce AI installation')}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted"><T>To</T></p>
            <p className="mt-1 text-sm font-medium">{invoice.organization}</p>
          </div>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-line text-start text-xs uppercase tracking-wide text-muted">
              <th className="py-2 font-medium"><T>Description</T></th>
              <th className="py-2 text-end font-medium"><T>Amount</T></th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-line-soft">
              <td className="py-3">
                {t('Workforce AI — {plan} plan', { plan: t(planOf(invoice.plan).name) })}
                <span className="block text-xs text-muted">
                  {formatDay(invoice.periodStart, locale)} – {formatDay(invoice.periodEnd, locale)}
                </span>
                {invoice.note && <span className="block text-xs text-muted">{invoice.note}</span>}
              </td>
              <td className="py-3 text-end tabular-nums">{formatMoney(invoice.amountMinor, invoice.currency)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th className="py-3 text-start font-semibold"><T>Total</T></th>
              <td className="py-3 text-end text-lg font-semibold tabular-nums">{formatMoney(invoice.amountMinor, invoice.currency)}</td>
            </tr>
          </tfoot>
        </table>
        {invoice.status === 'due' && (
          <section className="mt-6 rounded-xl bg-paper p-4">
            <h2 className="text-sm font-semibold"><T>How to pay</T></h2>
            <p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{invoice.instructions || t('The platform operator has not published payment details here. Contact them to ask how to pay this invoice.')}</p>
            <p className="mt-2 text-xs text-muted">{t('Quote the invoice number {number}. Payments are not taken inside the product; the operator marks the invoice as paid when the money arrives.', { number: invoice.number })}</p>
          </section>
        )}
      </article>
    </div>
  );
}
