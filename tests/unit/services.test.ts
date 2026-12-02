import { describe, expect, it } from 'vitest';
import { fail, ok, type DbError, type Result } from '@/lib/errors';
import type { AuthAdmin } from '@/lib/integrations/auth-admin';
import { sendUserResetLink, setUserPassword } from '@/lib/services/accounts';
import { createRestaurantWithOwner, listRestaurants } from '@/lib/services/restaurants';
import type { RpcClient } from '@/lib/services/rpc';
import { validateNewRestaurant, type NewRestaurantInput } from '@/lib/validation/restaurant';

type Call = { fn: string; args?: Record<string, unknown> };
type Reply = { data?: unknown; error?: DbError };

/** Records RPC calls and answers from a script keyed by function name. */
function fakeDb(replies: Record<string, Reply | ((args?: Record<string, unknown>) => Reply)>) {
  const calls: Call[] = [];
  const db: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      const reply = replies[fn];
      const value = typeof reply === 'function' ? reply(args) : (reply ?? { data: null });
      return Promise.resolve({ data: value.data ?? null, error: value.error ?? null });
    },
  };
  return { db, calls, names: () => calls.map((c) => c.fn) };
}

function fakeAuth(overrides: Partial<AuthAdmin> = {}) {
  const log: string[] = [];
  const auth: AuthAdmin = {
    createUser: async ({ email }) => {
      log.push(`create:${email}`);
      return ok({ userId: '22222222-2222-2222-2222-222222222222' });
    },
    deleteUser: async (id) => {
      log.push(`delete:${id}`);
      return ok(null);
    },
    setPassword: async (id) => {
      log.push(`password:${id}`);
      return ok(null);
    },
    ...overrides,
  };
  return { auth, log };
}

function input(overrides: Record<string, unknown> = {}): NewRestaurantInput {
  const result = validateNewRestaurant({
    name_ar: 'بيت الفلافل',
    slug: 'falafel-house',
    default_locale: 'ar',
    enabled_locales: ['ar'],
    whatsapp_e164: '+970591234567',
    timezone: 'Asia/Hebron',
    plan_code: 'basic',
    owner_mode: 'new',
    owner_name: 'سامي',
    owner_email: 'sami@example.com',
    owner_password: 'kitchen-door-42',
    ...overrides,
  });
  if (!result.ok) throw new Error(`fixture is invalid: ${JSON.stringify(result.error)}`);
  return result.data;
}

const RESTAURANT_ID = '33333333-3333-3333-3333-333333333333';

describe('creating a restaurant with its owner', () => {
  it('validates, creates the account, creates the restaurant and audits the account', async () => {
    const { db, calls, names } = fakeDb({
      admin_validate_new_restaurant: { data: { errors: [] } },
      admin_create_restaurant: { data: RESTAURANT_ID },
    });
    const { auth, log } = fakeAuth();

    const result = await createRestaurantWithOwner({ db, authAdmin: auth }, input());

    expect(result).toEqual(ok({ restaurantId: RESTAURANT_ID, ownerUserId: '22222222-2222-2222-2222-222222222222', createdAccount: true }));
    expect(names()).toEqual(['admin_validate_new_restaurant', 'admin_create_restaurant', 'admin_authorize_account_action']);
    expect(log).toEqual(['create:sami@example.com']);
    expect((calls[1]?.args?.p as Record<string, unknown>).owner_user_id).toBe('22222222-2222-2222-2222-222222222222');
    expect(calls[2]?.args).toMatchObject({ p_action: 'user_created', p_restaurant: RESTAURANT_ID });
  });

  it('creates no account when the database finds a problem first', async () => {
    const { db, names } = fakeDb({
      admin_validate_new_restaurant: { data: { errors: [{ field: 'slug', key: 'SLUG_TAKEN' }, { field: 'owner_username', key: 'USERNAME_TAKEN' }] } },
    });
    const { auth, log } = fakeAuth();

    const result = await createRestaurantWithOwner({ db, authAdmin: auth }, input());

    expect(result).toEqual(fail('SLUG_TAKEN', { slug: 'SLUG_TAKEN', owner_username: 'USERNAME_TAKEN' }));
    expect(names()).toEqual(['admin_validate_new_restaurant']);
    expect(log).toEqual([]);
  });

  it('points at the email when it already has an account', async () => {
    const { db } = fakeDb({ admin_validate_new_restaurant: { data: { errors: [] } } });
    const { auth } = fakeAuth({ createUser: async () => fail('EMAIL_EXISTS') });

    const result = await createRestaurantWithOwner({ db, authAdmin: auth }, input());

    expect(result).toEqual(fail('EMAIL_EXISTS', { owner_email: 'EMAIL_EXISTS' }));
  });

  it('deletes the new account again when the restaurant cannot be written', async () => {
    const { db, calls, names } = fakeDb({
      admin_validate_new_restaurant: { data: { errors: [] } },
      admin_create_restaurant: {
        error: { code: 'RV001', message: 'SLUG_TAKEN', details: '{"field":"slug","errors":[{"field":"slug","key":"SLUG_TAKEN"}]}' },
      },
    });
    const { auth, log } = fakeAuth();

    const result = await createRestaurantWithOwner({ db, authAdmin: auth }, input());

    expect(result).toEqual(fail('SLUG_TAKEN', { slug: 'SLUG_TAKEN' }));
    expect(log).toEqual(['create:sami@example.com', 'delete:22222222-2222-2222-2222-222222222222']);
    expect(names()).toEqual(['admin_validate_new_restaurant', 'admin_create_restaurant', 'admin_authorize_account_action']);
    expect(calls[2]?.args).toMatchObject({ p_action: 'user_creation_rolled_back', p_data: { email: 'sami@example.com', deleted: true } });
  });

  it('links an existing account without touching its password', async () => {
    const existing = { user_id: '44444444-4444-4444-4444-444444444444', email: 'sami@example.com', is_platform_admin: false, restaurants: [] };
    const { db, calls, names } = fakeDb({
      admin_validate_new_restaurant: { data: { errors: [] } },
      admin_find_user: { data: existing },
      admin_create_restaurant: { data: RESTAURANT_ID },
    });
    const { auth, log } = fakeAuth();

    const result = await createRestaurantWithOwner({ db, authAdmin: auth }, input({ owner_mode: 'existing' }));

    expect(result).toEqual(ok({ restaurantId: RESTAURANT_ID, ownerUserId: existing.user_id, createdAccount: false }));
    expect(log).toEqual([]);
    expect(names()).toEqual(['admin_validate_new_restaurant', 'admin_find_user', 'admin_create_restaurant']);
    expect((calls[2]?.args?.p as Record<string, unknown>).owner_name).toBeUndefined();
  });

  it('refuses to link an unknown email or a platform admin', async () => {
    const unknown = fakeDb({ admin_validate_new_restaurant: { data: { errors: [] } }, admin_find_user: { data: null } });
    expect(await createRestaurantWithOwner({ db: unknown.db, authAdmin: fakeAuth().auth }, input({ owner_mode: 'existing' }))).toEqual(
      fail('USER_NOT_FOUND', { owner_email: 'USER_NOT_FOUND' }),
    );
    const admin = fakeDb({
      admin_validate_new_restaurant: { data: { errors: [] } },
      admin_find_user: { data: { user_id: 'x', is_platform_admin: true } },
    });
    expect(await createRestaurantWithOwner({ db: admin.db, authAdmin: fakeAuth().auth }, input({ owner_mode: 'existing' }))).toEqual(
      fail('OWNER_IS_ADMIN', { owner_email: 'OWNER_IS_ADMIN' }),
    );
  });

  it('stops when the caller is not an admin', async () => {
    const { db } = fakeDb({ admin_validate_new_restaurant: { error: { code: '42501', message: 'FORBIDDEN' } } });
    const { auth, log } = fakeAuth();
    expect(await createRestaurantWithOwner({ db, authAdmin: auth }, input())).toEqual(fail('FORBIDDEN'));
    expect(log).toEqual([]);
  });
});

describe('owner account actions', () => {
  const ids = { userId: '22222222-2222-2222-2222-222222222222', restaurantId: RESTAURANT_ID };

  it('asks the database before changing a password', async () => {
    const { db, calls } = fakeDb({ admin_authorize_account_action: { data: { email: 'sami@example.com' } } });
    const { auth, log } = fakeAuth();
    expect(await setUserPassword({ db, authAdmin: auth }, { ...ids, password: 'new-password-1' })).toEqual(ok(null));
    expect(calls[0]?.args).toMatchObject({ p_action: 'password_set', p_user: ids.userId, p_restaurant: RESTAURANT_ID });
    expect(JSON.stringify(calls)).not.toContain('new-password-1');
    expect(log).toEqual([`password:${ids.userId}`]);
  });

  it('changes nothing when the database refuses', async () => {
    const { db } = fakeDb({ admin_authorize_account_action: { error: { code: '42501', message: 'FORBIDDEN' } } });
    const { auth, log } = fakeAuth();
    expect(await setUserPassword({ db, authAdmin: auth }, { ...ids, password: 'new-password-1' })).toEqual(fail('FORBIDDEN'));
    expect(log).toEqual([]);
  });

  it('emails the reset link to the address the database returns', async () => {
    const { db } = fakeDb({ admin_authorize_account_action: { data: { email: 'sami@example.com' } } });
    const sent: string[] = [];
    const result = await sendUserResetLink(
      { db, sendResetEmail: async (email): Promise<Result<null>> => (sent.push(email), ok(null)) },
      ids,
    );
    expect(result).toEqual(ok(null));
    expect(sent).toEqual(['sami@example.com']);
  });
});

describe('restaurants list', () => {
  it('pages by 20 and sends empty filters as null', async () => {
    const { db, calls } = fakeDb({ admin_list_restaurants: { data: { total: 0, counts: {}, rows: [] } } });
    await listRestaurants(db, { search: '  ', page: 3 });
    expect(calls[0]?.args).toEqual({ p_search: null, p_status: null, p_limit: 20, p_offset: 40 });
  });
});
