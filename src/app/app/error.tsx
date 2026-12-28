'use client';

import { T, useT } from '@/components/i18n';
import { Button, Notice } from '@/components/ui';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  return (
    <div className="mx-auto max-w-xl py-16">
      <Notice tone="danger" title="This page could not be loaded">
        <p><T>Something went wrong on our side. Your data has not been changed.</T></p>
        {error.digest && <p className="mt-1 font-mono text-xs">{t('Reference: {id}', { id: error.digest })}</p>}
        <Button variant="secondary" size="sm" className="mt-3" onClick={reset}>
          <T>Try again</T>
        </Button>
      </Notice>
    </div>
  );
}
