import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/db/server';

// Target of the password-reset email: {{ .SiteURL }}/auth/confirm?token_hash=...&type=recovery
// (see supabase/templates/recovery.html). Verifying the token hash signs the user in on this
// browser, whichever device asked for the email; then they choose the new password.
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get('token_hash');
  const type = request.nextUrl.searchParams.get('type');

  if (tokenHash && type === 'recovery') {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash });
    if (!error) redirect('/reset-password');
  }
  redirect('/login?error=link');
}
