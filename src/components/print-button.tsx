'use client';

import { Printer } from 'lucide-react';
import { useT } from './i18n';
import { Button } from './ui';

export function PrintButton() {
  const t = useT();
  return (
    <Button variant="secondary" size="sm" onClick={() => window.print()}>
      <Printer size={15} aria-hidden="true" /> {t('Print or save as PDF')}
    </Button>
  );
}
