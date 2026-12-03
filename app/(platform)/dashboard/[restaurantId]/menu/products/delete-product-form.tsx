'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { Alert } from '@/components/ui/display';
import type { FormState } from '@/lib/owner/form-state';
import { deleteProductAction } from '../actions';

export function DeleteProductForm({ restaurantId, productId }: { restaurantId: string; productId: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState>(deleteProductAction.bind(null, restaurantId, productId), {});
  return (
    <form action={action} className="space-y-2 rounded-xl border border-red-200 bg-white p-4 sm:p-6">
      <p className="text-sm font-medium text-stone-900">{t('owner.product.deleteTitle')}</p>
      <p className="text-xs text-stone-500">{t('owner.product.deleteHint')}</p>
      {state.error ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
      <ConfirmButton label={t('owner.product.delete')} confirmLabel={t('owner.common.confirmDelete')} cancelLabel={t('common.cancel')} />
    </form>
  );
}
