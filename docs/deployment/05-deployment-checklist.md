# Production Deployment Checklist

Complete checklist for deploying Sendly to production.

---

## Pre-Deployment

### Infrastructure
- [ ] VPS provisioned (4 vCPU, 8GB RAM, 80GB disk)
- [ ] Ubuntu 22.04 LTS installed
- [ ] SSH key authentication configured
- [ ] Firewall rules configured (UFW: 22, 80, 443)
- [ ] Domain DNS records configured and propagated
- [ ] SSL certificates obtained (Let's Encrypt)
- [ ] Docker and Docker Compose installed
- [ ] Coolify installed and accessible

### Supabase
- [ ] Supabase Docker Compose deployed
- [ ] PostgreSQL accessible on port 5432 (internal only)
- [ ] All secrets generated and saved securely
- [ ] Database `sendly` created
- [ ] All 67 migrations applied successfully
- [ ] Storage buckets created (`chat-media`, `profile-pictures`, `product-images`)
- [ ] Extensions enabled (`vector`, `pg_cron`)
- [ ] Supabase Studio accessible
- [ ] Database backups configured (cron)
- [ ] PostgreSQL performance tuning applied

### Application Secrets
- [ ] `ENCRYPTION_KEY` generated (64 hex chars)
- [ ] `META_APP_SECRET` obtained from Meta
- [ ] `BROADCAST_CRON_SECRET` generated
- [ ] `AUTOMATION_CRON_SECRET` generated
- [ ] All secrets saved in password manager

### Billing Setup (if applicable)
- [ ] Razorpay account created
- [ ] Razorpay test keys obtained
- [ ] Razorpay live keys obtained
- [ ] Razorpay plans created with IDs
- [ ] Razorpay webhook configured
- [ ] Stripe account created
- [ ] Stripe test keys obtained
- [ ] Stripe live keys obtained
- [ ] Stripe products/prices created with IDs
- [ ] Stripe webhook configured

### WhatsApp/Meta Setup
- [ ] Meta Developer account created
- [ ] Meta App created
- [ ] WhatsApp product added to Meta App
- [ ] App Secret obtained
- [ ] App ID obtained
- [ ] Business verification submitted (if required)
- [ ] Facebook App ID configured for Embedded Signup

---

## Deployment Steps

### 1. GitHub Setup
- [ ] Repository created on GitHub
- [ ] `main` branch pushed
- [ ] `staging` branch created
- [ ] `production` branch created (optional)
- [ ] `.gitignore` excludes `.env*`, `node_modules`, `.next`
- [ ] No secrets committed to repo
- [ ] Coolify webhook configured for auto-deploy

### 2. Coolify Application Setup
- [ ] Project created in Coolify
- [ ] Production environment added
- [ ] Staging environment added
- [ ] GitHub source connected
- [ ] Application resource created
- [ ] Dockerfile build method selected
- [ ] Domain configured: `sendly.yourdomain.com`
- [ ] SSL enabled

### 3. Environment Variables (Coolify)

**Build Variables (NEXT_PUBLIC_*):**
- [ ] `NEXT_PUBLIC_SUPABASE_URL`
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- [ ] `NEXT_PUBLIC_SITE_URL`
- [ ] `NEXT_PUBLIC_APP_LOCALE`
- [ ] `NEXT_PUBLIC_FACEBOOK_APP_ID`
- [ ] `NEXT_PUBLIC_FACEBOOK_API_VERSION`

**Runtime Environment Variables:**
- [ ] `SUPABASE_SERVICE_ROLE_KEY`
- [ ] `ENCRYPTION_KEY`
- [ ] `META_APP_SECRET`
- [ ] `META_APP_ID`
- [ ] All Razorpay keys and plan IDs
- [ ] All Stripe keys and price IDs
- [ ] `BROADCAST_CRON_SECRET`
- [ ] `AUTOMATION_CRON_SECRET`
- [ ] `ALLOWED_INVITE_HOSTS`

### 4. First Deployment
- [ ] Clicked "Deploy" in Coolify
- [ ] Build completed successfully (5-10 min)
- [ ] Application started
- [ ] Health check passing
- [ ] Logs show no errors
- [ ] Can access `https://sendly.yourdomain.com`

### 5. Database Migrations
- [ ] All 67 migrations applied to production database
- [ ] Tables verified: `\dt` in psql shows all tables
- [ ] Sample query works: `SELECT * FROM organizations LIMIT 1;`
- [ ] No errors in migration logs

### 6. Post-Deployment Configuration

**Cron Jobs:**
- [ ] Broadcast worker cron configured (every 1 minute)
- [ ] Automation cron configured (every 1 minute)
- [ ] Database backup cron configured (daily at 3 AM)
- [ ] Supabase backup cron configured (daily at 2 AM)
- [ ] All cron jobs tested manually

**Meta Webhooks:**
- [ ] Webhook URL configured: `https://sendly.yourdomain.com/api/whatsapp/webhook`
- [ ] Webhook verified with Meta
- [ ] Webhook subscribed to: `messages`, `message_deliveries`, `message_reads`, `messaging_postbacks`
- [ ] Test message sent from Meta test number received

**Billing Webhooks:**
- [ ] Razorpay webhook URL: `https://sendly.yourdomain.com/api/billing/razorpay`
- [ ] Razorpay webhook secret configured
- [ ] Test webhook event received
- [ ] Stripe webhook URL: `https://sendly.yourdomain.com/api/billing/stripe`
- [ ] Stripe webhook secret configured
- [ ] Test webhook event received

---

## Testing

### Smoke Tests
- [ ] Can load homepage
- [ ] Can sign up with new account
- [ ] Receives verification email
- [ ] Can log in
- [ ] Dashboard loads
- [ ] Can create a company
- [ ] Company switcher shows new company
- [ ] Can switch between companies
- [ ] Data isolated per company

### WhatsApp Tests
- [ ] Can navigate to WhatsApp settings
- [ ] Mode selection shows (Standard vs Coexistence)
- [ ] Can enter manual configuration
- [ ] Can save configuration
- [ ] Configuration validates successfully
- [ ] Can send test message
- [ ] Receives webhook for inbound message
- [ ] Message appears in inbox
- [ ] Session window indicator shows correct status

### Billing Tests
- [ ] Billing page loads
- [ ] Usage meters show correct values
- [ ] Can click "Upgrade" button
- [ ] Razorpay checkout modal opens
- [ ] Can complete test payment
- [ ] Stripe checkout works (if USD)
- [ ] Subscription status updates after payment
- [ ] Invoice appears in billing page

### Broadcast Tests
- [ ] Can create broadcast
- [ ] Can select contacts
- [ ] Can choose template
- [ ] Broadcast enqueues (202 Accepted)
- [ ] Cron worker processes jobs
- [ ] Messages delivered
- [ ] Broadcast status updates
- [ ] Can view broadcast results

### Performance Tests
- [ ] Page load time < 3 seconds
- [ ] Inbox loads within 2 seconds
- [ ] Realtime updates work
- [ ] No memory leaks after 1 hour
- [ ] Database connections don't exhaust pool
- [ ] Can handle 10 concurrent users

---

## Monitoring Setup

### Application Monitoring
- [ ] Coolify health check configured
- [ ] Application logs accessible
- [ ] Error tracking configured (Sentry or similar)
- [ ] Uptime monitoring configured (UptimeRobot, Pingdom)
- [ ] Alerts configured for downtime

### Database Monitoring
- [ ] Database size tracking
- [ ] Connection count monitoring
- [ ] Slow query logging enabled
- [ ] Daily backup verification

### System Monitoring
- [ ] Disk usage alerts (>80%)
- [ ] Memory usage alerts (>90%)
- [ ] CPU usage monitoring
- [ ] Network traffic monitoring

---

## Security

### Application Security
- [ ] All secrets encrypted at rest
- [ ] Row Level Security (RLS) enabled on all tables
- [ ] RLS policies tested (tenant isolation verified)
- [ ] API rate limiting enabled
- [ ] CORS configured correctly
- [ ] No secrets in browser console/network
- [ ] No secrets in error messages

### Server Security
- [ ] SSH key-only authentication
- [ ] Root login disabled
- [ ] Firewall configured (UFW)
- [ ] Fail2Ban installed
- [ ] Automatic security updates enabled
- [ ] All services run as non-root users
- [ ] PostgreSQL not exposed to internet
- [ ] Redis password-protected

### Webhook Security
- [ ] Meta webhook signature verified
- [ ] Billing webhook signatures verified
- [ ] Cron endpoints require secret header
- [ ] No unauthenticated endpoints

---

## Documentation

- [ ] `.env.example` file updated
- [ ] Deployment guide followed
- [ ] Runbook created for common tasks
- [ ] Rollback procedure documented
- [ ] Contact list for emergencies
- [ ] Admin credentials saved securely

---

## Backup & Recovery

### Backups
- [ ] Database backups running daily
- [ ] Supabase backups running daily
- [ ] Backup retention policy: 7 days
- [ ] Backups stored in `/backup/`
- [ ] Off-site backup configured (optional but recommended)

### Recovery Testing
- [ ] Backup restore tested successfully
- [ ] Recovery time objective (RTO) documented
- [ ] Recovery point objective (RPO) documented
- [ ] Disaster recovery plan written

---

## Post-Launch

### Day 1
- [ ] Monitor logs for errors
- [ ] Check all cron jobs ran successfully
- [ ] Verify webhooks receiving events
- [ ] Check database size and growth
- [ ] Verify backups completed

### Week 1
- [ ] Review error logs
- [ ] Check performance metrics
- [ ] Verify billing working end-to-end
- [ ] Test all major features
- [ ] Collect user feedback

### Month 1
- [ ] Review and optimize slow queries
- [ ] Check disk space usage trends
- [ ] Review and tune memory allocation
- [ ] Update dependencies if needed
- [ ] Security audit

---

## Staging Environment

Repeat all steps above for staging:
- [ ] Staging subdomain: `staging.sendly.yourdomain.com`
- [ ] Separate Supabase instance (or schema)
- [ ] Test/sandbox payment keys
- [ ] Meta test number configured
- [ ] `WHATSAPP_TEMPLATES_DRY_RUN=true`
- [ ] Auto-deploy from `staging` branch

---

## Rollback Plan

If deployment fails:

1. **Application Rollback:**
   - In Coolify → Deployments → Select last working deployment → Rollback

2. **Database Rollback:**
   - Have `.down.sql` files for each migration
   - Run: `psql -U postgres -d sendly < migrations/XXX_migration.down.sql`

3. **Verify:**
   - Check application loads
   - Test critical paths
   - Monitor logs

---

## Sign-Off

**Deployment Date:** ______________

**Deployed By:** ______________

**Verified By:** ______________

**Production URL:** `https://sendly.yourdomain.com`

**Status:** 
- [ ] ✅ Ready for Production
- [ ] ⚠️ Ready with Warnings
- [ ] ❌ Not Ready

**Notes:**
_____________________________________________
_____________________________________________
_____________________________________________

---

## Support Contacts

| Role | Name | Contact |
|---|---|---|
| Infrastructure | | |
| Database | | |
| Application | | |
| Security | | |
| Meta Support | | |
| Hosting Provider | | |

---

**Checklist Version:** 1.0  
**Last Updated:** 2024-11-21
