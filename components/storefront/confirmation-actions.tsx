'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { isolateLtr } from '@/lib/i18n/format';
import { createTracker } from '@/lib/storefront/events';
import { loadOrderMessage, type PlacedMessage } from '@/lib/storefront/memory';

/**
 * The last step: open WhatsApp with the ready message (the customer taps "Send" there), or copy
 * it. The tab that placed the order kept the full message (with phone and address); opened
 * elsewhere, the page shows the message without them, built from the order itself.
 */
export function ConfirmationActions({ token, fallback, restaurantPhone, demo, stats }: {
  token: string;
  fallback: PlacedMessage;
  /** the branch's number, written so it reads the same in every language */
  restaurantPhone: string;
  demo: boolean;
  /** for the restaurant's statistics: opening WhatsApp counts */
  stats: { restaurantId: string; branchId: string };
}) {
  const t = useTranslations('storefront.confirmation');
  const [message, setMessage] = useState<PlacedMessage>(fallback);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const placed = loadOrderMessage(token);
      if (placed) setMessage({ text: placed.text, url: demo ? null : (placed.url ?? fallback.url) });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [token, demo, fallback.url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.text);
    } catch {
      // older browsers and plain-http pages: the classic way
      const area = document.createElement('textarea');
      area.value = message.text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }

  return (
    <div className="space-y-3">
      {!demo && message.url ? (
        <a
          href={message.url}
          target="_blank"
          rel="noopener noreferrer"
          className="sf-button flex h-14 w-full items-center justify-center gap-2 bg-[#25D366] px-4 text-base font-bold text-black shadow-sm"
          data-testid="open-whatsapp"
          onClick={() => {
            const tracker = createTracker(stats);
            tracker.track({ event: 'whatsapp_open' });
            tracker.flush();
          }}
        >
          <WhatsappIcon />
          {t('send')}
        </a>
      ) : null}
      <button
        type="button"
        onClick={copy}
        className="sf-button flex h-12 w-full items-center justify-center border border-sf-line px-4 font-semibold"
        data-testid="copy-message"
      >
        {copied ? t('copied') : t('copy')}
      </button>
      {!demo ? (
        <p className="text-center text-xs text-sf-muted">
          {t('manual', { phone: isolateLtr(restaurantPhone) })}
        </p>
      ) : null}
      <details className="rounded-xl bg-sf-surface px-3 py-2" open={demo}>
        <summary className="cursor-pointer text-sm font-semibold">{t('message')}</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words font-[inherit] text-sm" dir="auto" data-testid="order-message">
          {message.text}
        </pre>
      </details>
    </div>
  );
}

function WhatsappIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden fill="currentColor">
      <path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.98L2 22l5.17-1.5A9.9 9.9 0 1 0 12.04 2Zm0 18.1a8.2 8.2 0 0 1-4.2-1.15l-.3-.18-3.07.9.92-2.98-.2-.31a8.2 8.2 0 1 1 6.85 3.72Zm4.5-6.13c-.25-.12-1.47-.72-1.7-.8-.23-.09-.4-.13-.56.12-.17.25-.64.8-.79.97-.14.16-.29.18-.54.06a6.7 6.7 0 0 1-3.34-2.92c-.25-.43.25-.4.72-1.34.08-.16.04-.3-.02-.43-.06-.12-.56-1.35-.77-1.85-.2-.48-.41-.42-.56-.42h-.48a.92.92 0 0 0-.67.31 2.8 2.8 0 0 0-.87 2.08c0 1.23.9 2.42 1.02 2.58.12.17 1.76 2.68 4.26 3.76 1.58.68 2.2.74 2.99.62.48-.07 1.47-.6 1.68-1.18.2-.58.2-1.08.15-1.18-.06-.1-.23-.17-.48-.29Z" />
    </svg>
  );
}
