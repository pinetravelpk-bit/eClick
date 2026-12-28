import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand';
import { LanguageSwitch } from '@/components/i18n';
import { getT } from '@/lib/i18n-server';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getT();
  const points = [t('Every tool is off until you switch it on'), t('A sandbox that never writes records'), t('Runs on your own server, with no paid AI service required')];
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <aside className="relative isolate hidden flex-col justify-between overflow-hidden bg-ink p-10 text-white lg:flex">
        <div className="bg-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div className="glow-brand absolute -left-40 -top-40 -z-10 h-[520px] w-[620px] blur-2xl" aria-hidden="true" />
        <div className="glow-citrus absolute -bottom-48 -right-32 -z-10 h-[420px] w-[520px] blur-2xl" aria-hidden="true" />
        <Logo inverted />
        <div>
          <p className="headline max-w-md font-display text-[2rem] font-bold leading-tight tracking-tight">{t('AI employees that answer from what you approved — and ask before they act.')}</p>
          <ul className="mt-7 space-y-3 text-sm text-white/75">
            {points.map((point) => (
              <li key={point} className="flex items-center gap-2.5">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-citrus text-ink">
                  <Check size={13} strokeWidth={3} aria-hidden="true" />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-white/50">{t('Workforce AI · an eClick.pk product')}</p>
      </aside>
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between gap-3">
          <div className="lg:invisible">
            <Logo />
          </div>
          <LanguageSwitch />
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8">{children}</div>
      </main>
    </div>
  );
}
