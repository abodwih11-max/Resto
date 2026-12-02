import type messages from './messages/ar.json';
import type { Locale } from './lib/i18n/config';

// Arabic is the reference catalogue: a key missing from it is a type error, and a unit test checks
// that Hebrew and English carry exactly the same keys.
declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
