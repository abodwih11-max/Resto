import { fail, ok, toErrorKey, type FieldErrors, type Result } from '@/lib/errors';
import type { AuthAdmin } from '@/lib/integrations/auth-admin';
import type { FoundUser, Plan, RestaurantList, RestaurantProfile, SubscriptionStatus } from '@/lib/db/types';
import {
  toDbPayload,
  toDbUpdate,
  type NewRestaurantInput,
  type RestaurantBasics,
} from '@/lib/validation/restaurant';
import { callRpc, type RpcClient } from './rpc';

// Restaurants as the platform admin manages them. Every function runs with the admin's own
// session: the database checks the admin role and MFA again on each call.

export const PAGE_SIZE = 20;

export function listPlans(db: RpcClient) {
  return callRpc<Plan[]>(db, 'admin_list_plans');
}

export function listRestaurants(
  db: RpcClient,
  { search, status, page }: { search?: string; status?: SubscriptionStatus; page?: number },
) {
  const pageIndex = Math.max(1, Math.floor(page ?? 1)) - 1;
  return callRpc<RestaurantList>(db, 'admin_list_restaurants', {
    p_search: search?.trim() || null,
    p_status: status ?? null,
    p_limit: PAGE_SIZE,
    p_offset: pageIndex * PAGE_SIZE,
  });
}

export function getRestaurantProfile(db: RpcClient, restaurantId: string) {
  return callRpc<RestaurantProfile | null>(db, 'admin_get_restaurant', { p_restaurant: restaurantId });
}

export function addRestaurantNote(db: RpcClient, restaurantId: string, body: string) {
  return callRpc<string>(db, 'admin_add_restaurant_note', { p_restaurant: restaurantId, p_body: body });
}

export function updateRestaurant(db: RpcClient, restaurantId: string, input: RestaurantBasics) {
  return callRpc<null>(db, 'admin_update_restaurant', { p_restaurant: restaurantId, p: toDbUpdate(input) });
}

export function grantTrial(db: RpcClient, restaurantId: string, days: number) {
  return callRpc<null>(db, 'admin_grant_trial', { p_restaurant: restaurantId, p_days: days });
}

export function cancelSubscription(db: RpcClient, restaurantId: string, reason: string) {
  return callRpc<null>(db, 'admin_cancel_subscription', { p_restaurant: restaurantId, p_reason: reason });
}

function fieldsFrom(list: { field: string; key: string }[]): FieldErrors {
  const fields: FieldErrors = {};
  for (const { field, key } of list) {
    if (!fields[field]) fields[field] = toErrorKey(key);
  }
  return fields;
}

export type CreatedRestaurant = { restaurantId: string; ownerUserId: string; createdAccount: boolean };

/**
 * Creates a restaurant (main branch, branding, Pending Payment subscription) and its owner.
 *
 * 1. The database validates every field first, so a typo never leaves a stray account behind.
 * 2. The owner's account is created with the Auth admin API, or an existing one is reused.
 * 3. admin_create_restaurant writes everything else in one transaction.
 * 4. If step 3 fails, the account created in step 2 is deleted again (and the rollback audited).
 */
export async function createRestaurantWithOwner(
  deps: { db: RpcClient; authAdmin: AuthAdmin },
  input: NewRestaurantInput,
): Promise<Result<CreatedRestaurant>> {
  const { db, authAdmin } = deps;

  const check = await callRpc<{ errors: { field: string; key: string }[] }>(db, 'admin_validate_new_restaurant', {
    p: toDbPayload(input),
  });
  if (!check.ok) return check;
  if (check.data.errors.length > 0) {
    const fields = fieldsFrom(check.data.errors);
    return fail(toErrorKey(check.data.errors[0]?.key), fields);
  }

  let ownerUserId: string;
  let createdAccount = false;
  if (input.owner.mode === 'existing') {
    const found = await callRpc<FoundUser | null>(db, 'admin_find_user', { p_email: input.owner.email });
    if (!found.ok) return found;
    if (!found.data) return fail('USER_NOT_FOUND', { owner_email: 'USER_NOT_FOUND' });
    if (found.data.is_platform_admin) return fail('OWNER_IS_ADMIN', { owner_email: 'OWNER_IS_ADMIN' });
    ownerUserId = found.data.user_id;
  } else {
    const created = await authAdmin.createUser({
      email: input.owner.email,
      password: input.owner.password,
      fullName: input.owner.fullName,
      locale: input.owner.locale,
    });
    if (!created.ok) {
      const key = created.error.key;
      const field = key === 'WEAK_PASSWORD' ? 'owner_password' : key === 'EMAIL_EXISTS' || key === 'INVALID_EMAIL' ? 'owner_email' : null;
      return fail(key, field ? { [field]: key } : undefined);
    }
    ownerUserId = created.data.userId;
    createdAccount = true;
  }

  const restaurant = await callRpc<string>(db, 'admin_create_restaurant', { p: toDbPayload(input, ownerUserId) });
  if (!restaurant.ok) {
    if (createdAccount) {
      const removed = await authAdmin.deleteUser(ownerUserId);
      if (!removed.ok) console.error('could not roll back owner account', ownerUserId, removed.error.key);
      await callRpc(db, 'admin_authorize_account_action', {
        p_user: ownerUserId,
        p_action: 'user_creation_rolled_back',
        p_data: { email: input.owner.email, deleted: removed.ok },
      });
    }
    return restaurant;
  }

  if (createdAccount) {
    await callRpc(db, 'admin_authorize_account_action', {
      p_user: ownerUserId,
      p_action: 'user_created',
      p_restaurant: restaurant.data,
    });
  }
  return ok({ restaurantId: restaurant.data, ownerUserId, createdAccount });
}
