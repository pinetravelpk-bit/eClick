import { T } from '@/components/i18n';
import Link from 'next/link';
import { Logo } from '@/components/brand';
import { buttonClass } from '@/components/ui';

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="max-w-md text-center">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <p className="eyebrow">404</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight"><T>This page does not exist</T></h1>
        <p className="mt-3 text-muted"><T>It may have been removed, or it belongs to an organization you are not signed in to.</T></p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/app" className={buttonClass('primary')}>
            <T>Go to dashboard</T>
          </Link>
          <Link href="/" className={buttonClass('secondary')}>
            <T>Home</T>
          </Link>
        </div>
      </div>
    </main>
  );
}
