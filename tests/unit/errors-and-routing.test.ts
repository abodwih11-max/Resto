import { describe, expect, it } from 'vitest';
import { destinationAfterSignIn, homePathFor, pathWithin } from '@/lib/auth/routing';
import type { Membership } from '@/lib/db/types';
import { fromDbError, toErrorKey } from '@/lib/errors';
import { authErrorKey } from '@/lib/integrations/auth-admin';

describe('database errors', () => {
  it('reads every field problem of an RV001 validation error', () => {
    const error = fromDbError({
      code: 'RV001',
      message: 'SLUG_TAKEN',
      details: JSON.stringify({
        field: 'slug',
        errors: [
          { field: 'slug', key: 'SLUG_TAKEN' },
          { field: 'whatsapp_e164', key: 'INVALID_WHATSAPP' },
        ],
      }),
    });
    expect(error).toEqual({ key: 'SLUG_TAKEN', fields: { slug: 'SLUG_TAKEN', whatsapp_e164: 'INVALID_WHATSAPP' } });
  });

  it('maps permission, transition and race errors', () => {
    expect(fromDbError({ code: '42501', message: 'FORBIDDEN' })).toEqual({ key: 'FORBIDDEN' });
    expect(fromDbError({ code: 'RS001', message: 'INVALID_TRANSITION' })).toEqual({ key: 'INVALID_TRANSITION' });
    expect(fromDbError({ code: 'RB001', message: 'REASON_REQUIRED', details: '{}' })).toEqual({ key: 'REASON_REQUIRED' });
    expect(
      fromDbError({ code: '23505', message: 'duplicate key value violates unique constraint "restaurants_slug_key"' }),
    ).toEqual({ key: 'SLUG_TAKEN', fields: { slug: 'SLUG_TAKEN' } });
  });

  it('never shows an unknown database message', () => {
    expect(fromDbError({ code: 'XX000', message: 'internal details' })).toEqual({ key: 'UNEXPECTED' });
    expect(fromDbError({ code: 'RV001', message: 'SOMETHING_NEW', details: 'not json' })).toEqual({ key: 'UNEXPECTED' });
    expect(fromDbError(null)).toEqual({ key: 'UNEXPECTED' });
    expect(toErrorKey('DROP TABLE')).toBe('UNEXPECTED');
  });

  it('maps Supabase Auth errors', () => {
    expect(authErrorKey({ code: 'email_exists', status: 422 })).toBe('EMAIL_EXISTS');
    expect(authErrorKey({ code: 'weak_password', status: 422 })).toBe('WEAK_PASSWORD');
    expect(authErrorKey({ code: 'invalid_credentials', status: 400 })).toBe('INVALID_CREDENTIALS');
    expect(authErrorKey({ code: 'over_request_rate_limit', status: 429 })).toBe('RATE_LIMITED');
    expect(authErrorKey({ code: 'mfa_verification_failed', status: 422 })).toBe('INVALID_CODE');
    expect(authErrorKey({ code: 'otp_expired', status: 403 })).toBe('LINK_INVALID');
    expect(authErrorKey(undefined)).toBe('UNEXPECTED');
  });
});

const membership: Membership = {
  restaurant_id: 'r1',
  slug: 'abu-ali',
  name: { ar: 'أبو علي' },
  default_locale: 'ar',
  role: 'owner',
  branch_id: null,
  public_mode: 'demo',
  subscription_status: 'pending_payment',
};

describe('where people land', () => {
  const admin = { admin_role: 'admin' as const, is_platform_admin: false, memberships: [] };
  const verifiedAdmin = { ...admin, is_platform_admin: true };
  const owner = { admin_role: null, is_platform_admin: false, memberships: [membership] };
  const nobody = { admin_role: null, is_platform_admin: false, memberships: [] };

  it('sends each kind of account home', () => {
    expect(homePathFor(admin)).toBe('/mfa');
    expect(homePathFor(verifiedAdmin)).toBe('/admin');
    expect(homePathFor(owner)).toBe('/dashboard');
    expect(homePathFor(nobody)).toBe('/no-access');
  });

  it('makes an admin pass the second factor first', () => {
    expect(destinationAfterSignIn(admin, '/admin/restaurants/new')).toBe('/mfa?next=%2Fadmin%2Frestaurants%2Fnew');
    expect(destinationAfterSignIn(admin, null)).toBe('/mfa?next=%2Fadmin');
    expect(destinationAfterSignIn(verifiedAdmin, '/admin/restaurants')).toBe('/admin/restaurants');
  });

  it('lets a layout guard return to the exact page inside its area', () => {
    expect(pathWithin('/admin', '/admin/restaurants/abc?created=new')).toBe('/admin/restaurants/abc?created=new');
    expect(pathWithin('/admin', '/admin?x=1')).toBe('/admin?x=1');
    expect(pathWithin('/admin', '/administrator')).toBe('/admin');
    expect(pathWithin('/admin', '/dashboard')).toBe('/admin');
    expect(pathWithin('/admin', '//evil.example/admin')).toBe('/admin');
    expect(pathWithin('/dashboard', null)).toBe('/dashboard');
  });

  it('honours a requested page only inside the user’s own area', () => {
    expect(destinationAfterSignIn(owner, '/dashboard/menu')).toBe('/dashboard/menu');
    expect(destinationAfterSignIn(owner, '/admin')).toBe('/dashboard');
    expect(destinationAfterSignIn(owner, '/dashboardx')).toBe('/dashboard');
    expect(destinationAfterSignIn(admin, '/dashboard')).toBe('/mfa?next=%2Fadmin');
    expect(destinationAfterSignIn(owner, '//evil.example')).toBe('/dashboard');
    expect(destinationAfterSignIn(nobody, '/dashboard')).toBe('/no-access');
  });
});
