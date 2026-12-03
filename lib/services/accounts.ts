import type { Result } from '@/lib/errors';
import type { AuthAdmin } from '@/lib/integrations/auth-admin';
import { callRpc, type RpcClient } from './rpc';

// Account actions the platform admin performs for restaurant owners. The database authorizes and
// audits each one (admin_authorize_account_action) BEFORE the server uses the Auth admin API.

export async function setUserPassword(
  deps: { db: RpcClient; authAdmin: AuthAdmin },
  { userId, restaurantId, password }: { userId: string; restaurantId: string; password: string },
): Promise<Result<null>> {
  const allowed = await callRpc(deps.db, 'admin_authorize_account_action', {
    p_user: userId,
    p_action: 'password_set',
    p_restaurant: restaurantId,
  });
  if (!allowed.ok) return allowed;
  return deps.authAdmin.setPassword(userId, password);
}

export async function sendUserResetLink(
  deps: { db: RpcClient; sendResetEmail: (email: string) => Promise<Result<null>> },
  { userId, restaurantId }: { userId: string; restaurantId: string },
): Promise<Result<null>> {
  const allowed = await callRpc<{ email: string | null }>(deps.db, 'admin_authorize_account_action', {
    p_user: userId,
    p_action: 'password_reset_email',
    p_restaurant: restaurantId,
  });
  if (!allowed.ok) return allowed;
  if (!allowed.data.email) return { ok: false, error: { key: 'USER_NOT_FOUND' } };
  return deps.sendResetEmail(allowed.data.email);
}
