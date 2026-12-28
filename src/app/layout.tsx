import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/noto-naskh-arabic/wght.css';
import '@fontsource/noto-nastaliq-urdu/arabic-700.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/components/i18n';
import { dirOf } from '@/lib/i18n';
import { getLocale } from '@/lib/i18n-server';
import './globals.css';

const indexable = process.env.SITE_INDEXING_ENABLED === 'true';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'),
  title: { default: 'Workforce AI — role-based AI employees for your business', template: '%s · Workforce AI' },
  description:
    'Create AI employees that answer from your approved business knowledge, capture leads and appointment requests, and ask a person before anything sensitive happens.',
  // Previews and local installs stay out of search engines unless explicitly enabled.
  robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = { themeColor: '#15171c', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The interface language comes from a cookie: English unless the visitor chose Urdu.
  const locale = await getLocale();
  return (
    <html lang={locale} dir={dirOf(locale)}>
      <body>
        <I18nProvider locale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
