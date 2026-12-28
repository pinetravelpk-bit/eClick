'use client';

import { Languages } from 'lucide-react';
import { Children, cloneElement, createContext, isValidElement, useContext, useMemo, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { timeAgo } from '@/lib/format';
import { LOCALE_NAMES, LOCALES, translate, translator, type Locale, type Translate, type Vars } from '@/lib/i18n';

const LocaleContext = createContext<Locale>('en');
const join = (...parts: Array<string | false | undefined>) => parts.filter(Boolean).join(' ');

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export const useLocale = () => useContext(LocaleContext);

export function useT(): Translate {
  const locale = useContext(LocaleContext);
  return useMemo(() => translator(locale), [locale]);
}

/**
 * Shows a phrase in the visitor's language. It works inside server and client components alike, which
 * is why the shared interface pieces (buttons, headers, field labels…) use it for any plain-text they
 * are given. A phrase with no translation is shown as written.
 */
export function T({ children, vars }: { children: string; vars?: Vars }) {
  return translate(useContext(LocaleContext), children, vars);
}

/** A time such as "5 min ago", in the visitor's language. */
export function Ago({ value }: { value: string | Date }) {
  return timeAgo(value, Date.now(), useContext(LocaleContext));
}

/** The words a control carries in attributes (placeholder, accessible name, tooltip), in the visitor's language. */
function useWords<P extends { placeholder?: string; 'aria-label'?: string; title?: string }>(props: P): P {
  const t = useT();
  const next = { ...props };
  if (typeof props.placeholder === 'string') next.placeholder = t(props.placeholder);
  if (typeof props['aria-label'] === 'string') next['aria-label'] = t(props['aria-label']);
  if (typeof props.title === 'string') next.title = t(props.title);
  return next;
}

export function TInput(props: ComponentProps<'input'>) {
  return <input {...useWords(props)} />;
}

export function TTextarea(props: ComponentProps<'textarea'>) {
  return <textarea {...useWords(props)} />;
}

/** A select whose plain-text options are shown in the visitor's language. Their values are untouched. */
export function TSelect({ children, ...rest }: ComponentProps<'select'>) {
  const t = useT();
  const option = (child: ReactNode): ReactNode => {
    if (!isValidElement(child)) return child;
    const element = child as ReactElement<{ children?: ReactNode; label?: string }>;
    if (element.type === 'option' && typeof element.props.children === 'string') return cloneElement(element, {}, t(element.props.children));
    if (element.type === 'optgroup') return cloneElement(element, { label: element.props.label ? t(element.props.label) : undefined }, Children.map(element.props.children, option));
    return child;
  };
  return <select {...useWords(rest)}>{Children.map(children, option)}</select>;
}

/**
 * A wide table's sideways scroller. It takes keyboard focus so that someone without a mouse can scroll
 * it with the arrow keys, and it is named so a screen reader says what was focused.
 */
export function TableScroll({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    // "relative" keeps visually-hidden labels inside cells clipped by this scroller; without it they
    // are positioned against the page and make the whole page scroll sideways on a phone.
    <div className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" tabIndex={0} role="region" aria-label={t('Table')}>
      {children}
    </div>
  );
}

/** Switches the interface language. The choice is kept in a cookie and, when signed in, on the account. */
export function LanguageSwitch({ tone = 'light', className, compact = false }: { tone?: 'light' | 'dark'; className?: string; compact?: boolean }) {
  const locale = useLocale();
  async function choose(next: Locale) {
    if (next === locale) return;
    await fetch('/api/v1/locale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: next }), credentials: 'same-origin' }).catch(() => {});
    window.location.reload();
  }
  return (
    <div className={join('inline-flex items-center gap-0.5 rounded-full p-0.5 text-xs font-medium', tone === 'dark' ? 'bg-white/10 text-white/70' : 'border border-line bg-surface text-muted', className)} role="group" aria-label={translate(locale, 'Language')}>
      {!compact && <Languages size={14} className="mx-1.5 shrink-0 opacity-70" aria-hidden="true" />}
      {LOCALES.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => choose(item)}
          aria-pressed={item === locale}
          lang={item}
          className={join(
            'rounded-full py-1 leading-none transition-colors',
            compact ? 'px-2' : 'px-2.5',
            item === locale ? (tone === 'dark' ? 'bg-white text-ink' : 'bg-ink text-white') : tone === 'dark' ? 'hover:text-white' : 'hover:text-ink',
          )}
        >
          {LOCALE_NAMES[item]}
        </button>
      ))}
    </div>
  );
}
