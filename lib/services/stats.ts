import type { DashboardStats } from '@/lib/db/types';
import { callRpc, type RpcClient } from './rpc';

// The restaurant's statistics (dashboard_stats), read with the signed-in user's session: the
// database decides between everything (analytics.read) and the products table only
// (analytics.products), per branch.

export type StatsPeriod = {
  /** first and last day, YYYY-MM-DD, in the branch's time zone */
  from: string;
  to: string;
  branchId?: string | null;
};

export function getStats(db: RpcClient, restaurantId: string, period: StatsPeriod) {
  return callRpc<DashboardStats>(db, 'dashboard_stats', {
    p_restaurant: restaurantId,
    p_from: period.from,
    p_to: period.to,
    p_branch: period.branchId ?? null,
  });
}
