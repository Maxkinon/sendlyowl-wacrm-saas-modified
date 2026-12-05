// ============================================================
// /api/integrations/inbound — inbound webhooks (admin+)
//
// GET  — hooks with their full URL, plus presets and field lists
// POST — create a hook { name, action, mapping? | preset? }
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { CommerceError } from '@/lib/commerce/orders';
import { createServiceClient } from '@/lib/supabase/service';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  ACTION_FIELDS,
  INBOUND_ACTIONS,
  INBOUND_PRESETS,
  generateInboundToken,
  hashInboundToken,
  validateMapping,
  type InboundAction,
} from '@/lib/webhooks/inbound';
import { serializeInbound } from '@/lib/webhooks/inbound-url';

const MAX_HOOKS = 25;
const COLUMNS =
  'id, name, action, mapping, token_encrypted, token_prefix, is_active, received_count, failure_count, last_received_at, created_at, phone_mode, default_country, template_config, last_payload, last_payload_at';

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

export async function GET(request: NextRequest) {
  try {
    const { accountId } = await requireRole('admin');
    const { data, error } = await createServiceClient()
      .from('inbound_webhooks')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[api/integrations/inbound] list error:', error);
      return NextResponse.json({ error: 'Failed to load inbound webhooks' }, { status: 500 });
    }
    return NextResponse.json({
      data: (data ?? []).map((r) => serializeInbound(r as Record<string, unknown>, request)),
      actions: INBOUND_ACTIONS.map((a) => ({ id: a, fields: ACTION_FIELDS[a] })),
      presets: INBOUND_PRESETS,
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

    const preset = INBOUND_PRESETS.find((p) => p.id === body.preset);
    const action = (preset?.action ?? body.action) as InboundAction;
    if (!(INBOUND_ACTIONS as readonly string[]).includes(action)) {
      return NextResponse.json({ error: 'Pick what this webhook should create' }, { status: 400 });
    }
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 });

    let mapping;
    try {
      mapping = validateMapping(action, body.mapping ?? preset?.mapping ?? {});
    } catch (err) {
      if (err instanceof CommerceError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }

    const settings = parseSettings(body);
    if (!settings.ok) return NextResponse.json({ error: settings.error }, { status: 400 });

    const db = createServiceClient();
    const { count } = await db
      .from('inbound_webhooks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId);
    if ((count ?? 0) >= MAX_HOOKS) {
      return NextResponse.json(
        { error: `A company can have at most ${MAX_HOOKS} inbound webhooks` },
        { status: 400 }
      );
    }

    const token = generateInboundToken();
    const { data, error } = await db
      .from('inbound_webhooks')
      .insert({
        account_id: accountId,
        created_by: userId,
        name,
        action,
        mapping,
        token_hash: hashInboundToken(token),
        token_encrypted: encrypt(token),
        token_prefix: token.slice(0, 10),
        ...settings.value,
      })
      .select(COLUMNS)
      .single();
    if (error || !data) {
      console.error('[api/integrations/inbound] create error:', error);
      return NextResponse.json({ error: 'Failed to create inbound webhook' }, { status: 500 });
    }
    return NextResponse.json(
      { data: serializeInbound(data as Record<string, unknown>, request) },
      { status: 201 }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
