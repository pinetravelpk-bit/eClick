import { T } from '@/components/i18n';
import { ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand';
import { Notice } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { getPageSession } from '@/lib/page-session';
import { config } from '@/server/config';

export const metadata: Metadata = { title: { default: 'Platform administration', template: '%s · Platform administration' }, robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getPageSession();
  if (!session) redirect('/login');
  // The same answer a page that does not exist gives, so the admin area does not advertise itself.
  if (!session.platformAdmin) notFound();
  const needsTwoStep = config.isProduction && !session.twoFactor;
  const t = await getT();
  return (
    <div className="min-h-screen bg-paper">
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Logo href="/admin" inverted />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-citrus px-2.5 py-0.5 text-xs font-semibold text-ink">
            <ShieldCheck size={14} aria-hidden="true" /> {t('Platform administration')}
          </span>
          <nav aria-label={t('Platform administration')} className="flex flex-1 flex-wrap items-center gap-x-5 gap-y-1 text-sm font-medium text-white/75">
            <Link href="/admin" className="hover:text-white">
              <T>Organizations</T>
            </Link>
            <Link href="/admin/audit" className="hover:text-white">
              <T>Activity log</T>
            </Link>
            <Link href="/app" className="ms-auto hover:text-white">
              <T>Back to my workspace</T>
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {needsTwoStep ? (
          <Notice tone="warn" title="Switch on two-step sign-in first">
            {t('Platform administration can change every organization’s plan and suspend them, so it only opens for accounts with two-step sign-in.')}{' '}
            <Link href="/app/settings" className="font-medium underline">
              <T>Open sign-in security</T>
            </Link>
            {t('.')}
          </Notice>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
