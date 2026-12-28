import { cookies } from 'next/headers';
import { isLocale, LOCALE_COOKIE, translator, type Locale } from './i18n';

/** The visitor's interface language, from the language cookie. English when unset. */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : 'en';
}

export async function getT() {
  return translator(await getLocale());
}
