# wacrm SaaS: Project Breakdown

Planning draft for Mehedi (MDR) · 21 Nov 2026

## 1. Goal

Turn the open-source wacrm (github.com/ArnasDon/wacrm, MIT license) into a multi-tenant SaaS: CRM, a WhatsApp + Instagram + Messenger inbox, an AI agent with automation, plus a super admin panel, billing, and multi-language support.

Sizing targets: about 3,000 messages per day across the platform to start. A single tenant may hold about 2,000,000 contacts and 500 products.

Note: this plan is based on wacrm's README, not its source code. Phase 0 checks every assumption marked (verify).

## 2. Decisions made

| Topic | Decision |
|---|---|
| Base | Fork wacrm and keep its technology: Next.js, TypeScript, Tailwind, Supabase-style Postgres |
| WhatsApp | Official Meta Cloud API only. No WAHA, no unofficial QR libraries |
| Database | Self-hosted Supabase on Coolify (Option A). Move to plain Postgres later only if needed |
| Hosting | Own VPS with Coolify and Docker |
| Workflow | Fork to GitHub, develop locally, push, Coolify pulls and auto-deploys |
| Tenancy | One database, account_id on every row, enforced by RLS |
| Tenant model | Organization (the paying tenant) contains one or more Companies. A Company is wacrm's existing "account" and keeps all account_id data. See section Q |
| Multi-company | One login manages several companies. The plan sets the maximum number of companies. Signup creates one default company. Switching reloads the page into the chosen company |
| Background jobs | Separate worker service (Node, BullMQ + Redis) as a second Coolify app |
| Languages | wacrm's existing languages plus Bengali and Hindi |
| Payments | Razorpay (India) and Stripe (global) |

## 3. Target architecture

```
Customer (WhatsApp / Instagram / Messenger)
        |  webhook (HTTPS)
        v
Next.js app (verify signature, save raw event, return 200 fast)
        |
        v
Redis queue  --->  Worker service (BullMQ)
                     - process message, save contact/conversation/message
                     - AI reply job (knowledge base + products + tools)
                     - send message job (24h window check, per-tenant rate limit)
                     - automations, broadcasts, imports, media download, usage metering
        |
        v
Self-hosted Supabase (Postgres + Auth + Storage + Realtime)  --->  live inbox in browser
        |
        v
Object storage (R2/S3) for backups and large media
```

Coolify apps: web (Next.js), worker, self-hosted Supabase, Redis. One VPS to start (4 vCPU, 8 GB RAM, 80 GB disk).

## 4. Feature breakdown

Status key: Exists = already in wacrm per its README (verify), Modify = change what exists, New = build from scratch.

### A. Platform and multi-tenancy

| Feature | Status | Notes |
|---|---|---|
| Accounts (tenants) with account_id on all tables | Exists (verify) | Audit every table for account_id and RLS |
| Team roles: owner, admin, agent, viewer | Exists | Keep; add a billing-manager permission |
| Organization above company (multi-company), see section Q | New | Today wacrm allows one account per user (unique index on accounts.owner_user_id). This must change |
| Tenant (organization) status: trial, active, past_due, suspended, cancelled | New | Suspended organizations are blocked in the app and the worker, for all their companies |
| Tenant signup and onboarding wizard | New | Create account, pick plan, connect WhatsApp, invite team |
| Tenant settings: business profile, timezone, default language, branding | Modify | |
| Custom domain or white-label per tenant | New (later) | Optional, for higher plans |

### B. Super admin panel (/admin)

| Feature | Status | Notes |
|---|---|---|
| Separate super admin role and login protection (2FA) | New | Never reuse tenant roles |
| Tenant (organization) list with search, status, plan, company count, usage, created date | New | |
| Tenant detail: companies, users, channels, usage, invoices, tickets | New | Companies shown as a nested list; admin can open or impersonate a single company |
| Actions: suspend, reactivate, change plan, extend trial, delete | New | All logged in an audit trail |
| Impersonate (log in as tenant) with a visible banner | New | Logged, with reason |
| Plan and pricing manager: limits, features, prices per currency | New | |
| Platform dashboard: MRR, active tenants, messages sent, AI cost, failed jobs | New | |
| Support ticket inbox for tenant tickets | New | See section L |
| Global settings: SMTP, default AI keys, Meta app credentials, feature flags | New | |
| Announcements and in-app notices to tenants | New | |
| Audit log viewer | New | |

### C. Tenant dashboard and UI changes

| Feature | Status | Notes |
|---|---|---|
| Rebrand: name, logo, colors, favicon, landing text | Modify | MDR brand |
| New navigation: Inbox, Contacts, Pipeline, Broadcasts, Automations, AI Agent, Products, Tickets, Reports, Settings, Billing | Modify | |
| Company switcher in the header: list of companies, current company, "Create company" | New | Switching reloads the page into the chosen company. See section Q |
| Organization overview page: all companies, usage per company, plan limits | New | Visible to organization owners and billing managers |
| Plan and usage widgets: messages, AI replies, contacts, seats, companies | New | Warn at 80% and 100% |
| Billing page: current plan, upgrade, invoices, payment method | New | |
| Reports: conversations, response time, agent performance, AI resolution rate | Modify | |
| Mobile-friendly layout | Modify | Agents use phones heavily |
| Dark and light theme | Verify | |

### D. Billing and plans

| Feature | Status | Notes |
|---|---|---|
| Plans with limits: companies, seats, channels, contacts, messages, AI replies, products | New | Stored in plans table, editable by super admin. "Companies" is the maximum number of companies an organization can create |
| Limit scope: pooled or per company | Decision needed | Proposed: messages, AI replies, seats and companies are pooled per organization. Contacts, products and channels are limited per company |
| Free trial | New | Length set per plan |
| Razorpay subscriptions (INR) and Stripe subscriptions (USD and others) | New | Webhooks drive subscription state |
| Usage metering: messages and AI tokens per tenant per period | New | usage_counters, updated by the worker |
| Limit enforcement before sending or AI reply | New | Soft warning, then block or overage rule |
| Upgrade, downgrade, cancel, proration | New | |
| Failed payment handling: retry, grace period, suspend | New | |
| Invoices and receipts, with GST details for Indian customers | New | Check tax rules with an accountant |
| Coupons and discounts | New (later) | |
| WhatsApp conversation charges from Meta | Decision needed | Tenant pays Meta directly, or you resell and bill it |

### E. Channels

| Feature | Status | Notes |
|---|---|---|
| WhatsApp Cloud API send and receive | Exists | |
| WhatsApp Embedded Signup so each tenant connects their own number | New | Needs Meta app review and tech provider setup |
| Multiple WhatsApp numbers per tenant | Modify (verify) | |
| Template management and approval status | Exists (verify) | |
| 24-hour window rule: free text inside, templates outside | Verify | Must be enforced in the send job |
| Instagram DM | New | Graph API, same webhook pattern |
| Facebook Messenger | New | Graph API |
| Channel abstraction: one internal message format for all channels | New | Do this before adding Instagram and Messenger |
| Channel health monitor: token expiry, disconnected alerts | New | |
| Media: images, audio, video, documents, voice notes | Verify | Download to storage, because Meta links expire |

### F. Inbox and chat system

| Feature | Status | Notes |
|---|---|---|
| Shared inbox across channels | Exists, Modify | Add channel badges |
| Realtime updates, typing, delivery and read status | Verify | Supabase Realtime |
| Assign to agent or team, round-robin | Modify | |
| Conversation status: open, pending, resolved | Verify | |
| Internal notes and @mentions | Verify | |
| Canned replies and quick replies | Verify | |
| Send product card, file, template from the inbox | New | |
| Conversation search and filters | Modify | Must stay fast at scale |
| Bot on/off switch per conversation | Exists (verify) | |
| Agent presence and workload | New (later) | |

### G. CRM

| Feature | Status | Notes |
|---|---|---|
| Contacts, tags, custom fields | Exists | Index for 2M rows per tenant |
| CSV import and export | Exists, Modify | Must be chunked background jobs |
| Deduplication on normalized phone (E.164) | Verify | Unique on (account_id, phone) |
| Segments and saved filters | Modify | |
| Sales pipelines, stages, deals | Exists | |
| Tasks, follow-up reminders | New (verify) | |
| Activity timeline per contact | Modify | |
| Lead scoring | New | Part of AI phase |
| Contact merge | New (later) | |

### H. AI agent

| Feature | Status | Notes |
|---|---|---|
| Knowledge base (documents, FAQs) with search | Exists | pgvector |
| AI suggested replies for agents | Exists | |
| Auto-reply bot with human handoff | Exists | |
| Per-tenant agent config: prompt, tone, language, model, working hours | Modify | |
| Tenant brings own AI key, or uses platform key with usage billing | New | Decision needed |
| Product-aware answers: price, stock, links | New | Uses products table |
| Tool calling: create lead, tag contact, update deal, book slot, check order | New | |
| Conversation summaries and sentiment | New | |
| Multiple agents (sales, support) with routing | New (later) | |
| Guardrails: handoff keywords, confidence threshold, daily cap per plan | New | |
| ai_runs log: prompt, tools used, result, cost per decision | New | For debugging and billing |

### I. Automation

| Feature | Status | Notes |
|---|---|---|
| Visual no-code automation builder | Exists | |
| Triggers: new message, new contact, tag added, stage changed, time-based | Verify | |
| Delayed steps (send after 2 hours) | Modify | Must run on the worker, not in web requests |
| Actions: send message or template, tag, assign, create deal or ticket, call AI, webhook | Modify | |
| Run history and failure log per automation | New | |
| Automation limits per plan | New | |

### J. Broadcasts and campaigns

| Feature | Status | Notes |
|---|---|---|
| Template broadcasts to segments | Exists | |
| Streaming send in batches with throttling | Modify | Never load 2M contacts in memory |
| Respect Meta messaging tier limits | New | Gradual sending |
| Opt-in and opt-out tracking | New | Needed for compliance |
| Campaign results: sent, delivered, read, replied, failed | Modify | |

### K. Product management

| Feature | Status | Notes |
|---|---|---|
| Products: name (multi-language), SKU, price, currency, stock, category, active flag | New | Unique (account_id, sku) |
| Variants (size, colour) with own price and stock | New | |
| Images stored in object storage | New | |
| Categories and collections | New | |
| Bulk import and export (CSV) | New | |
| Send product or catalog from inbox | New | |
| AI product search via embeddings | New | 500 products per tenant is small |
| Orders from chat (simple order record, status, payment link) | New (decision needed) | Start simple |

### L. Support tickets

| Feature | Status | Notes |
|---|---|---|
| Level 1: tenant raises a ticket to the platform team | New | Appears in super admin inbox |
| Ticket fields: subject, category, priority, status, attachments, replies | New | |
| Email and in-app notifications on replies | New | |
| Assignment and internal notes for your support staff | New | |
| SLA timers and priority rules | New (later) | |
| Level 2: tenants manage tickets for their own customers, created from a conversation | New | Reuses the same ticket tables with account scoping |
| Knowledge base articles / help center | New (later) | |

### M. Multi-language

| Feature | Status | Notes |
|---|---|---|
| Existing languages: English, Korean, Portuguese, Spanish | Exists | |
| Add Bengali (bn) and Hindi (hi) | New | |
| Language per user, not per deployment | Modify (verify) | |
| Translated emails, invoices, and system messages | New | |
| Multi-language product and template content | New | |

### N. API, webhooks, integrations

| Feature | Status | Notes |
|---|---|---|
| Public REST API and per-tenant API keys | Exists | Add plan-based rate limits |
| MCP server | Exists | |
| Outbound webhooks to tenant systems | New | |
| Zapier or Make style connectors | New (later) | |

### O. Security and compliance

| Feature | Status | Notes |
|---|---|---|
| Encrypted channel tokens and secrets | Exists (verify) | |
| RLS on every table, tested with automated tests | Verify | A tenant must never see another tenant's data |
| Meta webhook signature verification | Verify | |
| 2FA for super admin and optional for tenants | New | |
| Audit log for sensitive actions | New | |
| Rate limiting on public endpoints | New | |
| Data export and deletion on request (India DPDP Act, GDPR for EU users) | New | |
| Backups, tested restore, retention policy | New | |
| Meta policy compliance: opt-in, template rules, business verification | Process | Review Meta's current rules before launch |

### P. Reliability and monitoring

| Feature | Status | Notes |
|---|---|---|
| Idempotent jobs and unique external message IDs | New | Meta retries webhooks |
| Per-tenant concurrency and rate limits in the queue | New | One noisy tenant cannot block others |
| Failed-job queue with alerts | New | Bull Board or equivalent |
| Error tracking (Sentry) and uptime checks | New | |
| Raw webhook event log for replay | New | |
| Staging environment | New | Separate Coolify project |

### Q. Organizations and multi-company

Goal: one login manages several businesses from one dashboard.

Structure:

```
Organization (tenant: plan, billing, status, owner)
  |- Company A  (= today's "account": own WhatsApp number, contacts, inbox, AI, products, tickets)
  |- Company B
  `- Company C
User --< account_memberships (user, company, role) >-- Company
```

Rules agreed:

1. The plan sets the maximum number of companies per organization. At the limit, "Create company" is blocked and shows an upgrade prompt.
2. Signup creates the organization and one default company in a single transaction. The default company name is the business name entered at signup, and the user can rename it.
3. The user switches company from the header switcher. The page does a full reload and loads the chosen company's inbox, bot/AI, orders, tickets, contacts, pipelines, broadcasts, automations and settings.

| Feature | Status | Notes |
|---|---|---|
| organizations table: plan, trial, status, billing IDs, owner | New | Billing and plan limits attach here |
| Keep the existing accounts table as the company | Modify | All existing account_id columns and policies keep working |
| account_memberships table (user, company, role) | New | Replaces account_id and account_role on profiles. A user can be owner in one company and agent in another |
| Drop unique index idx_accounts_one_per_owner | Modify | Added in migration 017 |
| profiles.active_account_id | New | Stores the company the user is currently working in |
| Rewrite is_account_member() to check membership of the active company | Modify | Most existing policies stay unchanged because they call this helper. Review migrations 018, 019, 020, 047, 055 and handle_new_user |
| POST /api/account/switch | New | Checks membership, saves active_account_id, the client then reloads the page |
| POST /api/account/companies (create company) | New | Server checks the plan limit, a database constraint backs it up |
| Each request carries the company ID, the server rejects a mismatch | New | Stops a stale browser tab from writing into the wrong company |
| Company switcher UI | New | Header dropdown, shows plan usage (for example 2 of 5 companies) |
| Company invitations scoped to one company | Modify | Existing invite flow (migration 019) |
| Rename, archive and delete company | New | Delete disconnects the WhatsApp number and starts the data retention period |
| Downgrade handling | New | Existing companies above the new limit are kept but read-only until the owner chooses which to keep. Creating new companies is blocked |
| Super admin: organization list with nested companies | New | See section B |
| Combined inbox across companies with a company badge | New (later) | Realtime and unread counts are per company today |
| One user in companies of different organizations (agency use) | Decision needed | The memberships table supports it, the billing rules do not yet |

Isolation rule: RLS checks that the row's account_id is the user's active company and that the user is a member of it. Without this, a user with several companies would see their data mixed together, because the browser queries tables directly and relies on RLS for scoping. Service-role routes (webhook, public API, worker) already scope by account_id and are unaffected.

Per-company resources: each company has its own WhatsApp connection (whatsapp_config keeps UNIQUE(account_id)), templates, contacts, AI agent settings, knowledge base, products, orders and tickets.

## 5. Data model additions

- organizations: status, plan_id, trial_ends_at, owner_user_id, billing IDs, max companies (from plan)
- account_memberships (user_id, account_id, role), profiles.active_account_id, accounts.organization_id
- tenants/accounts: status, plan_id, trial_ends_at, default language, branding
- super_admins, audit_logs
- plans, plan_limits, subscriptions, invoices, payments, usage_counters, coupons
- channels (type, tenant, encrypted token, phone ID, WABA ID, status)
- messages: unique index on external_id; conversations: channel reference
- products, product_variants, product_images, categories
- tickets, ticket_messages, ticket_attachments, ticket_events
- ai_agents, ai_runs, knowledge_docs, knowledge_chunks
- automation_runs, webhook_events, outbound_webhooks
- notifications, announcements, feature_flags
- Indexes: every index starts with account_id; cursor pagination; trigram indexes for contact search

## 6. Implementation phases

| Phase | Work | Done when |
|---|---|---|
| 0. Audit | Fork, run locally, read the code and migrations. Check every item marked (verify). Write a gap list | Gap list agreed, local app runs |
| 1. Infrastructure | VPS, Coolify, self-hosted Supabase, Redis, domains, SSL, backups, staging, GitHub auto-deploy | A push to main deploys; a backup restores successfully |
| 2. Tenancy, companies and super admin | Organizations and account_memberships, active company, rewritten is_account_member(), company switcher, create company with plan limit, default company at signup, tenant status, super admin role, organization list, suspend, impersonate, audit log, RLS tests | Two test organizations cannot see each other's data; one user with two companies sees only the active company's data and the page reloads on switch; admin can suspend one organization |
| 3. Billing | Plans, trials, Razorpay and Stripe, usage metering, limit enforcement, invoices | A tenant can subscribe, hit a limit, upgrade, and see an invoice |
| 4. Worker and WhatsApp | Worker service, queues, idempotency, Embedded Signup, 24h window check, rate limits | A new tenant connects a number in minutes; duplicate webhooks create one message |
| 5. Tenant UI and languages | Rebrand, new navigation, usage widgets, billing page, Bengali and Hindi | Full tenant flow works in en, bn, hi on desktop and mobile |
| 6. Products and AI upgrade | Products module, product-aware AI, tool calling, guardrails, ai_runs, summaries | AI answers price and stock questions correctly and hands off to a human when unsure |
| 7. Tickets and notifications | Platform tickets, tenant customer tickets, email and in-app notifications, announcements | A tenant raises a ticket and gets a reply by email and in-app |
| 8. Instagram and Messenger | Channel abstraction check, Graph API channels, inbox badges | Messages from all three channels land in one inbox |
| 9. Scale and launch | Large-contact import tests (2M rows), index review, load test, security review, monitoring, docs, onboarding emails | A 2M-contact import finishes without slowing other tenants; launch checklist signed off |

## 7. Open decisions

1. Does the tenant pay Meta's WhatsApp charges directly, or do you resell them?
2. AI cost: tenant brings their own API key, or you provide AI and bill by usage?
3. Plan names, prices, and limits.
4. Are orders part of version 1, or only products?
5. Do you need Meta Tech Provider approval for Embedded Signup, and who owns the Meta business verification?
6. Which payment gateway is the primary one at launch?
7. Plan limits across companies: which limits are pooled per organization and which apply per company? (Proposal in section D.)
8. Can one login belong to companies in different organizations (agencies), or only to companies in its own organization?
9. Is the combined inbox across companies part of version 1? (Proposal: later.)
10. On downgrade below the current company count: read-only until the owner picks, or archive automatically after a grace period?

## 8. Main risks

- wacrm may depend on Supabase features more deeply than the README suggests. Phase 0 measures this.
- Meta app review and business verification can take time and block Embedded Signup. Start early.
- Tenant data leaks through a missing RLS policy. Automated cross-tenant tests are required.
- Multi-company changes the core membership model (one account per user, role stored on profiles). A mistake in is_account_member() or the active-company rule can mix data between a user's companies. Test cross-company reads and writes, and do this work before billing and the worker are built on top of it.
- Stale browser tabs can write into the wrong company after a switch. Every request must carry the company ID and the server must reject a mismatch.
- Large imports and broadcasts without a worker will time out. Build the worker before heavy features.
- Disk growth on a single VPS. Monitor it and keep media in object storage.

## 9. Requirements checklist

| Your requirement | Covered in |
|---|---|
| CRM | G |
| Multi-channel: Instagram, Messenger, WhatsApp | E, F |
| AI agent: auto-reply and more AI automation | H, I |
| Chat system | F |
| Multi-tenant | A, O |
| One tenant, multiple companies in one login, plan limit, default company at signup, switch with reload | Q, A, B, C, D, phase 2 |
| Billing | D |
| Multi-language | M |
| Super admin | B |
| Tenant dashboard UI changes | C |
| Product management | K |
| Support tickets | L |
| About 3k messages per day | 3, P, phase 4 |
| 2M contacts and 500 products per tenant | G, K, 5, phase 9 |
| Self-hosted on VPS with Coolify | 2, 3, phase 1 |
