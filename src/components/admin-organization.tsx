'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api-client';
import { formatDay, formatMoney } from '@/lib/format';
import { useAction } from '@/lib/use-action';
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, Select, Table, Textarea } from './ui';

type Plan = { name: string; priceUsd: number; employees: number; monthlyRequests: number };
type Organization = { id: string; name: string; plan: string; planStatus: string; paidUntil: string; requestedPlan: string; suspended: boolean; suspendedReason: string };
type Invoice = { id: string; number: string; plan: string; periodStart: string; periodEnd: string; amountMinor: number; currency: string; status: string; paidAt: string | null; paymentMethod: string; note: string; createdAt: string };

const STATUS_LABELS: Record<string, string> = { active: 'Active', past_due: 'Past due', cancelled: 'Cancelled' };

function nextMonth() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { periodStart: start.toISOString().slice(0, 10), periodEnd: end.toISOString().slice(0, 10) };
}

export function AdminOrganization({ organization, invoices, plans, hasPaymentInstructions }: { organization: Organization; invoices: Invoice[]; plans: Record<string, Plan>; hasPaymentInstructions: boolean }) {
  const router = useRouter();
  const { run, error, isPending } = useAction();
  const [done, setDone] = useState('');
  const [billing, setBilling] = useState({ plan: organization.plan, planStatus: organization.planStatus, paidUntil: organization.paidUntil });
  const [reason, setReason] = useState('');
  const [invoice, setInvoice] = useState({ plan: organization.requestedPlan || organization.plan, ...nextMonth(), amount: '', currency: 'PKR', note: '' });
  const [paying, setPaying] = useState<string | null>(null);
  const [payment, setPayment] = useState({ paymentMethod: 'Bank transfer', note: '' });

  async function act(key: string, message: string, call: () => Promise<unknown>) {
    setDone('');
    const ok = await run(key, () => call().then(() => true));
    if (ok) {
      setDone(message);
      router.refresh();
    }
    return ok;
  }

  const saveBilling = (event: FormEvent) => {
    event.preventDefault();
    return act('billing', 'Plan and payment status saved.', () => api('PATCH', `/admin/organizations/${organization.id}`, { plan: billing.plan, planStatus: billing.planStatus, paidUntil: billing.paidUntil || null }));
  };
  const suspend = async (event: FormEvent) => {
    event.preventDefault();
    if (!window.confirm(`Suspend ${organization.name}? Its members will not be able to use the product, its website chat stops and incoming WhatsApp messages are not answered.`)) return;
    if (await act('suspend', 'The organization is suspended.', () => api('POST', `/admin/organizations/${organization.id}/suspend`, { reason }))) setReason('');
  };
  const createInvoice = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await act('invoice', 'Invoice created. The organization can see it under Usage & plan.', () => api('POST', `/admin/organizations/${organization.id}/invoices`, { ...invoice, amount: Number(invoice.amount) }));
    if (ok) setInvoice({ ...invoice, amount: '', note: '' });
  };
  const markPaid = async (event: FormEvent) => {
    event.preventDefault();
    if (!paying) return;
    if (await act('paid', 'Payment recorded. The plan is active until the end of the invoice period.', () => api('POST', `/admin/invoices/${paying}/paid`, payment))) setPaying(null);
  };

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger" title={error} />}
      {done && <Notice tone="ok" title={done} />}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Plan and payment status" description={organization.requestedPlan ? `This organization asked for ${plans[organization.requestedPlan]?.name ?? organization.requestedPlan}.` : 'Changes apply immediately and are written to both audit logs.'} />
          <form onSubmit={saveBilling} className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Plan" className="sm:col-span-2">
              <Select value={billing.plan} onChange={(event) => setBilling({ ...billing, plan: event.target.value })}>
                {Object.entries(plans).map(([id, plan]) => (
                  <option key={id} value={id}>
                    {plan.name} — {plan.employees} AI employees, {plan.monthlyRequests.toLocaleString('en')} replies a month
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Payment status">
              <Select value={billing.planStatus} onChange={(event) => setBilling({ ...billing, planStatus: event.target.value })}>
                {Object.entries(STATUS_LABELS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Paid until" hint="Empty: no date.">
              <Input type="date" value={billing.paidUntil} onChange={(event) => setBilling({ ...billing, paidUntil: event.target.value })} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" busy={isPending('billing')}>
                Save plan
              </Button>
              <p className="mt-2 text-xs text-muted">“Past due” and “Cancelled” only show a notice to the organization. Nothing is switched off unless you suspend it.</p>
            </div>
          </form>
        </Card>

        <Card>
          <CardHeader title={organization.suspended ? 'Suspended' : 'Suspend'} description={organization.suspended ? 'Members can sign in but cannot use anything except exporting their data.' : 'Stops the product for this organization without deleting anything.'} />
          <div className="p-5">
            {organization.suspended ? (
              <>
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Reason shown to the organization: {organization.suspendedReason || '—'}</p>
                <Button className="mt-4" busy={isPending('reactivate')} onClick={() => act('reactivate', 'The organization is active again.', () => api('POST', `/admin/organizations/${organization.id}/reactivate`, {}))}>
                  Reactivate
                </Button>
              </>
            ) : (
              <form onSubmit={suspend} className="space-y-3">
                <Field label="Reason" hint="The organization’s members see this text.">
                  <Textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required minLength={3} />
                </Field>
                <Button type="submit" variant="danger" busy={isPending('suspend')} disabled={reason.trim().length < 3}>
                  Suspend organization
                </Button>
              </form>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Invoices" description="No payment is taken inside the product. You send the invoice, receive the money by bank transfer or wallet, and record it here." />
        {!hasPaymentInstructions && (
          <div className="px-5 pt-4">
            <Notice tone="warn" title="Invoices do not say how to pay yet">
              Set BILLING_INSTRUCTIONS (and BILLING_ISSUER) on the server so that every invoice shows your bank or wallet details.
            </Notice>
          </div>
        )}
        <form onSubmit={createInvoice} className="grid gap-4 border-b border-line-soft p-5 sm:grid-cols-2 lg:grid-cols-6">
          <Field label="For plan" className="lg:col-span-2">
            <Select value={invoice.plan} onChange={(event) => setInvoice({ ...invoice, plan: event.target.value })}>
              {Object.entries(plans).map(([id, plan]) => (
                <option key={id} value={id}>
                  {plan.name} (list price ${plan.priceUsd}/month)
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Period from">
            <Input type="date" value={invoice.periodStart} onChange={(event) => setInvoice({ ...invoice, periodStart: event.target.value })} required />
          </Field>
          <Field label="Period to">
            <Input type="date" value={invoice.periodEnd} onChange={(event) => setInvoice({ ...invoice, periodEnd: event.target.value })} required />
          </Field>
          <Field label="Amount">
            <Input type="number" inputMode="decimal" min="0.01" step="0.01" value={invoice.amount} onChange={(event) => setInvoice({ ...invoice, amount: event.target.value })} required />
          </Field>
          <Field label="Currency">
            <Select value={invoice.currency} onChange={(event) => setInvoice({ ...invoice, currency: event.target.value })}>
              <option value="PKR">PKR</option>
              <option value="USD">USD</option>
            </Select>
          </Field>
          <Field label="Note on the invoice (optional)" className="sm:col-span-2 lg:col-span-4">
            <Input value={invoice.note} onChange={(event) => setInvoice({ ...invoice, note: event.target.value })} maxLength={500} />
          </Field>
          <div className="flex items-end sm:col-span-2">
            <Button type="submit" busy={isPending('invoice')} disabled={!Number(invoice.amount)}>
              Create invoice
            </Button>
          </div>
        </form>
        {invoices.length === 0 ? (
          <EmptyState title="No invoices yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Plan and period</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invoices.map((item) => (
                <tr key={item.id} data-invoice={item.number}>
                  <td className="whitespace-nowrap font-medium">{item.number}</td>
                  <td className="text-sm">
                    {plans[item.plan]?.name ?? item.plan}
                    <span className="block text-xs text-muted">
                      {formatDay(item.periodStart)} – {formatDay(item.periodEnd)}
                    </span>
                    {item.note && <span className="block text-xs text-muted">{item.note}</span>}
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(item.amountMinor, item.currency)}</td>
                  <td className="text-sm">
                    {item.status === 'paid' ? <Badge tone="ok">Paid</Badge> : item.status === 'void' ? <Badge>Cancelled</Badge> : <Badge tone="warn">Unpaid</Badge>}
                    {item.paidAt && (
                      <span className="mt-1 block text-xs text-muted">
                        {formatDay(item.paidAt)} · {item.paymentMethod}
                      </span>
                    )}
                  </td>
                  <td className="text-right">
                    {item.status === 'due' && (
                      <span className="inline-flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setPaying(paying === item.id ? null : item.id)} aria-expanded={paying === item.id}>
                          Record payment
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          busy={isPending(`void-${item.id}`)}
                          onClick={() => window.confirm(`Cancel invoice ${item.number}?`) && act(`void-${item.id}`, 'Invoice cancelled.', () => api('POST', `/admin/invoices/${item.id}/void`, {}))}
                        >
                          Cancel
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {paying && (
          <form onSubmit={markPaid} className="grid gap-4 border-t border-line-soft bg-paper/50 p-5 sm:grid-cols-[1fr_1fr_auto]" data-payment-form>
            <Field label="How was it paid?">
              <Input value={payment.paymentMethod} onChange={(event) => setPayment({ ...payment, paymentMethod: event.target.value })} required maxLength={100} placeholder="Bank transfer, JazzCash, cash…" />
            </Field>
            <Field label="Reference or note (optional)">
              <Input value={payment.note} onChange={(event) => setPayment({ ...payment, note: event.target.value })} maxLength={500} />
            </Field>
            <div className="flex items-end">
              <Button type="submit" busy={isPending('paid')}>
                Mark {invoices.find((item) => item.id === paying)?.number} as paid
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
