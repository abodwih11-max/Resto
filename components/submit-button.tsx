'use client';

import { useFormStatus } from 'react-dom';
import type { ComponentProps, ReactNode } from 'react';
import { buttonClasses, type ButtonSize, type ButtonVariant } from '@/components/ui/button';

type Props = Omit<ComponentProps<'button'>, 'type'> & {
  pendingLabel: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/** Submit button that disables itself while its form's Server Action runs (no double submits). */
export function SubmitButton({ children, pendingLabel, variant, size, className, disabled, ...props }: Props) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} aria-busy={pending || undefined} className={buttonClasses(variant, size, className)} {...props}>
      {pending ? (
        <>
          <span className="size-4 animate-spin rounded-full border-2 border-current border-e-transparent" aria-hidden="true" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}
