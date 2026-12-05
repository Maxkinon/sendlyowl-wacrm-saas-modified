# Security Audit Checklist

Pre-launch security review for Sendly.

---

## 1. Authentication & Sessions

| Check | Status | How to verify |
|---|---|---|
| Supabase Auth handles all session management | ✅ | No custom JWT logic |
| `middleware.ts` guards all `/dashboard/*` and `/admin/*` routes | ✅ | Read middleware.ts |
| Super admin check uses service-role key (bypasses RLS) | ✅ | middleware.ts `checkSuperAdmin()` |
| Super admin login does not reuse tenant roles | ✅ | Separate `super_admins` table |
| Impersonation is cookie-based, time-limited (2h), and audit-logged | ✅ | `/api/admin/impersonate` |
| Session cookies are httpOnly, sameSite=strict | ✅ | Supabase SSR default + impersonation cookie |
| Password reset links expire and can only be used once | ✅ | Supabase Auth default |

---

## 2. Row Level Security

| Check | Status | How to verify |
|---|---|---|
| RLS enabled on all tenant tables | ✅ | Every `CREATE TABLE` in migrations has `ENABLE ROW LEVEL SECURITY` |
| All policies use `is_account_member()` or `is_org_member()` | ✅ | Grep migrations for `USING` |
| `super_admins` table: anon/authenticated can only read own row | ✅ | Migration 061 policy |
| `audit_logs` table: no SELECT policy (service role only) | ✅ | Migration 061 |
| Cross-tenant isolation verified in tests | ✅ | `src/lib/auth/redeem-invitation-migration.test.ts` |

### Manual Cross-Tenant Test

```sql
-- Connect as a user in org A, then:
SELECT * FROM contacts WHERE account_id = '<org-B-account-id>';
-- Should return 0 rows.

SELECT * FROM organizations WHERE id = '<org-B-id>';
-- Should return 0 rows.
```

---

## 3. Webhook Security

| Check | Status | How to verify |
|---|---|---|
| WhatsApp webhook signature verified (HMAC-SHA256) | ✅ | `verifyMetaWebhookSignature()` in webhook-signature.ts |
| Per-tenant app_secret fallback | ✅ | Migration 067, webhook route.ts |
| Oversized payloads rejected (413) before JSON parse | ✅ | `readCappedBody()` |
| Channel webhook (Instagram/Messenger) also signature-verified | ✅ | `/api/channels/webhook` |
| Cron endpoints require `x-cron-secret` header (timing-safe) | ✅ | Broadcast + sync cron routes |
| `META_APP_SECRET` required; fail-closed if unset | ✅ | webhook-signature.ts |

---

## 4. Secret Management

| Check | Status | How to verify |
|---|---|---|
| Access tokens encrypted (AES-256-GCM) before DB storage | ✅ | `encrypt()` in encryption.ts |
| `ENCRYPTION_KEY` never logged or returned to clients | ✅ | Only used server-side |
| Rotating `ENCRYPTION_KEY` requires re-entry of all tokens | ⚠️ | Document and warn operators |
| Billing keys (Razorpay/Stripe) are server-only env vars | ✅ | No `NEXT_PUBLIC_` prefix |
| AI provider keys stored encrypted per-tenant | ✅ | ai_configs table, server decryption |
| `SUPABASE_SERVICE_ROLE_KEY` never in client code | ✅ | Grep for `SUPABASE_SERVICE_ROLE` in `src/app` — only in route handlers |

### Verify no secrets in client bundle

```bash
# After building:
grep -r "SUPABASE_SERVICE_ROLE\|ENCRYPTION_KEY\|META_APP_SECRET\|RAZORPAY_KEY_SECRET\|STRIPE_SECRET" .next/static/
# Should return nothing.
```

---

## 5. API Rate Limiting

| Check | Status | How to verify |
|---|---|---|
| Rate limiting on WhatsApp config POST | ✅ | `checkRateLimit('whatsapp-admin:...')` |
| Rate limiting on AI health check | ✅ | `checkRateLimit('whatsapp-health:...')` |
| Public API (`/api/v1/*`) rate-limited by API key | ✅ | Existing rate-limit library |
| Billing checkout requires authenticated session | ✅ | `requireRole()` guard |
| Admin routes protected by `requireSuperAdmin()` | ✅ | All `/api/admin/*` routes |

---

## 6. Input Validation

| Check | Status | How to verify |
|---|---|---|
| WhatsApp phone_number_id validated as numeric | ✅ | `isNumericMetaId()` |
| Product price validated as non-negative number | ✅ | API route whitelist |
| Ticket category/priority validated against allow-list | ✅ | `VALID_CATEGORIES` / `VALID_PRIORITIES` |
| SQL injection: Supabase PostgREST parameterized queries | ✅ | No raw SQL in route handlers |
| XSS: React auto-escapes all rendered content | ✅ | Only `dangerouslySetInnerHTML` in `pinHint` (safe static string) |
| SSRF: AI provider `fetch()` validated against allow-list | ✅ | `AI_PROVIDER_ALLOWED_PRIVATE_HOSTS` |

---

## 7. Headers & CSP

The following security headers are set in `next.config.ts` on every response:

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Denies camera, geolocation, payment, USB; allows microphone for voice notes |
| `Content-Security-Policy` | Report-only mode (flip to enforce after two clean deploys) |

**Action required before launch:** Flip `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `next.config.ts` after confirming no violations in browser console.

---

## 8. Data Isolation

| Check | Status | Notes |
|---|---|---|
| Each tenant's data is scoped to `account_id` | ✅ | |
| `profiles.active_account_id` determines active company | ✅ | |
| Company switch requires membership check (`is_account_member`) | ✅ | `switch_active_company()` RPC |
| Org-level billing data visible only to org members | ✅ | `is_org_member()` policy |
| Super admin impersonation sets a cookie — does NOT swap auth sessions | ✅ | No token exchange |
| `redeem_invitation` checks all account-scoped tables before merge | ✅ | 1737 tests including parity test |

---

## 9. GDPR / DPDP Readiness

| Item | Status |
|---|---|
| Data deletion: `DELETE FROM accounts` cascades all tenant data | ✅ |
| Contact phone stored as entered; E.164 normalized column is derived | ✅ |
| Audit log retains actor_id but not PII payload | ✅ |
| Data export: `export_contacts_page()` function supports cursor-based full export | ✅ |
| Consent management: not implemented yet — required for GDPR-regulated tenants | ⚠️ |

---

## 10. Pre-Launch Sign-Off

```
Security audit completed by: _______________
Date: _______________

[ ] RLS cross-tenant test passed
[ ] No secrets found in .next/static/
[ ] CSP flipped from report-only to enforce
[ ] Rate limiting tested under load
[ ] Webhook signatures verified
[ ] Backups verified with restore test
[ ] Penetration test scheduled / completed
```
