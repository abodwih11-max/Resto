import { NextResponse } from 'next/server';
import { currentAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { supabaseProofStorage } from '@/lib/integrations/billing-storage';
import { isUuid } from '@/lib/owner/ids';
import { getPaymentProof } from '@/lib/services/billing';

type Context = { params: Promise<{ id: string; paymentId: string }> };

const notFound = () => new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });

// A payment's proof, from the private bucket, for the platform admin only (read with the admin's
// own session: Storage policies decide). Pictures open in the browser; PDFs are downloaded, and
// nothing here may run as a page of the platform (sandbox, no content sniffing).
export async function GET(_request: Request, { params }: Context) {
  const { id, paymentId } = await params;
  if (!isUuid(id) || !isUuid(paymentId)) return notFound();
  if (!(await currentAdmin())) return notFound();

  const supabase = await createServerSupabase();
  const proof = await getPaymentProof(supabase, paymentId);
  if (!proof.ok || !proof.data || proof.data.restaurant_id !== id) return notFound();
  const file = await supabaseProofStorage(supabase).download(proof.data.path);
  if (!file) return notFound();

  const pdf = proof.data.path.endsWith('.pdf');
  return new NextResponse(Buffer.from(file.bytes), {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'image/webp',
      'Content-Disposition': `${pdf ? 'attachment' : 'inline'}; filename="payment-${paymentId.slice(0, 8)}.${pdf ? 'pdf' : 'webp'}"`,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
