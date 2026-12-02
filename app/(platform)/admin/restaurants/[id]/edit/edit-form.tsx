'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { RestaurantBasicsFields } from '@/components/admin/restaurant-basics-fields';
import { SubmitButton } from '@/components/submit-button';
import { LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { updateRestaurantAction, type ActionState } from '../../actions';

export function EditRestaurantForm({
  restaurantId,
  defaults,
  urlPrefix,
}: {
  restaurantId: string;
  defaults: Record<string, string | string[]>;
  urlPrefix: string;
}) {
  const t = useTranslations();
  const [state, action] = useActionState<ActionState, FormData>(updateRestaurantAction.bind(null, restaurantId), {});
  const values = state.values ?? defaults;
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };

  return (
    <form action={action} className="space-y-6" noValidate>
      {state.error ? (
        <Alert tone="error" title={state.fields ? t('admin.new.errorSummary') : undefined}>
          {state.fields ? null : t(`errors.${state.error}`)}
        </Alert>
      ) : null}
      <Alert tone="warning">{t('admin.edit.slugWarning')}</Alert>
      <RestaurantBasicsFields values={values} error={error} urlPrefix={urlPrefix} />
      <div className="flex justify-end gap-2">
        <LinkButton href={`/admin/restaurants/${restaurantId}`} variant="ghost">
          {t('common.cancel')}
        </LinkButton>
        <SubmitButton pendingLabel={t('common.saving')}>{t('admin.edit.submit')}</SubmitButton>
      </div>
    </form>
  );
}
