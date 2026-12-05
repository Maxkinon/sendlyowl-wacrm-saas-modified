// ============================================================
// /api/integrations/webhooks — outbound webhooks from the dashboard
//
// GET  — endpoints + the event catalogue (admin+)
// POST — create an endpoint; returns the signing secret once (admin+)
//
// Same table and rules as the public API (/api/v1/webhooks).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { createServiceClient } from '@/lib/supabase/service';
import { encrypt } from '@/lib/whatsapp/encryption';
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_DESCRIPTIONS, normalizeEvents } from '@/lib/webhooks/events';
import {
  DASHBOARD_WEBHOOK_COLUMNS,
  checkWebhookUrl,
  generateWebhookSecret,
} from '@/lib/webhooks/endpoints';

const MAX_ENDPOINTS = 25;

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const { data, error } = await supabase
      .from('webhook_endpoints')
      .select(DASHBOARD_WEBHOOK_COLUMNS)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[api/integrations/webhooks] list error:', error);
      return NextResponse.json({ error: 'Failed to load webhooks' }, { status: 500 });
    }
    return NextResponse.json({
      data,
      events: WEBHOOK_EVENTS.map((e) => ({ id: e, description: WEBHOOK_EVENT_DESCRIPTIONS[e] })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { accountId, userId } = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });

    const urlCheck = checkWebhookUrl(body.url);
    if (!urlCheck.ok) return NextResponse.json({ error: urlCheck.message }, { status: 400 });
    const events = normalizeEvents(body.events);
    if (!events) return NextResponse.json({ error: 'Pick at least one event' }, { status: 400 });
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) || null : null;

    const admin = createServiceClient();
    const { count } = await admin
      .from('webhook_endpoints')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId);
    if ((count ?? 0) >= MAX_ENDPOINTS) {
      return NextResponse.json(
        { error: `A company can have at most ${MAX_ENDPOINTS} webhook endpoints` },
        { status: 400 }
      );
    }

    const secret = generateWebhookSecret();
    const { data, error } = await admin
      .from('webhook_endpoints')
      .insert({
        account_id: accountId,
        created_by: userId,
        name: name || null,
        description,
        url: urlCheck.url,
        secret: encrypt(secret),
        events,
      })
      .select(DASHBOARD_WEBHOOK_COLUMNS)
      .single();
    if (error || !data) {
      console.error('[api/integrations/webhooks] create error:', error);
      return NextResponse.json({ error: 'Failed to create webhook' }, { status: 500 });
    }
    return NextResponse.json({ data: { ...data, secret } }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
