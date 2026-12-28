import { UR } from './i18n-ur';

/** Interface languages. Urdu is written right to left. */
export const LOCALES = ['en', 'ur'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = 'wf_locale';
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', ur: 'اردو' };

export const isLocale = (value: unknown): value is Locale => typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
export const dirOf = (locale: Locale) => (locale === 'ur' ? 'rtl' : 'ltr');
export const localeCookie = (locale: Locale) => `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;

export type Vars = Record<string, string | number>;
export type Translate = (text: string, vars?: Vars) => string;

/**
 * Looks a phrase up by its English text. A phrase with no translation is shown in English, so a
 * screen is never blank or broken — it is only partly translated.
 */
export function translate(locale: Locale, text: string, vars?: Vars): string {
  const phrase = locale === 'ur' ? (UR[text] ?? text) : text;
  return vars ? phrase.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match)) : phrase;
}

export const translator = (locale: Locale): Translate => (text, vars) => translate(locale, text, vars);
