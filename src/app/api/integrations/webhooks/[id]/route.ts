// ============================================================
// /api/integrations/webhooks/[id]
//
// PATCH  — edit name/description/url/events, pause/resume, or
//          rotate the secret ({ rotate_secret: true } → new secret
//          returned once). Re-enabling resets the failure streak.
// DELETE — remove the endpoint (and its delivery log)
// POST   — send a test event ("webhook.test") right now
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/commerce/orders';
import { createServiceClient } from '@/lib/supabase/service';
import { encrypt } from '@/lib/whatsapp/encryption';
import { buildPayload, deliverToEndpoint } from '@/lib/webhooks/deliver';
import { normalizeEvents } from '@/lib/webhooks/events';
import {
  DASHBOARD_WEBHOOK_COLUMNS,
  checkWebhookUrl,
  generateWebhookSecret,
} from '@/lib/webhooks/endpoints';

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: 'Webhook not found' }, { status: 404 });

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });

    const updates: Record<string, unknown> = {};
    if (body.url !== undefined) {
      const check = checkWebhookUrl(body.url);
      if (!check.ok) return NextResponse.json({ error: check.message }, { status: 400 });
      updates.url = check.url;
    }
    if (body.events !== undefined) {
      const events = normalizeEvents(body.events);
      if (!events) return NextResponse.json({ error: 'Pick at least one event' }, { status: 400 });
      updates.events = events;
    }
    if (body.name !== undefined) {
      updates.name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) || null : null;
    }
    if (body.description !== undefined) {
      updates.description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 500) || null : null;
    }
    if (typeof body.is_active === 'boolean') {
      updates.is_active = body.is_active;
      if (body.is_active) updates.failure_count = 0;
    }
    let secret: string | null = null;
    if (body.rotate_secret === true) {
      secret = generateWebhookSecret();
      updates.secret = encrypt(secret);
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const { data, error } = await createServiceClient()
      .from('webhook_endpoints')
      .update(updates)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(DASHBOARD_WEBHOOK_COLUMNS)
      .maybeSingle();
    if (error) {
      console.error('[api/integrations/webhooks] update error:', error);
      return NextResponse.json({ error: 'Failed to update webhook' }, { status: 500 });
    }
    if (!data) return notFound();
    return NextResponse.json({ data: secret ? { ...data, secret } : data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const { error, count } = await createServiceClient()
      .from('webhook_endpoints')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) {
      console.error('[api/integrations/webhooks] delete error:', error);
      return NextResponse.json({ error: 'Failed to delete webhook' }, { status: 500 });
    }
    if (!count) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const { accountId, account } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const db = createServiceClient();
    const { data: row } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!row) return notFound();

    const payload = buildPayload(accountId, 'webhook.test', {
      message: 'This is a test delivery from Sendly.',
      company: account.name,
    });
    const result = await deliverToEndpoint(db, accountId, row, 'webhook.test', payload);
    return NextResponse.json({ data: result });
  } catch (err) {
    return toErrorResponse(err);
  }
}
