import type { LocalizedText } from '@/lib/i18n/config';
import type { BranchSettings } from '@/lib/db/types';
import { callRpc, type RpcClient } from './rpc';

// A branch as the restaurant runs it: contact and ordering settings, weekly hours, closures,
// pausing orders, delivery zones. Branch permissions are checked by the database per branch.

export function getBranchSettings(db: RpcClient, restaurantId: string, branchId?: string | null) {
  return callRpc<BranchSettings>(db, 'branch_get_settings', { p_restaurant: restaurantId, p_branch: branchId ?? null });
}

export type BranchSettingsInput = {
  whatsapp_e164: string;
  address: LocalizedText;
  prep_minutes: number | string;
  min_order: number | string;
  accepts_delivery: boolean;
  accepts_pickup: boolean;
};

export function saveBranchSettings(db: RpcClient, branchId: string, input: BranchSettingsInput) {
  return callRpc<null>(db, 'branch_save_settings', { p_branch: branchId, p: input });
}

export function setOpeningHours(db: RpcClient, branchId: string, hours: { day: number; opens: string; closes: string }[]) {
  return callRpc<null>(db, 'branch_set_hours', { p_branch: branchId, p_hours: hours });
}

export function addClosure(
  db: RpcClient,
  branchId: string,
  input: { starts_at: string; ends_at: string; reason: LocalizedText },
) {
  return callRpc<string>(db, 'branch_add_closure', { p_branch: branchId, p: input });
}

export function deleteClosure(db: RpcClient, branchId: string, closureId: string) {
  return callRpc<null>(db, 'branch_delete_closure', { p_branch: branchId, p_closure: closureId });
}

/** Closed right now until `until` (null opens again). */
export function setTemporarilyClosed(db: RpcClient, branchId: string, until: Date | null) {
  return callRpc<null>(db, 'branch_set_temp_closed', { p_branch: branchId, p_until: until?.toISOString() ?? null });
}

/** New orders refused until `until`; the menu stays visible (null takes orders again). */
export function setOrdersPaused(db: RpcClient, branchId: string, until: Date | null) {
  return callRpc<null>(db, 'set_orders_paused', { p_branch_id: branchId, p_until: until?.toISOString() ?? null });
}

export function saveZone(
  db: RpcClient,
  branchId: string,
  input: { id?: string; name: LocalizedText; fee: number | string; min_order: number | string | null; is_active: boolean },
) {
  return callRpc<string>(db, 'branch_save_zone', { p_branch: branchId, p: input });
}

export function setZoneActive(db: RpcClient, branchId: string, zoneId: string, active: boolean) {
  return callRpc<null>(db, 'branch_set_zone_active', { p_branch: branchId, p_zone: zoneId, p_active: active });
}
