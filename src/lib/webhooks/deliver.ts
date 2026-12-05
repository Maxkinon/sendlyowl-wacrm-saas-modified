// ============================================================
// Outbound webhook delivery.
//
// `dispatchWebhookEvent` finds the account's active endpoints
// subscribed to an event, signs one JSON payload, and POSTs it to
// each in parallel. It is best-effort and never throws — callers fire
// it from the inbound webhook's `after()` block, where a failed
// delivery must not affect the 200 OK returned to Meta.
//
// Delivery semantics (documented in docs/public-api.md):
//   - At-most-once per event, single attempt with a short timeout.
//   - Each consecutive failure bumps `failure_count`; once it crosses
//     MAX_CONSECUTIVE_FAILURES the endpoint is auto-disabled
//     (`is_active = false`) so a dead sink stops being hit. A success
//     resets the counter and stamps `last_delivery_at`.
//   - Durable retry-with-backoff would need a queue/worker (a
//     follow-up); in-process retries inside `after()` would burn the
//     route's duration budget without a real durability guarantee.
// ============================================================

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt } from '@/lib/whatsapp/encryption';
import { buildSignatureHeader } from '@/lib/webhooks/sign';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import type { WebhookEvent } from '@/lib/webhooks/events';

/** Per-endpoint HTTP timeout. Kept short — this runs in `after()`. */
export const DELIVERY_TIMEOUT_MS = 5000;

/** Auto-disable an endpoint after this many consecutive failures. */
export const MAX_CONSECUTIVE_FAILURES = 15;

export interface EndpointRow {
  id: string;
  url: string;
  secret: string;
}

/**
 * Deliver `event` (+ `data`) to every active endpoint of `accountId`
 * subscribed to it. Never throws.
 */
export async function dispatchWebhookEvent(
  db: SupabaseClient,
  accountId: string,
  event: WebhookEvent,
  data: unknown
): Promise<void> {
  try {
    const { data: rows, error } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .contains('events', [event]);

    if (error || !rows || rows.length === 0) return;

    // Sign the exact bytes we send so a receiver can recompute the
    // HMAC over the raw request body. `id` is a per-delivery uuid the
    // receiver can dedupe on (deliveries are at-least-once and may
    // repeat / arrive out of order).
    const payload = buildPayload(accountId, event, data);
    const tsSeconds = Math.floor(Date.now() / 1000);

    await Promise.allSettled(
      (rows as EndpointRow[]).map((row) =>
        deliverOne(db, accountId, row, event, payload, tsSeconds)
      )
    );
  } catch (err) {
    // Never let a delivery problem bubble into the webhook response.
    console.error('[webhooks] dispatch failed:', err);
  }
}

export interface DeliveryResult {
  success: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number;
}

const LOG_BODY_LIMIT = 2000;

/**
 * Write one row to `webhook_deliveries`. Best-effort: the log must
 * never break delivery (and test doubles may not implement insert).
 */
async function logDelivery(
  db: SupabaseClient,
  accountId: string,
  endpointId: string,
  event: string,
  payload: string,
  result: DeliveryResult,
  responseBody: string | null
): Promise<void> {
  try {
    const { error } = await db.from('webhook_deliveries').insert({
      account_id: accountId,
      direction: 'outbound',
      endpoint_id: endpointId,
      event,
      success: result.success,
      status_code: result.statusCode,
      error: result.error,
      duration_ms: result.durationMs,
      request_body: JSON.parse(payload),
      response_body: responseBody ? responseBody.slice(0, LOG_BODY_LIMIT) : null,
    });
    if (error) return;
    // Prune old rows now and then rather than on every write.
    if (Math.random() < 0.02) {
      await db.rpc('prune_webhook_deliveries', { p_account: accountId, p_keep_days: 30 });
    }
  } catch {
    // ignore
  }
}

/**
 * POST an already-built payload to one endpoint and log the attempt.
 * Used by dispatch, the dashboard "Send test" button and "Resend".
 */
export async function deliverToEndpoint(
  db: SupabaseClient,
  accountId: string,
  row: EndpointRow,
  event: string,
  payload: string
): Promise<DeliveryResult> {
  return deliverOne(db, accountId, row, event, payload, Math.floor(Date.now() / 1000));
}

/** Build the signed JSON body for one event. */
export function buildPayload(accountId: string, event: string, data: unknown): string {
  return JSON.stringify({
    id: randomUUID(),
    event,
    occurred_at: new Date().toISOString(),
    account_id: accountId,
    data,
  });
}

async function deliverOne(
  db: SupabaseClient,
  accountId: string,
  row: EndpointRow,
  event: string,
  payload: string,
  tsSeconds: number
): Promise<DeliveryResult> {
  const started = Date.now();
  const finish = async (
    success: boolean,
    statusCode: number | null,
    error: string | null,
    responseBody: string | null = null
  ): Promise<DeliveryResult> => {
    const result = { success, statusCode, error, durationMs: Date.now() - started };
    await logDelivery(db, accountId, row.id, event, payload, result, responseBody);
    return result;
  };

  // SSRF guard: refuse to POST to a host that resolves to a private /
  // loopback / link-local address. Counts as a failure so a
  // misconfigured internal URL surfaces and eventually auto-disables.
  if (!(await isDeliverableUrl(row.url))) {
    console.warn('[webhooks] refusing non-public delivery target for', row.id);
    await recordFailure(db, row);
    return finish(false, null, 'URL resolves to a private or unreachable address');
  }

  let secret: string;
  try {
    secret = decrypt(row.secret);
  } catch (err) {
    // A row whose secret can't be decrypted can never produce a valid
    // signature — count it as a failure so it eventually auto-disables.
    console.error('[webhooks] secret decrypt failed for', row.id, err);
    await recordFailure(db, row);
    return finish(false, null, 'Signing secret could not be decrypted');
  }

  let statusCode: number | null = null;
  let responseBody: string | null = null;
  try {
    const signature = buildSignatureHeader(payload, secret, tsSeconds);
    const res = await fetch(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Sendly-Webhooks/1.0',
        'X-Wacrm-Event': event,
        'X-Wacrm-Webhook-Id': row.id,
        'X-Wacrm-Signature': signature,
        // Same values under the product name.
        'X-Sendly-Event': event,
        'X-Sendly-Webhook-Id': row.id,
        'X-Sendly-Signature': signature,
      },
      body: payload,
      // Do NOT follow redirects — a public URL could 3xx-bounce to an
      // internal address, bypassing the SSRF check above. A 3xx is a
      // misconfiguration; treat it as a failure.
      redirect: 'manual',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    statusCode = typeof res.status === 'number' ? res.status : null;
    try {
      responseBody = typeof res.text === 'function' ? await res.text() : null;
    } catch {
      responseBody = null;
    }

    if (!res.ok) throw new Error(`endpoint responded ${res.status}`);

    // Success: clear the failure streak.
    await db
      .from('webhook_endpoints')
      .update({ failure_count: 0, last_delivery_at: new Date().toISOString() })
      .eq('id', row.id);
    return finish(true, statusCode, null, responseBody);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[webhooks] delivery to ${row.id} failed:`, message);
    await recordFailure(db, row);
    return finish(false, statusCode, message, responseBody);
  }
}

async function recordFailure(db: SupabaseClient, row: EndpointRow): Promise<void> {
  // Atomic increment (+ auto-disable at the threshold) via a SQL
  // function — a read-modify-write here would lose increments when two
  // deliveries to the same endpoint run concurrently (e.g.
  // conversation.created + message.received for one inbound message),
  // so a dead endpoint might never reach the disable threshold.
  const { error } = await db.rpc('record_webhook_failure', {
    endpoint_id: row.id,
    max_failures: MAX_CONSECUTIVE_FAILURES,
  });
  if (error) {
    console.error('[webhooks] record_webhook_failure failed for', row.id, error);
  }
}
