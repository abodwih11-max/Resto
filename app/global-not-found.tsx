import type { Metadata } from 'next';
import './globals.css';

// Shown for addresses that match no route at all. It bypasses every layout (there are separate
// root layouts for platform and restaurant pages), so it carries all three languages itself.

export const metadata: Metadata = {
  title: '404',
  robots: { index: false, follow: false },
};

const texts = [
  { lang: 'ar', dir: 'rtl', title: 'الصفحة غير موجودة', home: 'الصفحة الرئيسية' },
  { lang: 'he', dir: 'rtl', title: 'הדף לא נמצא', home: 'דף הבית' },
  { lang: 'en', dir: 'ltr', title: 'Page not found', home: 'Home' },
] as const;

export default function GlobalNotFound() {
  return (
    <html lang="ar" dir="rtl">
      <body className="grid min-h-dvh place-items-center bg-stone-50 p-6 text-stone-900">
        <main className="w-full max-w-md space-y-6 text-center">
          <p className="text-5xl font-semibold text-stone-300">404</p>
          {texts.map((t) => (
            <div key={t.lang} lang={t.lang} dir={t.dir} className="space-y-1">
              <h1 className="text-lg font-semibold">{t.title}</h1>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- this page renders outside the router */}
              <a href="/" className="text-sm text-brand-700 underline underline-offset-4">
                {t.home}
              </a>
            </div>
          ))}
        </main>
      </body>
    </html>
  );
}
