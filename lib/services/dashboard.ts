import type { LocalizedText } from '@/lib/i18n/config';
import type { DashboardRestaurant } from '@/lib/db/types';
import { callRpc, type RpcClient } from './rpc';

// The restaurant's own dashboard: what it shows, and the restaurant's names and languages. Every
// call runs with the signed-in user's session; the database decides what each role may see or do.

export function getDashboardRestaurant(db: RpcClient, restaurantId: string) {
  return callRpc<DashboardRestaurant>(db, 'dashboard_get_restaurant', { p_restaurant: restaurantId });
}

export type RestaurantProfileInput = {
  name: LocalizedText;
  description: LocalizedText;
  default_locale: string;
  enabled_locales: string[];
  /** search-engine texts; empty means "write them from the name and description" */
  seo_title?: LocalizedText;
  seo_description?: LocalizedText;
};

export function saveRestaurantProfile(db: RpcClient, restaurantId: string, input: RestaurantProfileInput) {
  return callRpc<null>(db, 'restaurant_save_profile', { p_restaurant: restaurantId, p: input });
}
