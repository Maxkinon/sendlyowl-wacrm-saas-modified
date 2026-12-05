# Complete Environment Variables Reference

All environment variables required to run Sendly in production.

---

## Generate Secrets (Run Once)

```bash
# ENCRYPTION_KEY (required — 64 hex chars)
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"

# BROADCAST_CRON_SECRET
echo "BROADCAST_CRON_SECRET=$(openssl rand -hex 32)"

# AUTOMATION_CRON_SECRET
echo "AUTOMATION_CRON_SECRET=$(openssl rand -hex 32)"
```

---

## Full .env.production Reference

```bash
# ============================================================
# REQUIRED — app won't start without these
# ============================================================

# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://supabase.sendly.yourdomain.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# Encryption key — AES-256-GCM for access tokens and secrets
# Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000

# Meta App Secret — HMAC-SHA256 webhook signature verification
# Meta for Developers → App Settings → Basic → App Secret
# Multiple secrets comma-separated: SECRET_A,SECRET_B
META_APP_SECRET=your-meta-app-secret

# ============================================================
# RECOMMENDED
# ============================================================

# Canonical public URL (no trailing slash)
NEXT_PUBLIC_SITE_URL=https://sendly.yourdomain.com

# UI language: en | ko | pt | es | bn | hi
NEXT_PUBLIC_APP_LOCALE=en

# ============================================================
# BILLING — required if billing is enabled
# ============================================================

# Razorpay (India / INR)
# Dashboard: https://dashboard.razorpay.com/app/api-keys
RAZORPAY_KEY_ID=rzp_live_xxxxxxxxxxxx
RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
RAZORPAY_WEBHOOK_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx

# Razorpay plan IDs (create plans in Razorpay Dashboard → Products → Plans)
RAZORPAY_PLAN_ID_STARTER=plan_xxxxxxxxxxxx
RAZORPAY_PLAN_ID_GROWTH=plan_xxxxxxxxxxxx
RAZORPAY_PLAN_ID_BUSINESS=plan_xxxxxxxxxxxx
RAZORPAY_PLAN_ID_ENTERPRISE=plan_xxxxxxxxxxxx

# Stripe (Global / USD)
# Dashboard: https://dashboard.stripe.com/apikeys
STRIPE_SECRET_KEY=sk_live_xxxxxxxxxxxx
STRIPE_WEBHOOK_SECRET=whsec_xxxxxxxxxxxx

# Stripe price IDs (create products/prices in Stripe Dashboard)
STRIPE_PRICE_ID_STARTER=price_xxxxxxxxxxxx
STRIPE_PRICE_ID_GROWTH=price_xxxxxxxxxxxx
STRIPE_PRICE_ID_BUSINESS=price_xxxxxxxxxxxx
STRIPE_PRICE_ID_ENTERPRISE=price_xxxxxxxxxxxx

# ============================================================
# WORKER SERVICES
# ============================================================

# Broadcast queue worker cron endpoint
# Generate: openssl rand -hex 32
BROADCAST_CRON_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Automation engine cron endpoint (if using Wait steps)
AUTOMATION_CRON_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# ============================================================
# WHATSAPP EMBEDDED SIGNUP & COEXISTENCE
# ============================================================

# Meta App ID — required for Embedded Signup flow
# Meta for Developers → Your App → Settings → Basic → App ID
META_APP_ID=000000000000000
NEXT_PUBLIC_FACEBOOK_APP_ID=000000000000000

# Meta Graph API version (default v21.0)
NEXT_PUBLIC_FACEBOOK_API_VERSION=v21.0

# ============================================================
# AI (Optional — per-tenant keys, not global)
# ============================================================
# Note: AI keys are stored per-tenant in the database (encrypted).
# These vars only tune platform-level behavior.

# Per-call timeout for AI provider requests (ms, default 30000)
AI_REQUEST_TIMEOUT_MS=30000

# How many recent messages to send as AI context (default 20)
AI_CONTEXT_MESSAGE_LIMIT=20

# Allow private/link-local AI providers (comma-separated hosts)
# ONLY set this if you run a private Ollama/vLLM server
# AI_PROVIDER_ALLOWED_PRIVATE_HOSTS=127.0.0.1,ollama.internal

# ============================================================
# SECURITY (Optional)
# ============================================================

# Allow-list for invite URL hostnames (comma-separated)
# Prevents Host header injection attacks on invite links
ALLOWED_INVITE_HOSTS=sendly.yourdomain.com,staging.sendly.yourdomain.com

# ============================================================
# TEMPLATE TESTING (Staging Only)
# ============================================================

# When "true", template submission skips the Meta API call
# Use in staging/CI only — never in production
# WHATSAPP_TEMPLATES_DRY_RUN=true
```

---

## Build-Time vs Runtime Variables

| Variable | Type | Baked at build? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Build arg + env | ✅ Yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Build arg + env | ✅ Yes |
| `NEXT_PUBLIC_SITE_URL` | Build arg + env | ✅ Yes |
| `NEXT_PUBLIC_APP_LOCALE` | Build arg + env | ✅ Yes |
| `NEXT_PUBLIC_FACEBOOK_APP_ID` | Build arg + env | ✅ Yes |
| `NEXT_PUBLIC_FACEBOOK_API_VERSION` | Build arg + env | ✅ Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Runtime only | ❌ No |
| `ENCRYPTION_KEY` | Runtime only | ❌ No |
| `META_APP_SECRET` | Runtime only | ❌ No |
| `RAZORPAY_*` | Runtime only | ❌ No |
| `STRIPE_*` | Runtime only | ❌ No |
| `BROADCAST_CRON_SECRET` | Runtime only | ❌ No |

**Rule:** If the variable name starts with `NEXT_PUBLIC_`, it's visible in the browser. Never put secrets in `NEXT_PUBLIC_` variables.

---

## Dockerfile Build Args

The `Dockerfile` takes build args for `NEXT_PUBLIC_*` variables.
When deploying with Coolify, set these as **Build Variables** (not env vars):

```bash
NEXT_PUBLIC_SUPABASE_URL=https://supabase.sendly.yourdomain.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
NEXT_PUBLIC_SITE_URL=https://sendly.yourdomain.com
NEXT_PUBLIC_APP_LOCALE=en
NEXT_PUBLIC_FACEBOOK_APP_ID=<your-fb-app-id>
NEXT_PUBLIC_FACEBOOK_API_VERSION=v21.0
```

**Changing any of these requires a full rebuild** (not just restart).

---

## Validation Script

Run this locally to check all required env vars before deploying:

```bash
#!/bin/bash
# Save as: scripts/check-env.sh

REQUIRED_VARS=(
  "NEXT_PUBLIC_SUPABASE_URL"
  "NEXT_PUBLIC_SUPABASE_ANON_KEY"
  "SUPABASE_SERVICE_ROLE_KEY"
  "ENCRYPTION_KEY"
  "META_APP_SECRET"
  "NEXT_PUBLIC_SITE_URL"
)

BILLING_VARS=(
  "RAZORPAY_KEY_ID"
  "RAZORPAY_KEY_SECRET"
  "RAZORPAY_WEBHOOK_SECRET"
  "STRIPE_SECRET_KEY"
  "STRIPE_WEBHOOK_SECRET"
)

WORKER_VARS=(
  "BROADCAST_CRON_SECRET"
)

echo "Checking required environment variables..."
MISSING=0

for var in "${REQUIRED_VARS[@]}"; do
  if [ -z "${!var}" ]; then
    echo "❌ MISSING: $var"
    MISSING=$((MISSING + 1))
  else
    echo "✅ $var"
  fi
done

echo ""
echo "Checking billing variables..."
for var in "${BILLING_VARS[@]}"; do
  if [ -z "${!var}" ]; then
    echo "⚠️  NOT SET: $var (required if billing is enabled)"
  else
    echo "✅ $var"
  fi
done

echo ""
echo "Checking worker variables..."
for var in "${WORKER_VARS[@]}"; do
  if [ -z "${!var}" ]; then
    echo "⚠️  NOT SET: $var (required for broadcast worker)"
  else
    echo "✅ $var"
  fi
done

echo ""
if [ $MISSING -gt 0 ]; then
  echo "❌ $MISSING required variables are missing!"
  exit 1
else
  echo "✅ All required variables are set"
fi
```

Usage:

```bash
chmod +x scripts/check-env.sh
source .env.local
./scripts/check-env.sh
```

---

## Rotating Secrets

### Rotate ENCRYPTION_KEY

⚠️ **Warning:** Rotating this key will invalidate all stored encrypted tokens (access tokens, verify tokens, app secrets). All tenants will need to re-enter their WhatsApp credentials.

**Steps:**
1. Generate new key: `openssl rand -hex 32`
2. Update env var in Coolify
3. Restart application
4. Notify tenants to re-enter their WhatsApp credentials

### Rotate BROADCAST_CRON_SECRET

Safe to rotate at any time:
1. Generate new secret: `openssl rand -hex 32`
2. Update env var in Coolify
3. Update cron job with new secret
4. Restart application

### Rotate META_APP_SECRET

If Meta rotates your app secret:
1. Get new secret from Meta for Developers → App Settings
2. Update `META_APP_SECRET` in Coolify
3. Restart application (no migration needed)
