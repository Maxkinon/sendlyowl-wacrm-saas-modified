# Webhooks and integrations

Tenants manage these in **Integrations** (`/integrations`, admin or owner).

## Outgoing webhooks

Sendly POSTs a signed JSON event to an `https://` URL when something happens.

| Event | When |
| --- | --- |
| `message.received` | A customer sent a message |
| `message.status_updated` | A sent message was delivered, read or failed |
| `conversation.created` | A new conversation started |
| `contact.created` | A contact was added (public API or incoming webhook) |
| `order.created` / `order.updated` | An order was created / its status, payment or items changed |
| `booking.created` / `booking.updated` | A booking was made / rescheduled, confirmed, completed or cancelled |
| `ticket.created` / `ticket.updated` | A ticket was opened / its status, priority or assignee changed |
| `webhook.test` | The "Test" button |

Body:

```json
{ "id": "<uuid, dedupe on this>", "event": "order.created", "occurred_at": "…", "account_id": "…", "data": { … } }
```

Headers: `X-Sendly-Event`, `X-Sendly-Webhook-Id`, `X-Sendly-Signature: t=<unix>,v1=<hex>`
(also sent as `X-Wacrm-*` for older receivers). `v1` is HMAC-SHA256 of `"<t>.<raw body>"`
with the endpoint's signing secret. Reject anything older than 5 minutes.

Delivery: one attempt, 5 s timeout, no redirects, private/loopback targets refused.
After 15 failures in a row the endpoint turns itself off. Every attempt is logged
(30 days) under **Activity**, where any outgoing delivery can be resent with the same body.

Code: `src/lib/webhooks/deliver.ts`, `emit.ts`, routes under `src/app/api/integrations/`.

## Incoming webhooks

Each incoming webhook has a secret URL, `POST /api/hooks/in/<token>`, and one action:
`contact.upsert`, `order.create`, `booking.create` or `ticket.create`.

- Body: JSON or `application/x-www-form-urlencoded`, up to 256 KB. 120 requests/min per hook.
- Field mapping: Sendly field → path in the body (`customer.phone`, `line_items`).
  A list of paths is tried in order; for `name` the values are joined.
  Unmapped fields are read from the top level by their own name.
- Presets: Sendly format (no mapping), Shopify orders, WooCommerce orders, website form.
- `external_id` makes orders and bookings idempotent: the same id twice returns the first record.
- Phone numbers must include `+` and the country code. A matching contact is reused.
- Responses: `200 {ok, type, id, created}`; `404` unknown/paused; `413`; `415`; `422` invalid payload; `429`; `500`.
- Creating a record also fires the matching outgoing event, so an incoming Shopify order
  can fan out to other tools.

The token is stored as a SHA-256 hash (for lookup) plus an encrypted copy (so admins can copy the URL again).
"New URL" rotates it.

Code: `src/lib/webhooks/inbound.ts`, `src/app/api/hooks/in/[token]/route.ts`.

## Razorpay (tenant's own account)

Separate from Sendly's subscription billing. A company saves its key id, key secret
and (optionally) webhook secret. Orders get **Create Razorpay payment link**
(`POST /api/orders/<id>/payment-link`). With the webhook set to
`/api/hooks/razorpay/<account_id>` and `payment_link.paid` ticked, paid links mark
the order paid (and pending orders confirmed).

## Tables (migrations 078–079)

`orders`, `order_items`, `order_counters`, `bookings`, `inbound_webhooks`,
`webhook_deliveries`, `account_integrations`; `webhook_endpoints` gained `name`, `description`.
