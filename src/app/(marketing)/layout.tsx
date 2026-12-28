import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand';
import { LanguageSwitch } from '@/components/i18n';
import { buttonClass } from '@/components/ui';
import { getT } from '@/lib/i18n-server';

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const t = await getT();
  const links = [
    { href: '/#how', label: t('How it works') },
    { href: '/ai-employees', label: t('AI employees') },
    { href: '/pricing', label: t('Pricing') },
  ];
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-white">
        {t('Skip to content')}
      </a>
      <header className="sticky top-0 z-40 border-b border-line/80 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-5">
          <div className="flex items-center gap-8">
            <Logo />
            <nav aria-label={t('Main')} className="hidden items-center gap-1 md:flex">
              {links.map((link) => (
                <Link key={link.href} href={link.href} className="rounded-lg px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink">
                  {link.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Wrapped, not classed: the switch sets its own display, which would win over "hidden". */}
            <span className="hidden sm:inline-flex"><LanguageSwitch /></span>
            <span className="inline-flex sm:hidden"><LanguageSwitch compact /></span>
            <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink">
              {t('Sign in')}
            </Link>
            <span className="hidden sm:inline-flex">
              <Link href="/register" className={buttonClass('dark', 'md')}>
                {t('Create workspace')}
              </Link>
            </span>
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="bg-ink text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1.2fr]">
          <div>
            <Logo inverted />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/65">
              {t('Role-based AI employees that answer from your approved knowledge and ask a person before anything sensitive happens. An eClick.pk product.')}
            </p>
            <LanguageSwitch tone="dark" className="mt-5" />
          </div>
          <nav aria-label={t('Product')} className="text-sm">
            <p className="mb-3 font-semibold text-white">{t('Product')}</p>
            <ul className="space-y-2.5 text-white/65">
              <li><Link className="hover:text-citrus" href="/#how">{t('How it works')}</Link></li>
              <li><Link className="hover:text-citrus" href="/ai-employees">{t('AI employees')}</Link></li>
              <li><Link className="hover:text-citrus" href="/pricing">{t('Pricing')}</Link></li>
              <li><Link className="hover:text-citrus" href="/#status">{t('What works today')}</Link></li>
            </ul>
          </nav>
          <nav aria-label={t('Account')} className="text-sm">
            <p className="mb-3 font-semibold text-white">{t('Account')}</p>
            <ul className="space-y-2.5 text-white/65">
              <li><Link className="hover:text-citrus" href="/register">{t('Create workspace')}</Link></li>
              <li><Link className="hover:text-citrus" href="/login">{t('Sign in')}</Link></li>
              <li><Link className="hover:text-citrus" href="/forgot-password">{t('Forgot password')}</Link></li>
            </ul>
          </nav>
          <div className="text-sm">
            <p className="mb-3 font-semibold text-white">{t('Good to know')}</p>
            <p className="leading-relaxed text-white/65">
              {t('WhatsApp, SMS and email use your own provider accounts, and those providers charge their own fees. Voice calls and online payments are not built.')}
            </p>
          </div>
        </div>
        <div className="border-t border-white/10">
          <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-white/60">{t('Workforce AI · an eClick.pk product')}</p>
        </div>
      </footer>
    </div>
  );
}
