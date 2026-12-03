'use client';

import { buttonClasses } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Opens the browser's print window (also "save as PDF"); hidden on the printed page itself. */
export function PrintButton({ label, className }: { label: string; className?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={cn(buttonClasses('outline', 'sm'), 'print:hidden', className)}>
      {label}
    </button>
  );
}
