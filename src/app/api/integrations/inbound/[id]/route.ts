// ============================================================
// /api/integrations/inbound/[id]
//
// PATCH  — rename, change mapping, pause/resume, or rotate the URL
//          ({ rotate_token: true } — the old URL stops working)
// DELETE — remove the hook and its log
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { CommerceError, isUuid } from '@/lib/commerce/orders';
import { createServiceClient } from '@/lib/supabase/service';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  generateInboundToken,
  hashInboundToken,
  validateMapping,
  type InboundAction,
} from '@/lib/webhooks/inbound';
import { serializeInbound } from '@/lib/webhooks/inbound-url';

type Params = { params: Promise<{ id: string }> };

const COLUMNS =
  'id, name, action, mapping, token_encrypted, token_prefix, is_active, received_count, failure_count, last_received_at, created_at, phone_mode, default_country, template_config, last_payload, last_payload_at';

const notFound = () => NextResponse.json({ error: 'Inbound webhook not found' }, { status: 404 });

function parseSettings(body: Record<string, unknown>): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const out: Record<string, unknown> = {};
  if (body.phone_mode !== undefined) {
    if (!['plus', 'digits', 'country'].includes(String(body.phone_mode))) return { ok: false, error: 'Unknown phone format' };
    out.phone_mode = body.phone_mode;
  }
  if (body.default_country !== undefined) {
    const cc = String(body.default_country ?? '').replace(/\D/g, '');
    if (cc && !/^[1-9][0-9]{0,3}$/.test(cc)) return { ok: false, error: 'Country code should be 1–4 digits, e.g. 880 or 91' };
    out.default_country = cc || null;
  }
  if (body.template_config !== undefined) {
    const tc = (body.template_config ?? {}) as Record<string, unknown>;
    if (typeof tc !== 'object' || Array.isArray(tc)) return { ok: false, error: 'template_config must be an object' };
    out.template_config = {
      template_name: typeof tc.template_name === 'string' ? tc.template_name.slice(0, 200) : '',
      language: typeof tc.language === 'string' ? tc.language.slice(0, 20) : '',
      params: Array.isArray(tc.params) ? tc.params.slice(0, 20).map((p) => String(p ?? '').slice(0, 1000)) : [],
      tags: Array.isArray(tc.tags) ? tc.tags.slice(0, 20).map((p) => String(p ?? '').trim().slice(0, 50)).filter(Boolean) : [],
    };
  }
  if (out.phone_mode === 'country' && body.default_country !== undefined && !out.default_country) {
    return { ok: false, error: 'Enter the default country code' };
  }
  return { ok: true, value: out };
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });

    const db = createServiceClient();
    const { data: existing } = await db
      .from('inbound_webhooks')
      .select('id, action')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!existing) return notFound();

    const updates: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
      if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 });
      updates.name = name;
    }
    if (body.mapping !== undefined) {
      try {
        updates.mapping = validateMapping(existing.action as InboundAction, body.mapping);
      } catch (err) {
        if (err instanceof CommerceError) return NextResponse.json({ error: err.message }, { status: 400 });
        throw err;
      }
    }
    if (typeof body.is_active === 'boolean') {
      updates.is_active = body.is_active;
      if (body.is_active) updates.failure_count = 0;
    }
    const settings = parseSettings(body);
    if (!settings.ok) return NextResponse.json({ error: settings.error }, { status: 400 });
    Object.assign(updates, settings.value);
    if (body.rotate_token === true) {
      const token = generateInboundToken();
      updates.token_hash = hashInboundToken(token);
      updates.token_encrypted = encrypt(token);
      updates.token_prefix = token.slice(0, 10);
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const { data, error } = await db
      .from('inbound_webhooks')
      .update(updates)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(COLUMNS)
      .single();
    if (error || !data) {
      console.error('[api/integrations/inbound] update error:', error);
      return NextResponse.json({ error: 'Failed to update inbound webhook' }, { status: 500 });
    }
    return NextResponse.json({ data: serializeInbound(data as Record<string, unknown>, request) });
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
      .from('inbound_webhooks')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) {
      console.error('[api/integrations/inbound] delete error:', error);
      return NextResponse.json({ error: 'Failed to delete inbound webhook' }, { status: 500 });
    }
    if (!count) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
