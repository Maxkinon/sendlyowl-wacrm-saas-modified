// ============================================================
// POST /api/integrations/deliveries/[id] — resend an outbound
// delivery with the same body (same event id, so receivers that
// dedupe on `id` treat it as the same event). Admin+.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/commerce/orders';
import { createServiceClient } from '@/lib/supabase/service';
import { deliverToEndpoint } from '@/lib/webhooks/deliver';

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin');
    const { id } = await params;
    const notFound = NextResponse.json({ error: 'Delivery not found' }, { status: 404 });
    if (!isUuid(id)) return notFound;

    const db = createServiceClient();
    const { data: delivery } = await db
      .from('webhook_deliveries')
      .select('id, direction, endpoint_id, event, request_body')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!delivery || delivery.direction !== 'outbound' || !delivery.endpoint_id) return notFound;

    const { data: endpoint } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('id', delivery.endpoint_id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!endpoint) {
      return NextResponse.json({ error: 'The webhook for this delivery was deleted' }, { status: 404 });
    }

    const result = await deliverToEndpoint(
      db,
      accountId,
      endpoint,
      delivery.event as string,
      JSON.stringify(delivery.request_body)
    );
    return NextResponse.json({ data: result });
  } catch (err) {
    return toErrorResponse(err);
  }
}
