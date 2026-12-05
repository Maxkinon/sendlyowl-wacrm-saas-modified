# Self-Hosted Supabase Deployment Guide

Deploy Supabase on your VPS using Docker Compose.

## Prerequisites

- Completed `01-vps-setup.md`
- Docker and Docker Compose installed
- Domain: `supabase.sendly.yourdomain.com` (A record pointing to VPS)

---

## Step 1: Create Supabase Directory

```bash
mkdir -p /opt/supabase
cd /opt/supabase
```

---

## Step 2: Clone Supabase Docker

```bash
git clone --depth 1 https://github.com/supabase/supabase
cd supabase/docker
```

---

## Step 3: Generate Secrets

Supabase needs several secrets. Generate them:

```bash
# JWT Secret (must be at least 32 characters)
JWT_SECRET=$(openssl rand -base64 32)

# Anon Key (public, used in browser)
ANON_KEY=$(echo '{"role":"anon","iss":"supabase"}' | \
  docker run --rm -i supabase/gotrue:latest jwt generate --secret "$JWT_SECRET")

# Service Role Key (admin, never expose to browser)
SERVICE_ROLE_KEY=$(echo '{"role":"service_role","iss":"supabase"}' | \
  docker run --rm -i supabase/gotrue:latest jwt generate --secret "$JWT_SECRET")

# Postgres Password
POSTGRES_PASSWORD=$(openssl rand -base64 32)

# Dashboard Password
DASHBOARD_PASSWORD=$(openssl rand -base64 16)

# Save to file for reference
cat > /opt/supabase/secrets.txt <<EOF
JWT_SECRET=$JWT_SECRET
ANON_KEY=$ANON_KEY
SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
DASHBOARD_PASSWORD=$DASHBOARD_PASSWORD
EOF

chmod 600 /opt/supabase/secrets.txt

echo "✅ Secrets generated and saved to /opt/supabase/secrets.txt"
echo "⚠️  KEEP THIS FILE SECURE - DO NOT COMMIT TO GIT"
```

---

## Step 4: Configure Environment

Copy the example env file:

```bash
cp .env.example .env
```

Edit `.env`:

```bash
nano .env
```

Update these values:

```bash
############
# Secrets
############
POSTGRES_PASSWORD=<use generated value from secrets.txt>
JWT_SECRET=<use generated value from secrets.txt>
ANON_KEY=<use generated value from secrets.txt>
SERVICE_ROLE_KEY=<use generated value from secrets.txt>

############
# Database
############
POSTGRES_HOST=db
POSTGRES_PORT=5432
POSTGRES_DB=postgres

############
# API Proxy
############
KONG_HTTP_PORT=8000
KONG_HTTPS_PORT=8443

############
# API
############
API_EXTERNAL_URL=https://supabase.sendly.yourdomain.com

############
# Auth
############
SITE_URL=https://sendly.yourdomain.com
ADDITIONAL_REDIRECT_URLS=
DISABLE_SIGNUP=false
JWT_EXPIRY=3600

ENABLE_EMAIL_SIGNUP=true
ENABLE_EMAIL_AUTOCONFIRM=false

SMTP_ADMIN_EMAIL=admin@sendly.yourdomain.com
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_USER=apikey
SMTP_PASS=<your-sendgrid-api-key>
SMTP_SENDER_NAME=Sendly

############
# Dashboard
############
DASHBOARD_USERNAME=admin
DASHBOARD_PASSWORD=<use generated value from secrets.txt>

STUDIO_PORT=3000

############
# Realtime
############
# No changes needed for defaults

############
# Storage
############
STORAGE_BACKEND=file
FILE_SIZE_LIMIT=52428800

############
# Functions (Edge Functions)
############
# No changes needed unless using Functions

############
# Logs
############
LOGFLARE_API_KEY=<optional>

############
# Rate Limiting
############
# No changes needed for defaults
```

---

## Step 5: Configure Reverse Proxy

Create Traefik labels file for Coolify integration:

```bash
nano docker-compose.yml
```

Add Traefik labels to the `kong` service:

```yaml
  kong:
    # ... existing config ...
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.supabase.rule=Host(`supabase.sendly.yourdomain.com`)"
      - "traefik.http.routers.supabase.entrypoints=websecure"
      - "traefik.http.routers.supabase.tls=true"
      - "traefik.http.routers.supabase.tls.certresolver=letsencrypt"
      - "traefik.http.services.supabase.loadbalancer.server.port=8000"
      
  studio:
    # ... existing config ...
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.supabase-studio.rule=Host(`studio.sendly.yourdomain.com`)"
      - "traefik.http.routers.supabase-studio.entrypoints=websecure"
      - "traefik.http.routers.supabase-studio.tls=true"
      - "traefik.http.routers.supabase-studio.tls.certresolver=letsencrypt"
      - "traefik.http.services.supabase-studio.loadbalancer.server.port=3000"
```

---

## Step 6: Start Supabase

```bash
cd /opt/supabase/supabase/docker

# Pull images
docker compose pull

# Start services
docker compose up -d

# Check logs
docker compose logs -f

# Wait for services to be healthy (takes 2-3 minutes)
docker compose ps
```

All services should show `healthy` or `running`.

---

## Step 7: Verify Installation

### 7.1 Check Services

```bash
docker compose ps
```

Should show:
- `supabase-db` (PostgreSQL)
- `supabase-auth` (GoTrue)
- `supabase-rest` (PostgREST)
- `supabase-realtime` (Realtime)
- `supabase-storage` (Storage)
- `supabase-kong` (API Gateway)
- `supabase-studio` (Dashboard)

### 7.2 Access Studio

Open `https://studio.sendly.yourdomain.com` in browser.

Login with:
- Username: `admin`
- Password: (from secrets.txt)

### 7.3 Test API

```bash
# Test anon endpoint
curl https://supabase.sendly.yourdomain.com/rest/v1/ \
  -H "apikey: <ANON_KEY from secrets.txt>"

# Should return Supabase version info
```

---

## Step 8: Run Sendly Migrations

Now that Supabase is running, apply the Sendly schema:

```bash
# Connect to Postgres
docker exec -it supabase-db psql -U postgres

# In psql:
CREATE DATABASE sendly;
\c sendly
\q
```

Copy migrations to VPS:

```bash
# On your local machine:
scp -r /Users/mehedihasan/Desktop/wacrm-sendly-mod/sendly-wacrm/supabase/migrations \
  root@your-vps-ip:/opt/sendly/migrations
```

Run migrations:

```bash
# On VPS:
cd /opt/sendly

# Run each migration in order
for file in migrations/*.sql; do
  echo "Running $file..."
  docker exec -i supabase-db psql -U postgres -d sendly < "$file"
done

echo "✅ All migrations applied"
```

Verify:

```bash
docker exec -it supabase-db psql -U postgres -d sendly

# In psql:
\dt  # List tables
SELECT * FROM organizations LIMIT 1;  # Should return empty result (no error)
\q
```

---

## Step 9: Configure Storage Buckets

Create required storage buckets for Sendly:

```bash
# Using Studio UI:
# 1. Go to Storage → Buckets
# 2. Create these buckets:

# Bucket: chat-media
# - Public: No
# - File size limit: 16 MB
# - Allowed MIME types: image/*, video/*, audio/*, application/pdf

# Bucket: profile-pictures
# - Public: Yes
# - File size limit: 2 MB
# - Allowed MIME types: image/*

# Bucket: product-images
# - Public: Yes
# - File size limit: 5 MB
# - Allowed MIME types: image/*
```

Or via SQL:

```sql
-- Connect to sendly database
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('chat-media', 'chat-media', false),
  ('profile-pictures', 'profile-pictures', true),
  ('product-images', 'product-images', true);
```

---

## Step 10: Enable Required Extensions

```bash
docker exec -it supabase-db psql -U postgres -d sendly
```

```sql
-- Enable pgvector for AI embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- Enable pg_cron for scheduled jobs (optional)
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Verify
\dx
```

---

## Step 11: Set Up Backups

### 11.1 Database Backup Script

Create `/root/backup-supabase.sh`:

```bash
#!/bin/bash
set -e

BACKUP_DIR="/backup/supabase"
DATE=$(date +%Y%m%d_%H%M%S)
RETENTION_DAYS=7

mkdir -p $BACKUP_DIR

# Backup Sendly database
docker exec supabase-db pg_dump -U postgres -d sendly | gzip > "$BACKUP_DIR/sendly_$DATE.sql.gz"

# Backup auth (users, sessions)
docker exec supabase-db pg_dump -U postgres -d postgres -t auth.* | gzip > "$BACKUP_DIR/auth_$DATE.sql.gz"

# Clean old backups
find $BACKUP_DIR -name "*.sql.gz" -mtime +$RETENTION_DAYS -delete

echo "Supabase backup completed: $DATE"
```

Make executable:

```bash
chmod +x /root/backup-supabase.sh
```

### 11.2 Cron Job

```bash
crontab -e

# Add (runs at 3 AM daily)
0 3 * * * /root/backup-supabase.sh >> /var/log/supabase-backup.log 2>&1
```

---

## Step 12: Performance Tuning

Edit PostgreSQL config for production:

```bash
docker exec -it supabase-db bash
nano /var/lib/postgresql/data/postgresql.conf
```

Adjust these (for 8GB RAM VPS):

```conf
# Memory
shared_buffers = 2GB
effective_cache_size = 6GB
maintenance_work_mem = 512MB
work_mem = 32MB

# Connections
max_connections = 200

# Checkpoint
checkpoint_completion_target = 0.9
wal_buffers = 16MB
default_statistics_target = 100

# Query Planner
random_page_cost = 1.1
effective_io_concurrency = 200

# Logging
log_min_duration_statement = 1000  # Log slow queries (>1s)
```

Restart PostgreSQL:

```bash
docker restart supabase-db
```

---

## Step 13: Monitoring

### 13.1 Check Logs

```bash
# All services
docker compose -f /opt/supabase/supabase/docker/docker-compose.yml logs -f

# Specific service
docker logs -f supabase-db
docker logs -f supabase-kong
```

### 13.2 Database Stats

```bash
docker exec -it supabase-db psql -U postgres -d sendly
```

```sql
-- Database size
SELECT pg_size_pretty(pg_database_size('sendly'));

-- Table sizes
SELECT
  schemaname,
  tablename,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS size
FROM pg_tables
WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC
LIMIT 20;

-- Active connections
SELECT count(*) FROM pg_stat_activity WHERE state = 'active';
```

---

## Troubleshooting

### Services Won't Start

```bash
# Check logs
docker compose -f /opt/supabase/supabase/docker/docker-compose.yml logs

# Check env vars
cat /opt/supabase/supabase/docker/.env | grep -v "PASSWORD\|SECRET\|KEY"

# Restart all
docker compose -f /opt/supabase/supabase/docker/docker-compose.yml restart
```

### Can't Connect to Database

```bash
# Check if port 5432 is exposed (should NOT be for security)
docker compose ps

# Connect internally
docker exec -it supabase-db psql -U postgres

# Check users
\du
```

### Studio Not Loading

```bash
# Check Studio logs
docker logs supabase-studio

# Restart
docker restart supabase-studio

# Check Traefik routing
docker logs coolify-proxy | grep supabase
```

### Out of Disk Space

```bash
# Check database size
docker exec -it supabase-db du -sh /var/lib/postgresql/data

# Vacuum database
docker exec -it supabase-db psql -U postgres -d sendly -c "VACUUM FULL;"
```

---

## Security Checklist

- [ ] Strong passwords generated
- [ ] Service role key kept secret
- [ ] PostgreSQL not exposed to internet
- [ ] SSL/TLS enabled
- [ ] Backups scheduled
- [ ] Row Level Security policies tested
- [ ] Firewall rules configured

---

## Important URLs

- **API:** `https://supabase.sendly.yourdomain.com`
- **Studio:** `https://studio.sendly.yourdomain.com`
- **Postgres:** `localhost:5432` (internal only)

---

## Connection Details for Sendly App

Add these to Sendly's `.env.production`:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://supabase.sendly.yourdomain.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from secrets.txt>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from secrets.txt>
```

---

**Status:** Supabase is production-ready ✅

**Next:** Deploy Sendly app → `03-sendly-deployment.md`
