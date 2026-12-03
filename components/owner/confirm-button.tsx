'use client';

import { useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, type ButtonSize } from '@/components/ui/button';

/**
 * A destructive submit button that asks once more, inline (no browser dialog): the first tap shows
 * "confirm" and "cancel", the second submits the surrounding form.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  cancelLabel,
  size = 'sm',
  disabled,
}: {
  label: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel: ReactNode;
  size?: ButtonSize;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const { pending } = useFormStatus();
  if (!asking) {
    return (
      <Button variant="outline" size={size} disabled={disabled} onClick={() => setAsking(true)} className="text-red-700">
        {label}
      </Button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="submit" variant="danger" size={size} disabled={pending} aria-busy={pending || undefined}>
        {confirmLabel}
      </Button>
      <Button variant="ghost" size={size} onClick={() => setAsking(false)} disabled={pending}>
        {cancelLabel}
      </Button>
    </span>
  );
}
