/**
 * A small stand-in for Supabase (Auth, the REST API and Storage) for machines without Docker, such
 * as the cloud sessions where this project is developed. It runs against the same PostgreSQL test
 * database as scripts/test-db.sh, so every RPC, RLS policy, storage policy and grant is the real
 * one; only the servers are imitated, with the endpoints and response shapes supabase-js relies on.
 *
 * CI runs the end-to-end tests against the real Supabase stack (`supabase start`); this file only
 * exists so the same tests can run locally. Never use it outside tests.
 *
 *   DATABASE_URL=postgresql://... npx tsx tests/support/fake-supabase.ts
 */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { generateSecret, generateURI, verify as verifyTotp } from 'otplib';
import postgres from 'postgres';

export const FAKE_KEYS = {
  publishable: 'sb_publishable_local_fake_key',
  secret: 'sb_secret_local_fake_key',
  jwtSecret: 'local-fake-jwt-secret-for-tests-only-0123456789',
};

const PORT = Number(process.env.FAKE_SUPABASE_PORT || 54321);
const BASE = `http://127.0.0.1:${PORT}`;
const SITE_URL = (process.env.SITE_URL || 'http://127.0.0.1:3100').replace(/\/+$/, '');
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

const sql = postgres(DATABASE_URL, { max: 5, onnotice: () => {} });
const key = new TextEncoder().encode(FAKE_KEYS.jwtSecret);

type Factor = { id: string; friendly_name: string; factor_type: 'totp'; status: 'verified' | 'unverified'; secret: string; created_at: string; updated_at: string };
type User = {
  id: string;
  email: string;
  passwordHash: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  last_sign_in_at: string | null;
  factors: Factor[];
};
type Amr = { method: string; timestamp: number };
type Session = { id: string; userId: string; aal: 'aal1' | 'aal2'; amr: Amr[] };

const users = new Map<string, User>();
const sessions = new Map<string, Session>();
const refreshTokens = new Map<string, { sessionId: string; used: boolean }>();
const challenges = new Map<string, { factorId: string; expiresAt: number }>();
const recoveryTokens = new Map<string, { userId: string; expiresAt: number }>();
const outbox: { to: string; subject: string; link: string; sent_at: string }[] = [];

// ---------------------------------------------------------------------------------------------
// helpers

class HttpError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(String(body.msg ?? body.message ?? status));
  }
}

const authError = (status: number, code: string, msg: string) =>
  new HttpError(status, { code, error_code: code, msg });

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

const now = () => new Date().toISOString();
const findByEmail = (email: string) => [...users.values()].find((u) => u.email === email.trim().toLowerCase());

function userJson(user: User) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    email_confirmed_at: user.created_at,
    phone: '',
    confirmed_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at,
    app_metadata: user.app_metadata,
    user_metadata: user.user_metadata,
    identities: [],
    created_at: user.created_at,
    updated_at: user.updated_at,
    is_anonymous: false,
    ...(user.factors.length
      ? {
          factors: user.factors.map(({ secret: _secret, ...factor }) => factor),
        }
      : {}),
  };
}

async function accessToken(user: User, session: Session) {
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({
    aud: 'authenticated',
    email: user.email,
    phone: '',
    app_metadata: user.app_metadata,
    user_metadata: user.user_metadata,
    role: 'authenticated',
    aal: session.aal,
    amr: session.amr,
    session_id: session.id,
    is_anonymous: false,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer(`${BASE}/auth/v1`)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + 3600)
    .sign(key);
}

async function sessionJson(user: User, session: Session) {
  const refresh = randomBytes(16).toString('hex');
  refreshTokens.set(refresh, { sessionId: session.id, used: false });
  return {
    access_token: await accessToken(user, session),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: refresh,
    user: userJson(user),
  };
}

function newSession(user: User, method: string): Session {
  const session: Session = { id: randomUUID(), userId: user.id, aal: 'aal1', amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }] };
  sessions.set(session.id, session);
  return session;
}

function bearer(req: http.IncomingMessage): string | null {
  const value = req.headers.authorization;
  return value?.startsWith('Bearer ') ? value.slice(7) : null;
}

const looksLikeJwt = (token: string | null): token is string => !!token && token.split('.').length === 3;

async function verifyJwt(token: string): Promise<JWTPayload & Record<string, unknown>> {
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
    return payload as JWTPayload & Record<string, unknown>;
  } catch {
    throw new HttpError(401, { code: 'bad_jwt', error_code: 'bad_jwt', msg: 'invalid JWT' });
  }
}

/** The signed-in user behind an Auth request (JWT + live session). */
async function currentUser(req: http.IncomingMessage) {
  const token = bearer(req);
  if (!looksLikeJwt(token)) throw authError(401, 'no_authorization', 'This endpoint requires a valid Bearer token');
  const claims = await verifyJwt(token);
  const session = sessions.get(String(claims.session_id));
  const user = users.get(String(claims.sub));
  if (!session || !user) throw authError(403, 'session_not_found', 'Session from session_id claim in JWT does not exist');
  return { user, session };
}

function requireServiceKey(req: http.IncomingMessage) {
  const token = bearer(req) ?? (req.headers.apikey as string | undefined);
  if (token !== FAKE_KEYS.secret) throw authError(403, 'not_admin', 'User not allowed');
}

async function mirrorUser(user: User) {
  await sql`insert into auth.users (id, email, created_at, last_sign_in_at)
            values (${user.id}, ${user.email}, ${user.created_at}, ${user.last_sign_in_at})
            on conflict (id) do update set email = excluded.email, last_sign_in_at = excluded.last_sign_in_at`;
}

function qrSvg(text: string) {
  // Not a real QR code: enough for screenshots of the enrolment page.
  const cells = createHash('sha256').update(text).digest();
  const rects = [...cells].flatMap((byte, i) =>
    [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => byte & (1 << bit)).map((bit) => `<rect x="${(i % 8) * 8 + bit}" y="${Math.floor(i / 8) * 4 + (bit % 4)}" width="1" height="1"/>`),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 20" shape-rendering="crispEdges">${rects.join('')}</svg>`;
}

// ---------------------------------------------------------------------------------------------
// Auth (/auth/v1)

async function auth(method: string, path: string, url: URL, req: http.IncomingMessage, body: Record<string, unknown>) {
  if (method === 'POST' && path === '/token') {
    const grant = url.searchParams.get('grant_type');
    if (grant === 'password') {
      const user = findByEmail(String(body.email ?? ''));
      if (!user || !checkPassword(String(body.password ?? ''), user.passwordHash)) {
        throw authError(400, 'invalid_credentials', 'Invalid login credentials');
      }
      user.last_sign_in_at = now();
      await mirrorUser(user);
      return sessionJson(user, newSession(user, 'password'));
    }
    if (grant === 'refresh_token') {
      const entry = refreshTokens.get(String(body.refresh_token ?? ''));
      if (!entry) throw authError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      if (entry.used) throw authError(400, 'refresh_token_already_used', 'Invalid Refresh Token: Already Used');
      entry.used = true;
      const session = sessions.get(entry.sessionId);
      const user = session && users.get(session.userId);
      if (!session || !user) throw authError(400, 'session_not_found', 'Session not found');
      return sessionJson(user, session);
    }
    throw authError(400, 'validation_failed', 'unsupported grant_type');
  }

  if (path === '/user' && method === 'GET') {
    const { user } = await currentUser(req);
    return userJson(user);
  }
  if (path === '/user' && method === 'PUT') {
    const { user } = await currentUser(req);
    if (typeof body.password === 'string') {
      if (body.password.length < 6) throw authError(422, 'weak_password', 'Password should be at least 6 characters.');
      if (checkPassword(body.password, user.passwordHash)) {
        throw authError(422, 'same_password', 'New password should be different from the old password.');
      }
      user.passwordHash = hashPassword(body.password);
    }
    user.updated_at = now();
    return userJson(user);
  }
  if (path === '/logout' && method === 'POST') {
    const { user, session } = await currentUser(req);
    const scope = url.searchParams.get('scope') ?? 'global';
    for (const s of [...sessions.values()]) {
      if (s.userId !== user.id) continue;
      if (scope === 'local' && s.id !== session.id) continue;
      if (scope === 'others' && s.id === session.id) continue;
      sessions.delete(s.id);
    }
    return null;
  }

  if (path === '/recover' && method === 'POST') {
    const user = findByEmail(String(body.email ?? ''));
    if (user) {
      const tokenHash = randomBytes(28).toString('hex');
      recoveryTokens.set(tokenHash, { userId: user.id, expiresAt: Date.now() + 3600_000 });
      outbox.push({
        to: user.email,
        subject: 'Reset your password',
        link: `${SITE_URL}/auth/confirm?token_hash=${tokenHash}&type=recovery`,
        sent_at: now(),
      });
    }
    return {};
  }
  if (path === '/verify' && method === 'POST') {
    const entry = recoveryTokens.get(String(body.token_hash ?? ''));
    if (body.type !== 'recovery' || !entry || entry.expiresAt < Date.now()) {
      throw authError(403, 'otp_expired', 'Email link is invalid or has expired');
    }
    recoveryTokens.delete(String(body.token_hash));
    const user = users.get(entry.userId);
    if (!user) throw authError(404, 'user_not_found', 'User not found');
    return sessionJson(user, newSession(user, 'recovery'));
  }

  // MFA
  if (path === '/factors' && method === 'POST') {
    const { user } = await currentUser(req);
    const name = String(body.friendly_name ?? '');
    if (name && user.factors.some((f) => f.friendly_name === name)) {
      throw authError(422, 'mfa_factor_name_conflict', `A factor with the friendly name "${name}" for this user already exists`);
    }
    const secret = generateSecret();
    const factor: Factor = { id: randomUUID(), friendly_name: name, factor_type: 'totp', status: 'unverified', secret, created_at: now(), updated_at: now() };
    user.factors.push(factor);
    const uri = generateURI({ issuer: String(body.issuer ?? 'Supabase'), label: user.email, secret });
    return { id: factor.id, type: 'totp', friendly_name: name, totp: { qr_code: qrSvg(uri), secret, uri } };
  }
  const factorMatch = /^\/factors\/([^/]+)(\/challenge|\/verify)?$/.exec(path);
  if (factorMatch) {
    const { user, session } = await currentUser(req);
    const factor = user.factors.find((f) => f.id === factorMatch[1]);
    if (!factor) throw authError(404, 'mfa_factor_not_found', 'Factor not found');
    const action = factorMatch[2];
    if (method === 'POST' && action === '/challenge') {
      const id = randomUUID();
      const expiresAt = Math.floor(Date.now() / 1000) + 300;
      challenges.set(id, { factorId: factor.id, expiresAt });
      return { id, type: 'totp', expires_at: expiresAt };
    }
    if (method === 'POST' && action === '/verify') {
      const challenge = challenges.get(String(body.challenge_id ?? ''));
      if (!challenge || challenge.factorId !== factor.id) throw authError(404, 'mfa_challenge_not_found', 'Challenge not found');
      if (challenge.expiresAt * 1000 < Date.now()) throw authError(422, 'mfa_challenge_expired', 'MFA challenge has expired');
      challenges.delete(String(body.challenge_id));
      const result = await verifyTotp({ secret: factor.secret, token: String(body.code ?? ''), epochTolerance: 30 });
      if (!result.valid) throw authError(422, 'mfa_verification_failed', 'Invalid TOTP code entered');
      factor.status = 'verified';
      factor.updated_at = now();
      session.aal = 'aal2';
      session.amr = [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }, ...session.amr.filter((a) => a.method !== 'totp')];
      return sessionJson(user, session);
    }
    if (method === 'DELETE' && !action) {
      if (factor.status === 'verified' && session.aal !== 'aal2') throw authError(403, 'insufficient_aal', 'AAL2 required to unenroll verified factor');
      user.factors = user.factors.filter((f) => f.id !== factor.id);
      return { id: factor.id };
    }
  }

  // Admin API (secret key)
  if (path === '/admin/users' && method === 'POST') {
    requireServiceKey(req);
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw authError(400, 'email_address_invalid', 'Unable to validate email address: invalid format');
    if (findByEmail(email)) throw authError(422, 'email_exists', 'A user with this email address has already been registered');
    const password = String(body.password ?? '');
    if (password.length < 6) throw authError(422, 'weak_password', 'Password should be at least 6 characters.');
    const user: User = {
      id: randomUUID(),
      email,
      passwordHash: hashPassword(password),
      user_metadata: (body.user_metadata as Record<string, unknown>) ?? {},
      app_metadata: { provider: 'email', providers: ['email'], ...((body.app_metadata as Record<string, unknown>) ?? {}) },
      created_at: now(),
      updated_at: now(),
      last_sign_in_at: null,
      factors: [],
    };
    users.set(user.id, user);
    await mirrorUser(user);
    return userJson(user);
  }
  const adminUser = /^\/admin\/users\/([^/]+)$/.exec(path);
  if (adminUser) {
    requireServiceKey(req);
    const user = users.get(adminUser[1] ?? '');
    if (!user) throw authError(404, 'user_not_found', 'User not found');
    if (method === 'GET') return userJson(user);
    if (method === 'PUT') {
      if (typeof body.password === 'string') {
        if (body.password.length < 6) throw authError(422, 'weak_password', 'Password should be at least 6 characters.');
        user.passwordHash = hashPassword(body.password);
      }
      if (body.user_metadata && typeof body.user_metadata === 'object') user.user_metadata = body.user_metadata as Record<string, unknown>;
      user.updated_at = now();
      return userJson(user);
    }
    if (method === 'DELETE') {
      users.delete(user.id);
      for (const s of [...sessions.values()]) if (s.userId === user.id) sessions.delete(s.id);
      await sql`delete from auth.users where id = ${user.id}`;
      return userJson(user);
    }
  }

  throw authError(404, 'not_found', `${method} ${path} is not implemented by the fake`);
}

// ---------------------------------------------------------------------------------------------
// REST (/rest/v1): RPCs and simple table reads/updates, as PostgREST would run them

type Identity = { role: 'anon' | 'authenticated' | 'service_role'; claims: Record<string, unknown> };

async function identity(req: http.IncomingMessage): Promise<Identity> {
  const token = bearer(req);
  if (looksLikeJwt(token)) {
    let claims: Record<string, unknown>;
    try {
      ({ payload: claims } = await jwtVerify(token, key, { algorithms: ['HS256'] }));
    } catch (error) {
      const expired = error instanceof Error && /exp/.test(error.message);
      throw new HttpError(401, { code: 'PGRST301', message: expired ? 'JWT expired' : 'JWSError JWSInvalidSignature', details: null, hint: null });
    }
    const role = claims.role === 'authenticated' || claims.role === 'service_role' ? claims.role : 'anon';
    return { role, claims };
  }
  const apiKey = token ?? (req.headers.apikey as string | undefined);
  if (apiKey === FAKE_KEYS.secret) return { role: 'service_role', claims: { role: 'service_role' } };
  if (apiKey === FAKE_KEYS.publishable) return { role: 'anon', claims: { role: 'anon' } };
  throw new HttpError(401, { code: 'PGRST301', message: 'No suitable key or wrong key type', details: null, hint: null });
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

function pgError(error: unknown, role: Identity['role']): HttpError {
  const e = error as { code?: string; message?: string; detail?: string; hint?: string };
  const code = e.code ?? 'XX000';
  const status = code === '42501' ? (role === 'anon' ? 401 : 403) : code === '23505' || code === '23503' ? 409 : code.startsWith('PGRST') ? 404 : 400;
  return new HttpError(status, { code, message: e.message ?? 'error', details: e.detail ?? null, hint: e.hint ?? null });
}

async function asRole<T>(who: Identity, run: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  try {
    return (await sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${who.role}`);
      await tx`select set_config('request.jwt.claims', ${JSON.stringify(who.claims)}, true)`;
      return run(tx);
    })) as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw pgError(error, who.role);
  }
}

async function rpc(fn: string, args: Record<string, unknown>, who: Identity) {
  if (!IDENT.test(fn)) throw new HttpError(404, { code: 'PGRST202', message: 'function not found', details: null, hint: null });
  const candidates = await sql<{ argnames: string[] | null; argtypes: string[]; retset: boolean; rettype: string }[]>`
    select coalesce(p.proargnames, '{}') as argnames,
           array(select format_type(t, null) from unnest(p.proargtypes) t) as argtypes,
           p.proretset as retset, format_type(p.prorettype, null) as rettype
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = ${fn}`;
  const given = Object.keys(args);
  const target = candidates.find((c) => given.every((name) => (c.argnames ?? []).includes(name)));
  if (!target) throw new HttpError(404, { code: 'PGRST202', message: `Could not find the function public.${fn}`, details: null, hint: null });

  const values: (string | null)[] = [];
  const parts = given.map((name) => {
    const index = (target.argnames ?? []).indexOf(name);
    const type = target.argtypes[index] ?? 'text';
    const value = args[name];
    values.push(value === null || value === undefined ? null : typeof value === 'object' ? JSON.stringify(value) : String(value));
    // Parameters always travel as text and are cast in SQL, the way PostgREST passes JSON
    // arguments. (Typing them json directly would make postgres.js encode the JSON twice.)
    return `${name} => $${values.length}::text::${type}`;
  });
  const call = `public.${fn}(${parts.join(', ')})`;
  return asRole(who, async (tx) => {
    if (target.retset) {
      const rows = await tx.unsafe(`select * from ${call} as result`, values);
      return rows.map((row) => (Object.keys(row).length === 1 ? Object.values(row)[0] : row));
    }
    const rows = await tx.unsafe(`select ${call} as result`, values);
    return target.rettype === 'void' ? undefined : (rows[0]?.result ?? null);
  });
}

function filters(url: URL) {
  const where: string[] = [];
  const values: string[] = [];
  for (const [column, raw] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(column)) continue;
    if (!IDENT.test(column) || !raw.startsWith('eq.')) throw new HttpError(400, { code: 'PGRST100', message: `unsupported filter ${column}`, details: null, hint: null });
    values.push(raw.slice(3));
    where.push(`${column}::text = $${values.length}`);
  }
  return { where: where.length ? `where ${where.join(' and ')}` : '', values };
}

async function table(method: string, name: string, url: URL, body: Record<string, unknown>, who: Identity, prefer: string) {
  if (!IDENT.test(name)) throw new HttpError(404, { code: '42P01', message: 'relation does not exist', details: null, hint: null });
  if (method === 'GET') {
    const select = url.searchParams.get('select') ?? '*';
    if (select !== '*' && !select.split(',').every((c) => IDENT.test(c.trim()))) {
      throw new HttpError(400, { code: 'PGRST100', message: 'embedded selects are not supported by the fake', details: null, hint: null });
    }
    const { where, values } = filters(url);
    return asRole(who, (tx) => tx.unsafe(`select ${select} from public.${name} ${where}`, values));
  }
  if (method === 'PATCH') {
    const columns = Object.keys(body);
    if (!columns.every((c) => IDENT.test(c))) throw new HttpError(400, { code: 'PGRST204', message: 'bad column', details: null, hint: null });
    const types = await sql<{ column_name: string; data_type: string }[]>`
      select column_name, format_type(a.atttypid, a.atttypmod) as data_type
      from information_schema.columns c
      join pg_attribute a on a.attrelid = ('public.' || c.table_name)::regclass and a.attname = c.column_name
      where c.table_schema = 'public' and c.table_name = ${name}`;
    const typeOf = new Map(types.map((t) => [t.column_name, t.data_type]));
    const { where, values } = filters(url);
    const assignments = columns.map((column) => {
      const value = body[column];
      values.push(value === null ? (null as unknown as string) : typeof value === 'object' ? JSON.stringify(value) : String(value));
      return `${column} = $${values.length}::text::${typeOf.get(column) ?? 'text'}`;
    });
    const returning = prefer.includes('return=representation') ? 'returning *' : '';
    const rows = await asRole(who, (tx) => tx.unsafe(`update public.${name} set ${assignments.join(', ')} ${where} ${returning}`, values));
    return returning ? rows : undefined;
  }
  throw new HttpError(405, { code: 'PGRST', message: `${method} is not supported by the fake`, details: null, hint: null });
}

// ---------------------------------------------------------------------------------------------
// Storage (/storage/v1): uploads, removals, public downloads and signed-in downloads of private
// buckets. Object rows are written to and read from the real storage.objects table as the caller's
// role, so the storage policies of the migrations decide who may write and read where; the file
// bytes stay in memory.

const files = new Map<string, { bytes: Buffer; contentType: string; cacheControl: string }>();

const storageError = (status: number, error: string, message: string) =>
  new HttpError(status, { statusCode: String(status), error, message });

type StorageReply = { status: number; json?: unknown; file?: { bytes: Buffer; contentType: string; cacheControl: string } };

async function storageAs<T>(who: Identity, run: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  try {
    return await asRole(who, run);
  } catch (error) {
    if (error instanceof HttpError && (error.body as { code?: string }).code === '42501') {
      throw storageError(403, 'Unauthorized', 'new row violates row-level security policy');
    }
    throw error;
  }
}

async function storage(method: string, path: string, req: http.IncomingMessage, raw: Buffer): Promise<StorageReply> {
  const publicFile = /^\/object\/public\/([^/]+)\/(.+)$/.exec(path);
  if (publicFile && (method === 'GET' || method === 'HEAD')) {
    const [, bucket = '', encoded = ''] = publicFile;
    const name = decodeURIComponent(encoded);
    const [row] = await sql<{ public: boolean }[]>`select public from storage.buckets where id = ${bucket}`;
    const file = files.get(`${bucket}/${name}`);
    if (!row?.public || !file) throw storageError(400, 'not_found', 'Object not found');
    return { status: 200, file };
  }

  const upload = /^\/object\/([^/]+)\/(.+)$/.exec(path);
  if (upload && (method === 'GET' || method === 'HEAD')) {
    // a download with the caller's session (supabase-js download()): only what the select
    // policies let this caller see
    const who = await identity(req);
    const [, bucket = '', encoded = ''] = upload;
    const name = decodeURIComponent(encoded);
    const visible = await storageAs(who, (tx) => tx`select 1 from storage.objects where bucket_id = ${bucket} and name = ${name}`);
    const file = files.get(`${bucket}/${name}`);
    if (visible.length === 0 || !file) throw storageError(400, 'not_found', 'Object not found');
    return { status: 200, file };
  }
  if (upload && (method === 'POST' || method === 'PUT')) {
    const who = await identity(req);
    const [, bucket = '', encoded = ''] = upload;
    const name = decodeURIComponent(encoded);
    const [row] = await sql<{ file_size_limit: string | null; allowed_mime_types: string[] | null }[]>`
      select file_size_limit, allowed_mime_types from storage.buckets where id = ${bucket}`;
    if (!row) throw storageError(404, 'Bucket not found', 'Bucket not found');
    const contentType = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!.trim();
    if (row.file_size_limit && raw.length > Number(row.file_size_limit)) {
      throw storageError(413, 'Payload too large', 'The object exceeded the maximum allowed size');
    }
    if (row.allowed_mime_types?.length && !row.allowed_mime_types.includes(contentType)) {
      throw storageError(415, 'invalid_mime_type', `mime type ${contentType} is not supported`);
    }
    const id = randomUUID();
    const metadata = { size: raw.length, mimetype: contentType };
    await storageAs(who, async (tx) => {
      const [taken] = await tx`select 1 from storage.objects where bucket_id = ${bucket} and name = ${name}`;
      if (taken) throw storageError(409, 'Duplicate', 'The resource already exists');
      await tx`insert into storage.objects (id, bucket_id, name, owner_id, metadata)
               values (${id}, ${bucket}, ${name}, ${String(who.claims.sub ?? '') || null}, ${tx.json(metadata)})`;
    });
    files.set(`${bucket}/${name}`, {
      bytes: raw,
      contentType,
      cacheControl: String(req.headers['cache-control'] ?? 'max-age=3600'),
    });
    return { status: 200, json: { Id: id, Key: `${bucket}/${name}` } };
  }

  const remove = /^\/object\/([^/]+)$/.exec(path);
  if (remove && method === 'DELETE') {
    const who = await identity(req);
    const [, bucket = ''] = remove;
    const body = raw.length ? (JSON.parse(raw.toString('utf8')) as { prefixes?: unknown }) : {};
    const names = Array.isArray(body.prefixes) ? body.prefixes.filter((n): n is string => typeof n === 'string') : [];
    const rows = await storageAs(who, (tx) =>
      tx<{ name: string; bucket_id: string; id: string }[]>`
        delete from storage.objects where bucket_id = ${bucket} and name = any(${names}) returning id, name, bucket_id`,
    );
    for (const deleted of rows) files.delete(`${bucket}/${deleted.name}`);
    return { status: 200, json: rows.map((r) => ({ ...r })) };
  }

  throw storageError(404, 'not_found', 'not found');
}

// ---------------------------------------------------------------------------------------------
// server

async function readRaw(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const text = (await readRaw(req)).toString('utf8');
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function send(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01', ...extra };
  if (body === undefined || body === null) {
    res.writeHead(status === 200 ? 204 : status, headers).end();
  } else {
    res.writeHead(status, headers).end(JSON.stringify(body));
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', BASE);
  const method = req.method ?? 'GET';
  try {
    if (url.pathname.startsWith('/storage/v1/')) {
      const raw = method === 'GET' || method === 'HEAD' ? Buffer.alloc(0) : await readRaw(req);
      const reply = await storage(method, url.pathname.slice('/storage/v1'.length), req, raw);
      if (reply.file) {
        res
          .writeHead(200, {
            'Content-Type': reply.file.contentType,
            'Content-Length': String(reply.file.bytes.length),
            'Cache-Control': reply.file.cacheControl,
          })
          .end(method === 'HEAD' ? undefined : reply.file.bytes);
        return;
      }
      return send(res, reply.status, reply.json);
    }
    const body = method === 'GET' || method === 'HEAD' ? {} : await readBody(req);

    if (url.pathname === '/__fake/outbox') {
      const to = url.searchParams.get('to')?.toLowerCase();
      return send(res, 200, outbox.filter((mail) => !to || mail.to === to));
    }
    if (url.pathname === '/__fake/health') return send(res, 200, { ok: true });

    if (url.pathname.startsWith('/auth/v1/')) {
      const result = await auth(method, url.pathname.slice('/auth/v1'.length), url, req, body);
      return send(res, 200, result);
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const who = await identity(req);
      return send(res, 200, await rpc(url.pathname.slice('/rest/v1/rpc/'.length), body, who));
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const who = await identity(req);
      const prefer = String(req.headers.prefer ?? '');
      return send(res, 200, await table(method, url.pathname.slice('/rest/v1/'.length), url, body, who, prefer));
    }
    send(res, 404, { message: 'not found' });
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, error.body);
    console.error(error);
    send(res, 500, { message: error instanceof Error ? error.message : 'error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake supabase listening on ${BASE}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    void sql.end({ timeout: 1 }).finally(() => process.exit(0));
  });
}
