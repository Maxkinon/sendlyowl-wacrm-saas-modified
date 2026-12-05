# Monitoring & Observability Runbook

Production monitoring setup for Sendly.

---

## Health Endpoints

### Liveness Probe
```
GET /api/health
```
Returns `{ "status": "ok", "timestamp": "..." }` with HTTP 200.
No authentication. Use this for Coolify health checks and uptime monitors.

### Detailed Platform Health
```
GET /api/health?detailed=1
x-health-secret: <HEALTH_SECRET>
```
Returns row counts for key tables (organizations, contacts, messages, etc.).
Set `HEALTH_SECRET` in env vars. Never expose this endpoint publicly.

---

## Uptime Monitoring

Set up [UptimeRobot](https://uptimerobot.com) or similar:

| Monitor | URL | Interval | Alert |
|---|---|---|---|
| App liveness | `https://sendly.yourdomain.com/api/health` | 5 min | Email + Slack |
| WhatsApp webhook | `https://sendly.yourdomain.com/api/whatsapp/webhook` (GET verify test) | 10 min | Email |
| Broadcast cron | Check queue depth via detailed health | 15 min | Email if pending > 1000 |

---

## Key Metrics to Track

### Application

| Metric | Source | Alert threshold |
|---|---|---|
| Broadcast jobs pending | `SELECT count(*) FROM broadcast_jobs WHERE status = 'pending'` | > 1000 |
| Stalled broadcast jobs | `SELECT count(*) FROM broadcast_jobs WHERE status = 'running' AND claimed_at < NOW() - INTERVAL '25 min'` | > 0 |
| Platform tickets open | `SELECT count(*) FROM platform_tickets WHERE status = 'open'` | > 50 |
| Coexistence jobs pending | `SELECT count(*) FROM business_app_sync_jobs WHERE status = 'pending'` | > 50 |

### Database

```sql
-- Table sizes (run weekly)
SELECT
  schemaname,
  tablename,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS size,
  pg_size_pretty(pg_relation_size(schemaname||'.'||tablename)) AS table_size,
  pg_size_pretty(pg_indexes_size(schemaname||'.'||tablename)) AS indexes_size
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC
LIMIT 15;
```

```sql
-- Dead tuple bloat (run after high-write periods)
SELECT
  relname AS table,
  n_dead_tup AS dead_tuples,
  n_live_tup AS live_tuples,
  round(n_dead_tup::numeric / NULLIF(n_live_tup, 0) * 100, 2) AS dead_pct,
  last_autovacuum
FROM pg_stat_user_tables
WHERE n_dead_tup > 10000
ORDER BY n_dead_tup DESC;
```

```sql
-- Slow queries (requires pg_stat_statements extension)
SELECT
  round(total_exec_time::numeric, 2) AS total_ms,
  calls,
  round(mean_exec_time::numeric, 2) AS avg_ms,
  left(query, 100) AS query
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 20;
```

```sql
-- Index usage (unused indexes waste write overhead)
SELECT
  schemaname,
  tablename,
  indexname,
  idx_scan,
  idx_tup_read,
  pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE idx_scan < 10
  AND schemaname = 'public'
ORDER BY pg_relation_size(indexrelid) DESC;
```

---

## Broadcast Queue Health

The broadcast queue should drain to zero pending jobs within 2–3 cron ticks (2–3 minutes):

```sql
-- Current queue state
SELECT
  status,
  count(*),
  min(created_at) AS oldest,
  max(created_at) AS newest
FROM broadcast_jobs
GROUP BY status;
```

If `pending` count is growing:
1. Check the cron endpoint is being called (`x-cron-secret` header correct)
2. Check `BROADCAST_CRON_SECRET` env var is set
3. Check application logs for worker errors
4. Manually trigger: `curl -H "x-cron-secret: <secret>" https://sendly.yourdomain.com/api/whatsapp/broadcast/cron`

---

## Log Aggregation

Coolify streams container logs. For structured log search, forward to:
- **Papertrail** (simple syslog forwarding)
- **Loki + Grafana** (self-hosted)
- **Betterstack Logs** (simple, affordable)

Key log patterns to alert on:

| Pattern | Severity | Meaning |
|---|---|---|
| `[webhook] rejected request with invalid signature` | WARNING | Probe or misconfigured Meta app |
| `[broadcast-worker] job .* failed` | ERROR | Delivery failure |
| `[ai auto-reply].*hit the per-account rate limit` | INFO | High AI usage |
| `token_corrupted\|TOKEN_DECRYPT_FAILED` | ERROR | ENCRYPTION_KEY mismatch |
| `[coexistence-sync].*failed` | WARNING | Business App sync issue |

---

## Disk Usage Alerts

Set an alert when disk usage exceeds 70%:

```bash
# On VPS, add to cron:
# Check every hour, alert at 70%
0 * * * * df -h / | awk 'NR==2{print $5}' | \
  awk -F'%' '{if ($1 > 70) print "DISK ALERT: " $1 "% used"}' \
  >> /var/log/disk-alert.log 2>&1
```

Expected growth:
- **Messages:** ~1 KB/message → 3,000 msg/day = 3 MB/day = ~1 GB/year
- **Media (Supabase storage):** Variable; set a 16 MB per-file limit (already enforced)
- **Database indexes:** ~20–30% of table size

---

## Backup Verification

Run monthly:

```bash
# 1. Download latest backup
cp /backup/supabase/sendly_$(ls -t /backup/supabase/sendly_*.sql.gz | head -1) /tmp/restore-test.sql.gz

# 2. Restore to test DB
docker exec -i supabase-db createdb -U postgres sendly_restore_test
zcat /tmp/restore-test.sql.gz | docker exec -i supabase-db psql -U postgres -d sendly_restore_test

# 3. Spot-check
docker exec -it supabase-db psql -U postgres -d sendly_restore_test -c "SELECT count(*) FROM contacts;"

# 4. Clean up
docker exec -i supabase-db dropdb -U postgres sendly_restore_test
```

---

## Incident Response

### WhatsApp messages not arriving

1. Check Meta App dashboard — webhook subscription status
2. `GET /api/whatsapp/config` — is it connected?
3. Check webhook logs for signature errors
4. Verify `META_APP_SECRET` matches the Meta App secret

### Broadcasts stuck

1. Check `broadcast_jobs WHERE status = 'pending'`
2. Check cron endpoint is configured and running
3. Look for `failBroadcastJob` in logs
4. Check `whatsapp_config.status = 'connected'` for the account

### Database slow

1. Run the slow queries query above
2. Check for missing ANALYZE: `ANALYZE contacts; ANALYZE messages;`
3. Check index usage for the slow table
4. Run VACUUM on bloated tables

### High memory on VPS

```bash
# Find memory hogs
docker stats --no-stream

# Restart Supabase if needed (zero-downtime during low traffic)
docker restart supabase-db supabase-realtime
```

---

## Scheduled Maintenance Checklist (Monthly)

- [ ] Run backup restore test
- [ ] Run `VACUUM ANALYZE` on contacts, messages, conversations
- [ ] Check index usage — drop unused indexes
- [ ] Review slow query log
- [ ] Check disk usage trend
- [ ] Review `audit_logs` for suspicious admin actions
- [ ] Update Node.js and dependencies if security patches available
- [ ] Review Supabase version and apply updates
