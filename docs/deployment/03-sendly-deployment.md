# Sendly App Deployment Guide

Deploy the Sendly Next.js app to production using Coolify.

## Prerequisites

- Completed `01-vps-setup.md` and `02-supabase-deployment.md`
- GitHub repository with Sendly source code
- Domain: `sendly.yourdomain.com`

---

## Step 1: Prepare GitHub Repository

### 1.1 Create GitHub Repository

```bash
# On your local machine:
cd /Users/mehedihasan/Desktop/wacrm-sendly-mod/sendly-wacrm

# Initialize git (if not already)
git init
git add .
git commit -m "Initial Sendly commit"

# Create repo on GitHub, then:
git remote add origin https://github.com/YOUR_USERNAME/sendly.git
git push -u origin main
```

### 1.2 Create Production Branch

```bash
git checkout -b production
git push -u origin production
```

### 1.3 Create GitHub Deployment Secret

In GitHub → Settings → Secrets and Variables → Actions:

```
# Optional for CI/CD
COOLIFY_WEBHOOK_URL=<your-coolify-webhook-url>
```

---

## Step 2: Create Coolify Application

### 2.1 Add GitHub Source

1. Open Coolify dashboard (`https://coolify.sendly.yourdomain.com`)
2. Go to **Sources** → **+ Add Source**
3. Select **GitHub**
4. Click **Register GitHub App** and authorize

### 2.2 Create New Project

1. Go to **Projects** → **+ Add Project**
2. Name: `Sendly Production`
3. Click **+ Add Environment**
   - Name: `production`

### 2.3 Add Application Resource

1. Inside the Production environment, click **+ Add Resource**
2. Select **Application**
3. Source: **GitHub**
4. Repository: `YOUR_USERNAME/sendly`
5. Branch: `main`
6. Build Method: **Dockerfile**

### 2.4 Configure Application

**General Settings:**
- Name: `sendly-web`
- Ports Exposes: `3000`
- Domain: `sendly.yourdomain.com`
- Enable SSL: ✅

**Build Settings:**
- Dockerfile location: `./Dockerfile`
- Build arguments (these become `NEXT_PUBLIC_*`):

```bash
NEXT_PUBLIC_SUPABASE_URL=https://supabase.sendly.yourdomain.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key>
NEXT_PUBLIC_SITE_URL=https://sendly.yourdomain.com
NEXT_PUBLIC_APP_LOCALE=en
NEXT_PUBLIC_FACEBOOK_APP_ID=<your-fb-app-id>
NEXT_PUBLIC_FACEBOOK_API_VERSION=v21.0
```

---

## Step 3: Configure Environment Variables

In Coolify → Your App → **Environment Variables**, add ALL of these:

```bash
# ============================================================
# REQUIRED
# ============================================================

# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://supabase.sendly.yourdomain.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key-from-supabase-secrets>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key-from-supabase-secrets>

# Encryption (generate with: openssl rand -hex 32)
ENCRYPTION_KEY=<your-64-char-hex-key>

# Meta WhatsApp
META_APP_SECRET=<your-meta-app-secret>

# Site URL
NEXT_PUBLIC_SITE_URL=https://sendly.yourdomain.com

# ============================================================
# BILLING
# ============================================================

# Razorpay
RAZORPAY_KEY_ID=rzp_live_<your-key-id>
RAZORPAY_KEY_SECRET=<your-key-secret>
RAZORPAY_WEBHOOK_SECRET=<your-webhook-secret>
RAZORPAY_PLAN_ID_STARTER=plan_<id>
RAZORPAY_PLAN_ID_GROWTH=plan_<id>
RAZORPAY_PLAN_ID_BUSINESS=plan_<id>
RAZORPAY_PLAN_ID_ENTERPRISE=plan_<id>

# Stripe
STRIPE_SECRET_KEY=sk_live_<your-secret-key>
STRIPE_WEBHOOK_SECRET=whsec_<your-webhook-secret>
STRIPE_PRICE_ID_STARTER=price_<id>
STRIPE_PRICE_ID_GROWTH=price_<id>
STRIPE_PRICE_ID_BUSINESS=price_<id>
STRIPE_PRICE_ID_ENTERPRISE=price_<id>

# ============================================================
# WORKER / CRON
# ============================================================

# Broadcast worker (generate with: openssl rand -hex 32)
BROADCAST_CRON_SECRET=<your-long-random-string>

# ============================================================
# OPTIONAL
# ============================================================

# Meta App ID (for template image headers + Embedded Signup)
META_APP_ID=<your-meta-app-id>
NEXT_PUBLIC_FACEBOOK_APP_ID=<your-fb-app-id>
NEXT_PUBLIC_FACEBOOK_API_VERSION=v21.0

# Allowed invite hostnames
ALLOWED_INVITE_HOSTS=sendly.yourdomain.com

# App locale
NEXT_PUBLIC_APP_LOCALE=en

# AI timeouts
AI_REQUEST_TIMEOUT_MS=30000
AI_CONTEXT_MESSAGE_LIMIT=20
```

---

## Step 4: First Deploy

### 4.1 Trigger Build

In Coolify → Your App:
1. Click **Deploy** button
2. Watch build logs

The first build takes 5-10 minutes. Subsequent builds with cache are faster.

### 4.2 Watch Logs

```bash
# Or via SSH on VPS:
docker logs -f sendly-web
```

### 4.3 Verify Deployment

1. Open `https://sendly.yourdomain.com`
2. You should see the Sendly login page
3. Try signing up with a new account

---

## Step 5: Run Production Migrations

Apply all migrations to the production database:

```bash
# On VPS, navigate to migrations directory
cd /opt/sendly/migrations

# Or run from local machine via SSH tunnel
ssh -L 5432:localhost:5432 root@your-vps-ip

# Then locally:
cd /Users/mehedihasan/Desktop/wacrm-sendly-mod/sendly-wacrm/supabase/migrations

# Run all migrations in order
for file in $(ls -1 *.sql | sort); do
  echo "Applying $file..."
  PGPASSWORD=<postgres-password> psql \
    -h localhost \
    -p 5432 \
    -U postgres \
    -d sendly \
    -f "$file"
  echo "✅ $file applied"
done
```

---

## Step 6: Set Up Cron Jobs

### 6.1 Broadcast Worker Cron

The broadcast queue needs a cron endpoint to drain jobs. Set this up with a cron scheduler.

**Option A: Coolify Built-in Cron**

In Coolify → Your App → **Scheduled Tasks**:
1. Click **+ Add Task**
2. Name: `Broadcast Worker`
3. Command: `curl -X GET -H "x-cron-secret: $BROADCAST_CRON_SECRET" https://sendly.yourdomain.com/api/whatsapp/broadcast/cron`
4. Schedule: `* * * * *` (every minute)

**Option B: VPS Cron**

```bash
crontab -e

# Add (replace with your actual secret and domain)
* * * * * curl -s -X GET \
  -H "x-cron-secret: your-broadcast-cron-secret" \
  https://sendly.yourdomain.com/api/whatsapp/broadcast/cron \
  >> /var/log/sendly-cron.log 2>&1
```

**Option C: External Cron Service**

Use [cron-job.org](https://cron-job.org) or Vercel Cron:
- URL: `https://sendly.yourdomain.com/api/whatsapp/broadcast/cron`
- Method: GET
- Header: `x-cron-secret: <your-secret>`
- Interval: Every 1 minute

### 6.2 Automation Engine Cron (if using Wait steps)

```bash
# Add to crontab
* * * * * curl -s -X GET \
  -H "x-cron-secret: your-automation-cron-secret" \
  https://sendly.yourdomain.com/api/automations/cron \
  >> /var/log/sendly-automation-cron.log 2>&1
```

---

## Step 7: Configure GitHub Auto-Deploy

### 7.1 Coolify Webhook

1. In Coolify → Your App → **Webhooks**
2. Copy the webhook URL

### 7.2 Add to GitHub

1. Go to your GitHub repo → **Settings** → **Webhooks** → **Add webhook**
2. Payload URL: (Coolify webhook URL)
3. Content type: `application/json`
4. Events: **Just the push event**
5. Branch filter: `main`

Now every push to `main` triggers an automatic deployment.

---

## Step 8: Configure Webhook on Meta

After deployment:

1. Go to [Meta for Developers](https://developers.facebook.com)
2. Your App → WhatsApp → Configuration
3. Edit Webhook section:
   - **Callback URL:** `https://sendly.yourdomain.com/api/whatsapp/webhook`
   - **Verify Token:** (the verify token you set in WhatsApp settings)
4. Click **Verify and Save**
5. Subscribe to: `messages`, `message_deliveries`, `message_reads`, `messaging_postbacks`

---

## Step 9: Set Up Staging Environment

Create a parallel staging environment for testing before production:

### 9.1 Add Staging Environment in Coolify

1. Projects → Sendly Production → **+ Add Environment**
2. Name: `staging`

### 9.2 Add Staging Application

1. Same config as production but:
   - Branch: `staging` (create this in GitHub)
   - Domain: `staging.sendly.yourdomain.com`
   - Use separate Supabase project (or same DB with different schema)

### 9.3 Staging-Specific Env Vars

```bash
NEXT_PUBLIC_SITE_URL=https://staging.sendly.yourdomain.com
WHATSAPP_TEMPLATES_DRY_RUN=true  # Don't submit real templates in staging
# Use Razorpay/Stripe test keys:
RAZORPAY_KEY_ID=rzp_test_<id>
STRIPE_SECRET_KEY=sk_test_<id>
```

---

## Step 10: Health Checks

Configure health monitoring:

### 10.1 Coolify Health Check

In Coolify → Your App → **Health Check**:
- Path: `/api/health` (or `/`)
- Port: `3000`
- Interval: `30s`
- Timeout: `10s`
- Retries: `3`

### 10.2 Add Health Endpoint

Create `src/app/api/health/route.ts` if not already present:

```typescript
import { NextResponse } from 'next/server'

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version ?? 'unknown',
  })
}
```

---

## Deployment Checklist

### Before First Deploy

- [ ] All migrations applied
- [ ] Storage buckets created
- [ ] `ENCRYPTION_KEY` generated and saved
- [ ] `META_APP_SECRET` configured
- [ ] Billing keys configured
- [ ] `BROADCAST_CRON_SECRET` set
- [ ] DNS records pointing to VPS
- [ ] SSL certificates issued

### After First Deploy

- [ ] Can access `https://sendly.yourdomain.com`
- [ ] Can sign up and log in
- [ ] WhatsApp settings page loads
- [ ] Billing page loads
- [ ] Cron jobs configured
- [ ] Meta webhook configured and verified
- [ ] Test message send works

### Ongoing

- [ ] Auto-deploy on push to `main` working
- [ ] Staging environment tested before production deploys
- [ ] Backups running daily
- [ ] Logs monitored

---

## Update Process (Maintenance)

```bash
# On local machine — typical deploy flow:

# 1. Work on feature branch
git checkout -b feature/my-feature

# 2. Test locally
npm run dev

# 3. Run tests
npm test -- --run

# 4. Run typecheck
npm run typecheck

# 5. Merge to main
git checkout main
git merge feature/my-feature
git push origin main

# 6. Coolify auto-deploys from main
# 7. Watch logs in Coolify dashboard
```

For database changes:

```bash
# After deploying, apply new migrations
# (In Coolify console or via SSH)
docker exec -i supabase-db psql -U postgres -d sendly < \
  /opt/sendly/migrations/XXX_new_migration.sql
```

---

## Rollback Procedure

If a deployment breaks production:

```bash
# In Coolify → Your App → Deployments
# Find last working deployment
# Click "Rollback" on that deployment
```

For database rollbacks:

```bash
# Keep rollback scripts with each migration
# e.g., migrations/XXX_migration.down.sql
docker exec -i supabase-db psql -U postgres -d sendly < \
  /opt/sendly/migrations/XXX_migration.down.sql
```

---

**Status:** Sendly is production-ready and auto-deploying ✅
