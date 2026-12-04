import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { amountText } from '@/lib/billing';
import { createServerSupabase } from '@/lib/db/server';
import { getBillingSettings } from '@/lib/services/billing';
import { BillingSettingsForm } from './forms';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.settings');
  return { title: t('title') };
}

export default async function SettingsPage() {
  await requireAdmin('/admin/settings');
  const t = await getTranslations('admin.settings');
  const result = await getBillingSettings(await createServerSupabase());
  if (!result.ok) throw new Error(`admin_get_billing_settings failed: ${result.error.key}`);
  const settings = result.data;

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Card className="max-w-3xl">
        <CardHeader title={t('billing')} description={t('billingDescription')} />
        <CardBody>
          <BillingSettingsForm
            defaults={{
              tax_percent: amountText(Math.round(Number(settings.tax_rate) * 10000) / 100),
              payment_instructions_ar: settings.payment_instructions.ar ?? '',
              payment_instructions_he: settings.payment_instructions.he ?? '',
              payment_instructions_en: settings.payment_instructions.en ?? '',
              admin_email: settings.admin_email ?? '',
            }}
          />
        </CardBody>
      </Card>
    </>
  );
}
