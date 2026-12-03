import { fromDbError, ok, type DbError, type Result } from '@/lib/errors';

/**
 * The part of a Supabase client the services use. Taking this instead of the whole client keeps
 * services independent of how the client was created (user session, tests).
 */
export type RpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError | null }>;
};

/** Calls a database function and turns its error into an explainable AppError. */
export async function callRpc<T>(db: RpcClient, fn: string, args?: Record<string, unknown>): Promise<Result<T>> {
  const { data, error } = await db.rpc(fn, args);
  if (error) return { ok: false, error: fromDbError(error) };
  return ok(data as T);
}
