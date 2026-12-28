'use client';

import { Languages } from 'lucide-react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { LOCALE_NAMES, LOCALES, translator, type Locale, type Translate } from '@/lib/i18n';
import { cx } from './ui';

const LocaleContext = createContext<Locale>('en');

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export const useLocale = () => useContext(LocaleContext);

export function useT(): Translate {
  const locale = useContext(LocaleContext);
  return useMemo(() => translator(locale), [locale]);
}

/** Switches the interface language. The choice is kept in a cookie and, when signed in, on the account. */
export function LanguageSwitch({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  const locale = useLocale();
  async function choose(next: Locale) {
    if (next === locale) return;
    await fetch('/api/v1/locale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: next }), credentials: 'same-origin' }).catch(() => {});
    window.location.reload();
  }
  return (
    <div className={cx('inline-flex items-center gap-1 rounded-full p-0.5 text-xs font-medium', tone === 'dark' ? 'bg-white/10 text-white/70' : 'border border-line bg-surface text-muted', className)} role="group" aria-label="Language">
      <Languages size={14} className="mx-1.5 shrink-0 opacity-70" aria-hidden="true" />
      {LOCALES.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => choose(item)}
          aria-pressed={item === locale}
          lang={item}
          className={cx(
            'rounded-full px-2.5 py-1 transition-colors',
            item === locale ? (tone === 'dark' ? 'bg-white text-ink' : 'bg-ink text-white') : tone === 'dark' ? 'hover:text-white' : 'hover:text-ink',
          )}
        >
          {LOCALE_NAMES[item]}
        </button>
      ))}
    </div>
  );
}
