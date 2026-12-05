# Events, automations and flows

One event system feeds outgoing webhooks, **Automations** and **Flows**.

```
Incoming webhook ─┐
Orders / bookings ┼─► event ─► outgoing webhooks
Tickets           ┘          ─► Automations (trigger = event)
                             ─► Flows       (trigger = event)
```

Code: `src/lib/events/business.ts` (one entry point for every source).

## Triggers (Automations and Flows)

| Trigger | Fires when | Options |
| --- | --- | --- |
| Incoming webhook received | Any request to an incoming webhook succeeds | one webhook or any |
| Order created | Order added (dashboard, inbox, API, webhook) | — |
| Order status changed | Status really changed | only for one status, e.g. Shipped |
| Payment status changed | Payment really changed (incl. Razorpay paid) | only for one status |
| Booking created | Booking added | — |
| Booking status changed | Status really changed | only for one status |
| Ticket created | Ticket opened | — |

The existing message, keyword, tag and button triggers are unchanged. "Time based"
was never executed; it is hidden for new automations.

Event runs may open a conversation with a contact who never messaged, so the first
message can be a template.

## Variables

Usable in messages, template values, HTTP bodies/URLs and conditions. The `{}`
button next to a field inserts them.

| Group | Examples |
| --- | --- |
| Contact | `{{contact.name}}` `{{contact.phone}}` `{{contact.email}}` |
| Webhook data | `{{event.amount}}` `{{event.donor.name}}` `{{event.items.0.title}}` — any field of the request |
| Order | `{{order.number}}` `{{order.total}}` `{{order.status}}` `{{order.items}}` `{{order.payment_link}}` |
| Booking | `{{booking.service}}` `{{booking.when}}` `{{booking.date}}` `{{booking.time}}` |
| Ticket | `{{ticket.subject}}` `{{ticket.status}}` |
| Flow only | `{{vars.x}}` (collected input, HTTP replies) |

Fallback: `{{event.campaign | our cause}}` uses "our cause" when empty.
Booking times use the booking's time zone (the browser's when made in the dashboard),
then the company's.

## Incoming webhook types

| Type | What it does |
| --- | --- |
| Send a WhatsApp template | Finds/creates the contact, fills the template from the request, sends it |
| Start automations / flows only | Saves nothing; triggers "Incoming webhook received" |
| Contacts / Orders / Bookings / Tickets, Shopify, WooCommerce, form | Saves the record, then triggers as well |

Phone formats per webhook:
- **Country code included, + optional** (default): `917029622169` and `+917029622169` both work.
- **Must start with +**.
- **Local numbers + default country**: `01711…` with `880` → `+8801711…`.

`external_id` mapping (e.g. `transaction_id`) makes a repeat request a no-op:
`200 {"duplicate": true}`.

The mapping editor and the `{}` menu show fields from the **last request received**,
so send one test request first.

## Automation steps

New: condition on **any field** (`event.amount > 100`, `order.status = shipped`,
`contact.email is empty`). Send template values and messages accept variables.

## Flow nodes

New: **Send template**, **HTTP request** (reply saved as `{{vars.<name>}}`,
status in `{{vars.<name>_status}}`), **Update order** (for order-started flows),
and conditions on any field with greater/less than.

An event starts the first matching active flow for the contact and replaces the
contact's current run.

## Waits and timeouts

`src/instrumentation.ts` calls the cron endpoints every minute when
`AUTOMATION_CRON_SECRET` / `BROADCAST_CRON_SECRET` are set. Set
`INTERNAL_CRON=off` when an external scheduler calls them instead.

## Example: donation thank-you

1. Template (Utility): `Dear {{1}}, thank you for donating {{2}} to {{3}}.`
2. Integrations → Incoming webhooks → **Send a WhatsApp template**; phone format
   "Country code included"; map `external_id` → `transaction_id`.
3. Send one test request, then fill `{{1}}` = `{{event.name}}`, `{{2}}` =
   `₹{{event.amount}}`, `{{3}}` = `{{event.campaign | our cause}}`.
4. Paste the URL into the donation site.

For extra logic (only above ₹1000, tag, notify the team, log to Sheets) use
**Start automations / flows only** and build it in Automations or Flows.
