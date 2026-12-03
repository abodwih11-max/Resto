import { getTranslations } from 'next-intl/server';
import { Alert } from '@/components/ui/display';
import { isErrorKey } from '@/lib/errors';

export const NOTICES = [
  'category-saved',
  'category-deleted',
  'product-saved',
  'product-created',
  'product-deleted',
  'group-saved',
  'group-deleted',
  'zone-saved',
  'hours-saved',
  'closure-added',
  'branding-saved',
  'profile-saved',
  'branch-saved',
  'auto-cancel-saved',
] as const;
type Notice = (typeof NOTICES)[number];

function isNotice(value: unknown): value is Notice {
  return typeof value === 'string' && (NOTICES as readonly string[]).includes(value);
}

/** The result of the last action, carried in the address (?notice=... or ?error=...). */
export async function PageNotice({ notice, error }: { notice?: string | string[]; error?: string | string[] }) {
  const t = await getTranslations();
  if (isErrorKey(error)) {
    return (
      <Alert tone="error" className="mb-6">
        {t(`errors.${error}`)}
      </Alert>
    );
  }
  if (isNotice(notice)) {
    return (
      <Alert tone="success" className="mb-6">
        {t(`owner.notices.${notice}`)}
      </Alert>
    );
  }
  return null;
}
