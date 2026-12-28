type Locale = 'en' | 'ur';

/** Urdu dates use Urdu month names with Western digits ("28 دسمبر، 2026"); they then read correctly right to left. */
const dateLocale = (locale: Locale) => (locale === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB');

export function formatDateTime(value: string | Date, timeZone?: string, locale: Locale = 'en') {
  return new Intl.DateTimeFormat(dateLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value));
}

export function formatDate(value: string | Date, locale: Locale = 'en') {
  return new Intl.DateTimeFormat(dateLocale(locale), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

/** "5 min ago" in English; in Urdu the same thing in words ("5 منٹ پہلے"). Older than a month: the date. */
export function timeAgo(value: string | Date, now = Date.now(), locale: Locale = 'en') {
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  const urdu = locale === 'ur';
  if (seconds < 60) return urdu ? 'ابھی ابھی' : 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return urdu ? `${minutes} منٹ پہلے` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return urdu ? `${hours} گھنٹے پہلے` : `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? (urdu ? `${days} دن پہلے` : `${days} d ago`) : formatDate(value, locale);
}

export const titleCase = (value: string) => value.replace(/[_.-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** A calendar date stored as a UTC instant (invoice periods, paid-until dates), shown without shifting the day. */
export function formatDay(value: string | Date, locale: Locale = 'en') {
  return new Intl.DateTimeFormat(dateLocale(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value));
}

/** Money kept in minor units (paisa, cents). */
export function formatMoney(amountMinor: number, currency: string) {
  return `${currency} ${(amountMinor / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
