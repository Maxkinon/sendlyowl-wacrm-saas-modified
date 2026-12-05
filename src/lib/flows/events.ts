// ============================================================
// Business events → Flows. Thin adapter between the shared event
// context (automations shape) and the flow engine's event start.
// ============================================================
import type { AutomationContext } from '@/lib/automations/engine';
import { startFlowsForEvent } from './engine';
import { FLOW_EVENT_TRIGGERS, type FlowEventTrigger } from './types';

export async function dispatchFlowEvent(input: {
  accountId: string;
  trigger: string;
  contactId: string | null;
  context: AutomationContext;
}): Promise<void> {
  if (!(FLOW_EVENT_TRIGGERS as readonly string[]).includes(input.trigger)) return;
  const c = input.context;
  await startFlowsForEvent({
    accountId: input.accountId,
    trigger: input.trigger as FlowEventTrigger,
    contactId: input.contactId,
    inboundWebhookId: c.inbound_webhook_id,
    toStatus: c.to_status,
    scope: {
      event: c.event,
      order: c.order ?? null,
      booking: c.booking ?? null,
      ticket: c.ticket ?? null,
      order_id: (c.order?.id as string | undefined) ?? null,
    },
  });
}
