// ============================================================
// Business events → outgoing webhooks + Automations + Flows.
//
// One place every source (dashboard routes, incoming webhooks,
// Razorpay) calls when an order/booking/ticket changes or a webhook
// arrives, so all three consumers always see the same events.
//
// Everything runs in `after()` with the service role: the response is
// not delayed, and the caller's role doesn't limit what automations
// may do. Never throws.
// ============================================================
import { after } from 'next/server';
import { runAutomationsForTrigger, type AutomationContext } from '@/lib/automations/engine';
import { bookingScope, orderScope } from '@/lib/automations/variables';
import { createServiceClient } from '@/lib/supabase/service';
import { dispatchFlowEvent } from '@/lib/flows/events';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';
import type { WebhookEvent } from '@/lib/webhooks/events';
import type { AutomationTriggerType } from '@/types';

type Row = Record<string, unknown>;

function contactIdOf(row: Row | null | undefined): string | null {
  if (!row) return null;
  const direct = row.contact_id;
  if (typeof direct === 'string') return direct;
  const nested = (row.contact as Row | null | undefined)?.id;
  return typeof nested === 'string' ? nested : null;
}

function later(task: () => Promise<unknown>): void {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.error('[events] task failed:', err);
      }
    });
  } catch (err) {
    // Outside a request (scripts/tests): skip.
    console.warn('[events] skipped outside request scope:', err instanceof Error ? err.message : err);
  }
}

interface FireInput {
  accountId: string;
  /** Omit to only notify outgoing webhooks. */
  trigger?: AutomationTriggerType;
  contactId: string | null;
  context: AutomationContext;
  webhook?: { event: WebhookEvent; data: unknown };
}

/** Run outgoing webhook, automations and flows for one event. */
export function fireBusinessEvent(input: FireInput): void {
  later(async () => {
    const db = createServiceClient();
    const context: AutomationContext = {
      ...input.context,
      allow_new_conversation: true,
    };
    await Promise.allSettled([
      input.webhook
        ? dispatchWebhookEvent(db, input.accountId, input.webhook.event, input.webhook.data)
        : Promise.resolve(),
      input.trigger
        ? runAutomationsForTrigger({
            accountId: input.accountId,
            triggerType: input.trigger,
            contactId: input.contactId,
            context,
          })
        : Promise.resolve(),
      input.trigger
        ? dispatchFlowEvent({
            accountId: input.accountId,
            trigger: input.trigger,
            contactId: input.contactId,
            context,
          })
        : Promise.resolve(),
    ]);
  });
}

async function accountTimeZone(accountId: string): Promise<string | undefined> {
  const { data } = await createServiceClient()
    .from('accounts')
    .select('timezone')
    .eq('id', accountId)
    .maybeSingle();
  return (data?.timezone as string | null) ?? undefined;
}

// ── Orders ──────────────────────────────────────────────────

export function orderCreated(accountId: string, order: Row): void {
  fireBusinessEvent({
    accountId,
    trigger: 'order_created',
    contactId: contactIdOf(order),
    context: { order: orderScope(order), to_status: String(order.status ?? '') },
    webhook: { event: 'order.created', data: order },
  });
}

/**
 * Order changed. Always sends `order.updated` to outgoing webhooks;
 * starts status / payment automations only when those fields moved.
 */
export function orderUpdated(accountId: string, before: Row, after: Row): void {
  const contactId = contactIdOf(after);
  const scope = orderScope(after);
  const previous = { status: before.status, payment_status: before.payment_status, total: before.total };
  fireBusinessEvent({
    accountId,
    trigger: before.status !== after.status ? 'order_status_changed' : undefined,
    contactId,
    context: { order: scope, to_status: String(after.status) },
    webhook: { event: 'order.updated', data: { ...after, previous } },
  });
  if (before.payment_status !== after.payment_status) {
    fireBusinessEvent({
      accountId,
      trigger: 'payment_status_changed',
      contactId,
      context: { order: scope, to_status: String(after.payment_status) },
    });
  }
}

// ── Bookings ────────────────────────────────────────────────

export function bookingCreated(accountId: string, booking: Row): void {
  later(async () => {
    const tz = (booking.time_zone as string | null) ?? (await accountTimeZone(accountId));
    fireBusinessEvent({
      accountId,
      trigger: 'booking_created',
      contactId: contactIdOf(booking),
      context: { booking: bookingScope(booking, tz), to_status: String(booking.status ?? '') },
      webhook: { event: 'booking.created', data: booking },
    });
  });
}

export function bookingUpdated(accountId: string, before: Row, after: Row): void {
  later(async () => {
    const tz = (after.time_zone as string | null) ?? (await accountTimeZone(accountId));
    fireBusinessEvent({
      accountId,
      trigger: before.status !== after.status ? 'booking_status_changed' : undefined,
      contactId: contactIdOf(after),
      context: { booking: bookingScope(after, tz), to_status: String(after.status) },
      webhook: {
        event: 'booking.updated',
        data: { ...after, previous: { status: before.status, starts_at: before.starts_at, ends_at: before.ends_at } },
      },
    });
  });
}

// ── Tickets ─────────────────────────────────────────────────

export function ticketCreated(accountId: string, ticket: Row): void {
  fireBusinessEvent({
    accountId,
    trigger: 'ticket_created',
    contactId: contactIdOf(ticket),
    context: { ticket },
    webhook: { event: 'ticket.created', data: ticket },
  });
}

// ── Incoming webhooks ───────────────────────────────────────

export function webhookReceived(input: {
  accountId: string;
  inboundWebhookId: string;
  payload: unknown;
  contactId: string | null;
  order?: Row | null;
  booking?: Row | null;
  ticket?: Row | null;
}): void {
  fireBusinessEvent({
    accountId: input.accountId,
    trigger: 'webhook_received',
    contactId: input.contactId,
    context: {
      inbound_webhook_id: input.inboundWebhookId,
      event: input.payload,
      order: orderScope(input.order ?? null),
      booking: bookingScope(input.booking ?? null),
      ticket: input.ticket ?? null,
    },
  });
}
