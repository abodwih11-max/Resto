import 'server-only';

import { notFound } from 'next/navigation';
import { cache } from 'react';
import { createServerSupabase } from '@/lib/db/server';
import { getBranchSettings } from '@/lib/services/branch';
import { getDashboardRestaurant } from '@/lib/services/dashboard';
import { getMenuEditor } from '@/lib/services/menu';
import { isUuid } from './ids';

// Data of the restaurant's dashboard pages, loaded once per request (the layout and the page share
// it). A restaurant the user may not open is reported as "not found", never as "forbidden", so its
// existence is not revealed.

function missing(key: string): never {
  if (key === 'FORBIDDEN' || key === 'NOT_FOUND') notFound();
  throw new Error(`dashboard data failed: ${key}`);
}

export const loadDashboard = cache(async (restaurantId: string) => {
  if (!isUuid(restaurantId)) notFound();
  const result = await getDashboardRestaurant(await createServerSupabase(), restaurantId);
  return result.ok ? result.data : missing(result.error.key);
});

export const loadMenu = cache(async (restaurantId: string) => {
  if (!isUuid(restaurantId)) notFound();
  const result = await getMenuEditor(await createServerSupabase(), restaurantId);
  return result.ok ? result.data : missing(result.error.key);
});

export const loadBranch = cache(async (restaurantId: string, branchId: string | null) => {
  if (!isUuid(restaurantId) || (branchId !== null && !isUuid(branchId))) notFound();
  const result = await getBranchSettings(await createServerSupabase(), restaurantId, branchId);
  return result.ok ? result.data : missing(result.error.key);
});
