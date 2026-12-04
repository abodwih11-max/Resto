'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buttonClasses } from '@/components/ui/button';
import { isolateLtr } from '@/lib/i18n/format';
import { arrivals } from '@/lib/orders/board';
import { cn } from '@/lib/utils';

// Keeps the open orders board up to date without reloading: every few seconds it asks the server
// for the board's fingerprint (orders/version) and refreshes the page when it changed. When a new
// order arrives it rings (if the person turned the sound on), vibrates where phones allow it, says
// so on the page, and shows the count of new orders in the tab's title.

const VISIBLE_EVERY_MS = 5_000;
const HIDDEN_EVERY_MS = 20_000;
const SOUND_KEY = 'resto:orders-sound';

type Link = 'live' | 'offline' | 'expired';

function seenKey(restaurantId: string) {
  return `resto:orders-seen:${restaurantId}`;
}

function readNumber(key: string): number | null {
  try {
    const value = window.sessionStorage.getItem(key);
    return value === null ? null : Number(value);
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number) {
  try {
    window.sessionStorage.setItem(key, String(value));
  } catch {
    // private browsing: the board still works, it may ring again after a reload
  }
}

/** Three short rising tones, made on the spot (no sound file to download). */
function ring(context: AudioContext) {
  const start = context.currentTime + 0.02;
  [880, 1175, 1568].forEach((frequency, i) => {
    const at = start + i * 0.22;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.22);
  });
}

export function BoardLive({
  restaurantId,
  branchId,
  version,
  newNumbers,
}: {
  restaurantId: string;
  branchId: string | null;
  version: string;
  /** numbers of the orders still 'new' */
  newNumbers: number[];
}) {
  const t = useTranslations('owner.orders.live');
  const router = useRouter();
  const current = useRef(version);
  const audio = useRef<AudioContext | null>(null);
  const [link, setLink] = useState<Link>('live');
  const [soundOn, setSoundOn] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [arrived, setArrived] = useState<string | null>(null);

  useEffect(() => {
    current.current = version;
  }, [version]);

  // the person's choice is remembered in this browser
  useEffect(() => {
    const first = window.setTimeout(() => {
      try {
        setSoundOn(window.localStorage.getItem(SOUND_KEY) === '1');
      } catch {
        // storage unavailable: sound stays off until turned on
      }
    }, 0);
    return () => window.clearTimeout(first);
  }, []);

  /** Browsers allow sound only after the person touched the page once. */
  const unlock = useCallback(async () => {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state === 'suspended') await audio.current.resume();
      setSoundBlocked(audio.current.state !== 'running');
    } catch {
      setSoundBlocked(true);
    }
  }, []);

  useEffect(() => {
    if (!soundOn) return;
    const onTouch = () => void unlock();
    document.addEventListener('pointerdown', onTouch, { once: true });
    document.addEventListener('keydown', onTouch, { once: true });
    return () => {
      document.removeEventListener('pointerdown', onTouch);
      document.removeEventListener('keydown', onTouch);
    };
  }, [soundOn, unlock]);

  const toggleSound = async () => {
    const next = !soundOn;
    setSoundOn(next);
    try {
      window.localStorage.setItem(SOUND_KEY, next ? '1' : '0');
    } catch {
      // not remembered, still works now
    }
    if (next) {
      await unlock();
      if (audio.current?.state === 'running') ring(audio.current);
    }
  };

  // a new order: ring, vibrate, announce
  const numbersKey = newNumbers.join(',');
  useEffect(() => {
    const numbers = numbersKey ? numbersKey.split(',').map(Number) : [];
    const key = seenKey(restaurantId);
    const seen = readNumber(key);
    const fresh = arrivals(numbers, seen);
    writeNumber(key, Math.max(seen ?? 0, ...numbers));
    if (fresh.length === 0) return;
    // isolated: after Arabic words a bare #1004 would show as 1004#
    const shown = fresh.map((n) => isolateLtr(`#${n}`)).join(' · ');
    const announce = window.setTimeout(() => setArrived(shown), 0);
    const hide = window.setTimeout(() => setArrived(null), 15_000);
    if (soundOn && audio.current?.state === 'running') ring(audio.current);
    try {
      navigator.vibrate?.([200, 100, 200]);
    } catch {
      // not every browser vibrates
    }
    return () => {
      window.clearTimeout(announce);
      window.clearTimeout(hide);
    };
  }, [numbersKey, restaurantId, soundOn]);

  // the count of new orders in the tab's title, so a background tab shows them too
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    const count = numbersKey ? numbersKey.split(',').length : 0;
    document.title = count > 0 ? `(${count}) ${base}` : base;
    return () => {
      document.title = document.title.replace(/^\(\d+\) /, '');
    };
  }, [numbersKey]);

  // polling: faster while the page is visible, slower in the background
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const address = `/dashboard/${restaurantId}/orders/version${branchId ? `?branch=${branchId}` : ''}`;
    const schedule = () => {
      if (!stopped) timer = window.setTimeout(check, document.hidden ? HIDDEN_EVERY_MS : VISIBLE_EVERY_MS);
    };
    async function check() {
      try {
        const response = await fetch(address, { cache: 'no-store', headers: { accept: 'application/json' } });
        const json = response.headers.get('content-type')?.includes('application/json');
        if (response.redirected || !json || response.status === 403 || response.status === 404) {
          // signed out (sent to the login page) or no longer allowed: stop asking
          setLink('expired');
          return;
        }
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as { version?: string };
        setLink('live');
        if (body.version && body.version !== current.current) {
          current.current = body.version;
          router.refresh();
        }
      } catch {
        setLink('offline');
      }
      schedule();
    }
    const onVisible = () => {
      if (document.hidden || stopped) return;
      window.clearTimeout(timer);
      void check();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [restaurantId, branchId, router]);

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2">
        <p className="flex items-center gap-2 text-sm text-stone-600" data-testid="board-link" data-state={link}>
          <span
            aria-hidden
            className={cn(
              'inline-block size-2.5 rounded-full',
              link === 'live' ? 'animate-pulse bg-emerald-500' : link === 'offline' ? 'bg-amber-500' : 'bg-red-500',
            )}
          />
          {t(link)}
          {link === 'expired' ? (
            <button type="button" onClick={() => window.location.reload()} className="font-medium text-brand-700 underline">
              {t('reload')}
            </button>
          ) : null}
        </p>
        <button
          type="button"
          onClick={() => void toggleSound()}
          aria-pressed={soundOn}
          className={buttonClasses(soundOn ? 'secondary' : 'outline', 'sm')}
          data-testid="sound-toggle"
        >
          {soundOn ? t('soundOn') : t('soundOff')}
        </button>
      </div>
      {soundOn && soundBlocked ? <p className="text-xs text-amber-700">{t('soundBlocked')}</p> : null}
      <div aria-live="assertive" role="status">
        {arrived ? (
          <p className="rounded-lg bg-emerald-600 px-4 py-3 text-base font-semibold text-white shadow-sm" data-testid="new-order-banner">
            {t('arrived', { numbers: arrived })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
