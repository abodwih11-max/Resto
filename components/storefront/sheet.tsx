'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A modal sheet built on <dialog>: the browser keeps keyboard focus inside, Escape closes it, and
 * focus returns to the button that opened it. Bottom sheet on phones, centred panel on wider
 * screens (app/storefront.css). Tapping the dimmed background closes it too.
 */
export function Sheet({ open, onClose, labelledBy, children, testId, keepMounted = false }: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: ReactNode;
  testId?: string;
  /** keep what was typed while the sheet is closed (the checkout form) */
  keepMounted?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="sf-sheet"
      aria-labelledby={labelledBy}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open || keepMounted ? children : null}
    </dialog>
  );
}

export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid size-10 shrink-0 place-items-center rounded-full bg-sf-surface text-xl leading-none text-sf-text"
    >
      <span aria-hidden>×</span>
    </button>
  );
}
