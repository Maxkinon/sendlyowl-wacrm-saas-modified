// ============================================================
// POST /api/hooks/in/[token] — public inbound webhook receiver.
//
// The token in the URL is the credential (like Slack incoming
// webhooks): we look it up by SHA-256 hash, run the hook's action on
// the JSON body, log the request, and emit the matching outbound
// event (so an inbound Shopify order can fan out to other tools).
//
// Status codes, chosen so senders retry only when it can help:
//   200 created/updated · 404 unknown or paused hook · 413 too large
//   415 not JSON · 422 payload missing/invalid fields · 429 too many
//   500 our side (senders will retry)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { CommerceError } from '@/lib/commerce/orders';
import { ContactError } from '@/lib/api/v1/contacts';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { createServiceClient } from '@/lib/supabase/service';
import {
  bookingCreated,
  orderCreated,
  ticketCreated,
  webhookReceived,
} from '@/lib/events/business';
import { emitWebhookEvent } from '@/lib/webhooks/emit';
import {
  INBOUND_TOKEN_PREFIX,
  hashInboundToken,
  resolveField,
  runInboundAction,
  type InboundHook,
} from '@/lib/webhooks/inbound';

const MAX_BODY_BYTES = 256 * 1024;
const LOG_BODY_BYTES = 20 * 1024;
const PER_HOOK_LIMIT = { limit: 120, windowMs: 60_000 };

type Params = { params: Promise<{ token: string }> };

export async function GET() {
  // Some tools "ping" a URL before saving it.
  return NextResponse.json({ ok: true, message: 'Send a POST with a JSON body.' });
}

export async function POST(request: NextRequest, { params }: Params) {
  const { token } = await params;
  const notFound = NextResponse.json({ ok: false, error: 'Unknown webhook' }, { status: 404 });
  if (!token || !token.startsWith(INBOUND_TOKEN_PREFIX) || token.length > 100) return notFound;

  const db = createServiceClient();
  const { data: hook } = await db
    .from('inbound_webhooks')
    .select('id, account_id, action, mapping, is_active, phone_mode, default_country, template_config')
    .eq('token_hash', hashInboundToken(token))
    .maybeSingle();
  if (!hook || !hook.is_active) return notFound;

  const limited = checkRateLimit(`inbound-hook:${hook.id}`, PER_HOOK_LIMIT);
  if (!limited.success) return rateLimitResponse(limited);

  const started = Date.now();
  let dedupeKey: string | null = null;
  const log = async (
    success: boolean,
    statusCode: number,
    error: string | null,
    body: unknown,
    response: unknown
  ) => {
    try {
      let requestBody: unknown = body;
      const raw = typeof body === 'string' ? body : JSON.stringify(body ?? null);
      if (raw.length > LOG_BODY_BYTES) requestBody = { truncated: true, bytes: raw.length };
      else if (typeof body === 'string') requestBody = { raw: body };
      await db.from('webhook_deliveries').insert({
        account_id: hook.account_id,
        direction: 'inbound',
        inbound_id: hook.id,
        event: hook.action,
        success,
        status_code: statusCode,
        error,
        duration_ms: Date.now() - started,
        request_body: requestBody,
        response_body: JSON.stringify(response).slice(0, 2000),
        dedupe_key: success ? dedupeKey : null,
      });
      await db.rpc('record_inbound_webhook', { p_id: hook.id, p_success: success });
    } catch (err) {
      console.error('[hooks/in] log failed:', err);
    }
  };

  const respond = async (status: number, payload: Record<string, unknown>, body: unknown) => {
    await log(status < 300, status, status < 300 ? null : String(payload.error ?? ''), body, payload);
    return NextResponse.json(payload, { status });
  };

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY_BYTES) {
    return respond(413, { ok: false, error: 'Body is larger than 256 KB' }, null);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return respond(413, { ok: false, error: 'Body is larger than 256 KB' }, null);
  }

  let payload: unknown;
  const contentType = request.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('application/x-www-form-urlencoded')) {
      payload = Object.fromEntries(new URLSearchParams(raw));
    } else {
      payload = JSON.parse(raw);
    }
  } catch {
    return respond(415, { ok: false, error: 'Body must be JSON or form-encoded' }, raw);
  }
  if (!payload || typeof payload !== 'object') {
    return respond(422, { ok: false, error: 'Body must be a JSON object' }, payload);
  }

  // Keep the latest body so the mapping editor can offer its fields.
  await db
    .from('inbound_webhooks')
    .update({ last_payload: payload, last_payload_at: new Date().toISOString() })
    .eq('id', hook.id);

  // Same external id (transaction id, order id…) twice → handled once.
  const ext = resolveField(payload, 'external_id', (hook as InboundHook).mapping ?? {});
  if (ext !== undefined && ext !== null && String(ext).trim() !== '' && typeof ext !== 'object') {
    dedupeKey = String(ext).slice(0, 200);
    if (hook.action === 'event.only' || hook.action === 'message.send_template') {
      const { data: seen } = await db
        .from('webhook_deliveries')
        .select('id')
        .eq('inbound_id', hook.id)
        .eq('dedupe_key', dedupeKey)
        .eq('success', true)
        .limit(1);
      if (seen && seen.length) {
        dedupeKey = null; // don't write a second row with the same key
        return respond(200, { ok: true, duplicate: true, created: false }, payload);
      }
    }
  }

  try {
    const result = await runInboundAction(db, hook as InboundHook, payload);
    // A repeat order/booking (same external id) is logged without the
    // key; the unique index keeps one successful row per key.
    if (!result.created && hook.action !== 'event.only') dedupeKey = null;
    const accountId = hook.account_id;
    const contactId = result.contact?.id ?? null;
    if (result.contact?.created) {
      emitWebhookEvent(accountId, 'contact.created', { id: result.contact.id });
    }
    if (result.created) {
      if (result.type === 'order') orderCreated(accountId, result.record);
      if (result.type === 'booking') bookingCreated(accountId, result.record);
      if (result.type === 'ticket') ticketCreated(accountId, result.record);
    }
    // Every request (new or repeat record) can start automations/flows.
    // A template sent by this hook itself is not sent again by them
    // unless the tenant builds one that does.
    webhookReceived({
      accountId,
      inboundWebhookId: hook.id,
      payload,
      contactId,
      order: result.type === 'order' ? result.record : null,
      booking: result.type === 'booking' ? result.record : null,
      ticket: result.type === 'ticket' ? result.record : null,
    });
    return respond(
      200,
      { ok: true, type: result.type, id: result.id, created: result.created },
      payload
    );
  } catch (err) {
    if (err instanceof CommerceError || err instanceof ContactError) {
      const status = err.status >= 500 ? 500 : err.status === 404 || err.status === 400 ? 422 : err.status;
      const message = status >= 500 ? 'Something went wrong on our side' : err.message;
      if (status >= 500) console.error('[hooks/in] action failed:', err.message);
      return respond(status, { ok: false, error: message }, payload);
    }
    console.error('[hooks/in] unexpected error:', err);
    return respond(500, { ok: false, error: 'Something went wrong on our side' }, payload);
  }
}
