// ============================================================
// GET /api/integrations/deliveries — webhook activity log (admin+)
//
// ?endpoint_id= | ?inbound_id= | ?direction=outbound|inbound
// ?status=success|failed, ?limit (max 100), ?before=<created_at>
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/commerce/orders';

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const sp = request.nextUrl.searchParams;
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit') ?? 50) || 50));

    let query = supabase
      .from('webhook_deliveries')
      .select(
        'id, direction, endpoint_id, inbound_id, event, success, status_code, error, duration_ms, request_body, response_body, created_at'
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(limit);

    const endpointId = sp.get('endpoint_id');
    if (endpointId && isUuid(endpointId)) query = query.eq('endpoint_id', endpointId);
    const inboundId = sp.get('inbound_id');
    if (inboundId && isUuid(inboundId)) query = query.eq('inbound_id', inboundId);
    const direction = sp.get('direction');
    if (direction === 'outbound' || direction === 'inbound') query = query.eq('direction', direction);
    const status = sp.get('status');
    if (status === 'success') query = query.eq('success', true);
    if (status === 'failed') query = query.eq('success', false);
    const before = sp.get('before');
    if (before && !Number.isNaN(new Date(before).getTime())) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) {
      console.error('[api/integrations/deliveries] list error:', error);
      return NextResponse.json({ error: 'Failed to load activity' }, { status: 500 });
    }
    return NextResponse.json({ data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
