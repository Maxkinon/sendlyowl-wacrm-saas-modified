// ============================================================
// /api/integrations/razorpay — the company's own Razorpay account
//
// GET    — connection status (never the secrets) + webhook URL
// PUT    — connect / update { key_id, key_secret, webhook_secret? };
//          the key pair is checked against Razorpay first
// DELETE — disconnect
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  encryptSecrets,
  isRazorpayKeyId,
  loadRazorpay,
  razorpayMode,
  verifyRazorpayKeys,
} from '@/lib/integrations/razorpay';
import { createServiceClient } from '@/lib/supabase/service';
import { publicBaseUrl } from '@/lib/webhooks/inbound-url';

function webhookUrl(request: NextRequest, accountId: string) {
  return `${publicBaseUrl(request)}/api/hooks/razorpay/${accountId}`;
}

export async function GET(request: NextRequest) {
  try {
    const { accountId } = await requireRole('admin');
    const db = createServiceClient();
    const { data } = await db
      .from('account_integrations')
      .select('config, is_active, updated_at')
      .eq('account_id', accountId)
      .eq('provider', 'razorpay')
      .maybeSingle();
    const creds = data ? await loadRazorpay(db, accountId) : null;
    const config = (data?.config ?? {}) as { key_id?: string; mode?: string };
    return NextResponse.json({
      data: {
        connected: Boolean(data?.is_active && creds),
        key_id: config.key_id ?? null,
        mode: config.mode ?? null,
        has_webhook_secret: Boolean(creds?.webhookSecret),
        updated_at: data?.updated_at ?? null,
        webhook_url: webhookUrl(request, accountId),
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const { accountId, userId } = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Request body must be JSON' }, { status: 400 });

    const keyId = typeof body.key_id === 'string' ? body.key_id.trim() : '';
    if (!isRazorpayKeyId(keyId)) {
      return NextResponse.json(
        { error: 'Key ID should look like rzp_test_… or rzp_live_…' },
        { status: 400 }
      );
    }
    const db = createServiceClient();
    const current = await loadRazorpay(db, accountId);

    // Blank secret on update = keep the stored one (same key id only).
    let keySecret = typeof body.key_secret === 'string' ? body.key_secret.trim() : '';
    if (!keySecret && current && current.keyId === keyId) keySecret = current.keySecret;
    if (!keySecret) return NextResponse.json({ error: 'Key secret is required' }, { status: 400 });

    let webhookSecret: string | null =
      typeof body.webhook_secret === 'string' ? body.webhook_secret.trim() || null : null;
    if (!webhookSecret && body.webhook_secret === undefined) webhookSecret = current?.webhookSecret ?? null;

    if (!(await verifyRazorpayKeys(keyId, keySecret))) {
      return NextResponse.json(
        { error: 'Razorpay did not accept these keys. Check the key ID and secret.' },
        { status: 400 }
      );
    }

    const { error } = await db.from('account_integrations').upsert(
      {
        account_id: accountId,
        provider: 'razorpay',
        is_active: true,
        config: { key_id: keyId, mode: razorpayMode(keyId) },
        secrets: encryptSecrets(keySecret, webhookSecret),
        connected_by: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id,provider' }
    );
    if (error) {
      console.error('[api/integrations/razorpay] save error:', error);
      return NextResponse.json({ error: 'Failed to save Razorpay settings' }, { status: 500 });
    }
    return NextResponse.json({
      data: {
        connected: true,
        key_id: keyId,
        mode: razorpayMode(keyId),
        has_webhook_secret: Boolean(webhookSecret),
        webhook_url: webhookUrl(request, accountId),
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin');
    const { error } = await createServiceClient()
      .from('account_integrations')
      .delete()
      .eq('account_id', accountId)
      .eq('provider', 'razorpay');
    if (error) {
      console.error('[api/integrations/razorpay] delete error:', error);
      return NextResponse.json({ error: 'Failed to disconnect Razorpay' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
