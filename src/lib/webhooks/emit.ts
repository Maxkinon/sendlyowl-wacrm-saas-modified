// ============================================================
// Fire an outbound webhook event from a route handler without
// delaying the response.
//
// Delivery runs in `after()` (next/server) with the service-role
// client: the caller may be an agent who can't update
// webhook_endpoints counters under RLS, and the inbound-hook route
// has no user session at all.
// ============================================================
import { after } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';
import type { WebhookEvent } from '@/lib/webhooks/events';

export function emitWebhookEvent(accountId: string, event: WebhookEvent, data: unknown): void {
  try {
    after(() => dispatchWebhookEvent(createServiceClient(), accountId, event, data));
  } catch (err) {
    // Outside a request scope (scripts, tests): skip rather than crash.
    console.warn('[webhooks] emit skipped:', err instanceof Error ? err.message : err);
  }
}
