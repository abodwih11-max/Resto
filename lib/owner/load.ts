import 'server-only';

import { notFound } from 'next/navigation';
import { cache } from 'react';
import { createServerSupabase } from '@/lib/db/server';
import { getOwnerBilling } from '@/lib/services/billing';
import { getBranchSettings } from '@/lib/services/branch';
import { getDashboardRestaurant } from '@/lib/services/dashboard';
import { getMenuEditor } from '@/lib/services/menu';
import { getOrder, getOrdersBoard, listBlockedCustomers, type BoardQuery } from '@/lib/services/order-board';
import { getStats } from '@/lib/services/stats';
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

export async function loadOrdersBoard(restaurantId: string, query: BoardQuery) {
  if (!isUuid(restaurantId) || (query.branchId && !isUuid(query.branchId))) notFound();
  const result = await getOrdersBoard(await createServerSupabase(), restaurantId, query);
  return result.ok ? result.data : missing(result.error.key);
}

export const loadOrder = cache(async (restaurantId: string, orderId: string) => {
  if (!isUuid(restaurantId) || !isUuid(orderId)) notFound();
  const result = await getOrder(await createServerSupabase(), orderId);
  // an order of another restaurant is "not found" here, even for a platform admin's address typo
  if (result.ok && result.data.restaurant_id !== restaurantId) notFound();
  return result.ok ? result.data : missing(result.error.key);
});

export async function loadBlockedCustomers(restaurantId: string) {
  if (!isUuid(restaurantId)) notFound();
  const result = await listBlockedCustomers(await createServerSupabase(), restaurantId);
  return result.ok ? result.data : missing(result.error.key);
}

export async function loadStats(restaurantId: string, from: string, to: string, branchId: string | null) {
  if (!isUuid(restaurantId) || (branchId && !isUuid(branchId))) notFound();
  const result = await getStats(await createServerSupabase(), restaurantId, { from, to, branchId });
  return result;
}

/** The subscription page: billing.read (owners); anyone else is told "not found". */
export async function loadBilling(restaurantId: string) {
  if (!isUuid(restaurantId)) notFound();
  const result = await getOwnerBilling(await createServerSupabase(), restaurantId);
  if (!result.ok) missing(result.error.key);
  return result.data;
}
