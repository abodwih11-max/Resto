'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { buttonClasses, type ButtonVariant } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** A small submit button for one-tap actions (switches, moving up and down). */
export function InlineButton({
  children,
  label,
  variant = 'outline',
  className,
}: {
  children: ReactNode;
  /** accessible name when the visible text is a symbol */
  label?: string;
  variant?: ButtonVariant;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending || undefined}
      aria-label={label}
      title={label}
      className={cn(buttonClasses(variant, 'sm'), 'px-2.5', className)}
    >
      {children}
    </button>
  );
}
