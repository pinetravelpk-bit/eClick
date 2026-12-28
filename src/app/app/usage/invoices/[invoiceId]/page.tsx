import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/print-button';
import { Badge } from '@/components/ui';
import { formatDay, formatMoney } from '@/lib/format';
import { requireSession } from '@/lib/page-session';
import { ApiError } from '@/server/errors';
import { planOf } from '@/server/plans';
import { getInvoice } from '@/server/platform';

export const metadata = { title: 'Invoice' };

export default async function InvoicePage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const session = await requireSession('usage:read');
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
          ← Usage &amp; plan
        </Link>
        <PrintButton />
      </div>
      <article className="rounded-[14px] border border-line bg-surface p-6 sm:p-10 print:border-0 print:p-0" data-invoice>
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-muted">Invoice</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{invoice.number}</h1>
            <p className="mt-1 text-sm text-muted">Issued {formatDay(invoice.createdAt)}</p>
          </div>
          <div className="text-right">
            {invoice.status === 'paid' ? <Badge tone="ok">Paid</Badge> : invoice.status === 'void' ? <Badge>Cancelled</Badge> : <Badge tone="warn">Unpaid</Badge>}
            {invoice.paidAt && (
              <p className="mt-1 text-xs text-muted">
                {formatDay(invoice.paidAt)} · {invoice.paymentMethod}
              </p>
            )}
          </div>
        </header>
        <div className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">From</p>
            <p className="mt-1 whitespace-pre-line text-sm">{invoice.issuer || 'The operator of this Workforce AI installation'}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">To</p>
            <p className="mt-1 text-sm font-medium">{invoice.organization}</p>
          </div>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-2 font-medium">Description</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-line-soft">
              <td className="py-3">
                Workforce AI — {planOf(invoice.plan).name} plan
                <span className="block text-xs text-muted">
                  {formatDay(invoice.periodStart)} – {formatDay(invoice.periodEnd)}
                </span>
                {invoice.note && <span className="block text-xs text-muted">{invoice.note}</span>}
              </td>
              <td className="py-3 text-right tabular-nums">{formatMoney(invoice.amountMinor, invoice.currency)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th className="py-3 text-left font-semibold">Total</th>
              <td className="py-3 text-right text-lg font-semibold tabular-nums">{formatMoney(invoice.amountMinor, invoice.currency)}</td>
            </tr>
          </tfoot>
        </table>
        {invoice.status === 'due' && (
          <section className="mt-6 rounded-xl bg-paper p-4">
            <h2 className="text-sm font-semibold">How to pay</h2>
            <p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{invoice.instructions || 'The platform operator has not published payment details here. Contact them to ask how to pay this invoice.'}</p>
            <p className="mt-2 text-xs text-muted">Quote the invoice number {invoice.number}. Payments are not taken inside the product; the operator marks the invoice as paid when the money arrives.</p>
          </section>
        )}
      </article>
    </div>
  );
}
