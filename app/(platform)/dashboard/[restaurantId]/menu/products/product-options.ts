import 'server-only';

import { getTranslations } from 'next-intl/server';
import type { DashboardRestaurant, MenuEditor } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { addonRule } from '@/lib/owner/addon-rule';
import type { ProductFormOptions } from './product-form';

/** Sections and add-on groups offered by the product editor, in the reader's language. */
export async function productFormOptions(data: DashboardRestaurant, menu: MenuEditor, locale: Locale): Promise<ProductFormOptions> {
  const t = await getTranslations('owner.addons');
  const fallback = data.restaurant.default_locale;
  return {
    categories: menu.categories.map((c) => ({ id: c.id, name: pickLocalized(c.name, locale, fallback) })),
    groups: menu.addon_groups.map((g) => {
      const rule = addonRule(g.min_select, g.max_select);
      return {
        id: g.id,
        name: pickLocalized(g.name, locale, fallback),
        summary: `${t(`rule.${rule.key}`, rule)} · ${t('optionCount', { count: g.addons.length })}`,
      };
    }),
    currency: currencySymbol(data.restaurant.currency, locale),
    locales: data.restaurant.enabled_locales,
    defaultLocale: fallback,
  };
}
