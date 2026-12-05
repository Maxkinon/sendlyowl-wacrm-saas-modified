# VPS Setup Guide for Sendly

This guide walks through setting up a production VPS for Sendly with Coolify.

## Prerequisites

- VPS with Ubuntu 22.04 LTS or newer
- Minimum specs: 4 vCPU, 8GB RAM, 80GB SSD
- Root or sudo access
- Domain name pointed to VPS IP (A records for `sendly.yourdomain.com` and `*.sendly.yourdomain.com`)

---

## Step 1: Initial Server Setup

### 1.1 Connect to VPS

```bash
ssh root@your-vps-ip
```

### 1.2 Update System

```bash
apt update && apt upgrade -y
```

### 1.3 Create Non-Root User (Optional but Recommended)

```bash
adduser deploy
usermod -aG sudo deploy
```

### 1.4 Set Up Firewall

```bash
# Allow SSH, HTTP, HTTPS
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
```

### 1.5 Set Hostname

```bash
hostnamectl set-hostname sendly-prod
```

---

## Step 2: Install Docker

### 2.1 Install Docker Engine

```bash
# Remove old versions if any
apt remove docker docker-engine docker.io containerd runc

# Install dependencies
apt install -y ca-certificates curl gnupg lsb-release

# Add Docker's official GPG key
mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg

# Set up repository
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null

# Install Docker
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Verify installation
docker --version
docker compose version
```

### 2.2 Configure Docker

```bash
# Add user to docker group (if using non-root)
usermod -aG docker deploy

# Start Docker on boot
systemctl enable docker
systemctl start docker

# Test Docker
docker run hello-world
```

---

## Step 3: Install Coolify

### 3.1 Install Coolify CLI

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
```

This script will:
- Install Coolify server
- Set up SSL with Let's Encrypt
- Configure reverse proxy (Traefik)
- Create initial admin user

### 3.2 Access Coolify Dashboard

1. Open `http://your-vps-ip:8000` in browser
2. Complete initial setup wizard:
   - Set admin email and password
   - Configure domain (e.g., `coolify.sendly.yourdomain.com`)
   - Enable SSL

### 3.3 Verify Installation

Check Coolify services are running:

```bash
docker ps
```

You should see containers for:
- `coolify`
- `coolify-proxy` (Traefik)
- `coolify-database` (PostgreSQL)
- `coolify-redis`

---

## Step 4: Configure DNS

Add these DNS records at your domain registrar:

### For Production

| Type | Name | Value | TTL |
|---|---|---|---|
| A | sendly | your-vps-ip | 300 |
| A | api.sendly | your-vps-ip | 300 |
| A | coolify.sendly | your-vps-ip | 300 |
| CNAME | *.sendly | sendly.yourdomain.com | 300 |

### For Staging (Optional)

| Type | Name | Value | TTL |
|---|---|---|---|
| A | staging.sendly | your-vps-ip | 300 |
| A | api-staging.sendly | your-vps-ip | 300 |

Wait 5-10 minutes for DNS propagation, then verify:

```bash
dig sendly.yourdomain.com
dig api.sendly.yourdomain.com
```

---

## Step 5: Install Additional Tools

### 5.1 PostgreSQL Client (for migrations)

```bash
apt install -y postgresql-client
```

### 5.2 Node.js (for local testing)

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node --version  # Should be v22.x
```

### 5.3 Monitoring Tools

```bash
# htop for process monitoring
apt install -y htop

# ncdu for disk usage
apt install -y ncdu

# netdata for system monitoring (optional)
bash <(curl -Ss https://my-netdata.io/kickstart.sh)
```

---

## Step 6: Security Hardening

### 6.1 Fail2Ban (Prevent Brute Force)

```bash
apt install -y fail2ban
systemctl enable fail2ban
systemctl start fail2ban
```

### 6.2 Automatic Security Updates

```bash
apt install -y unattended-upgrades
dpkg-reconfigure --priority=low unattended-upgrades
```

### 6.3 SSH Hardening

Edit `/etc/ssh/sshd_config`:

```bash
# Disable root login
PermitRootLogin no

# Disable password authentication (use SSH keys only)
PasswordAuthentication no

# Change default port (optional)
Port 2222
```

Then restart SSH:

```bash
systemctl restart sshd

# Update firewall if you changed the port
ufw allow 2222/tcp
ufw delete allow 22/tcp
```

---

## Step 7: Set Up Swap (If RAM < 8GB)

```bash
# Create 4GB swap file
fallocate -l 4G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile

# Make permanent
echo '/swapfile none swap sw 0 0' | tee -a /etc/fstab

# Verify
swapon --show
free -h
```

---

## Step 8: Install Redis (Standalone)

Coolify includes Redis, but for production you may want a dedicated instance:

```bash
# Install Redis
apt install -y redis-server

# Configure Redis
nano /etc/redis/redis.conf

# Set password (replace with strong password)
requirepass your-strong-redis-password

# Bind to localhost only (if on same VPS)
bind 127.0.0.1

# Enable persistence
save 900 1
save 300 10
save 60 10000

# Restart Redis
systemctl restart redis-server
systemctl enable redis-server

# Test
redis-cli
AUTH your-strong-redis-password
PING  # Should return PONG
```

---

## Step 9: Backup Setup

### 9.1 Create Backup Directory

```bash
mkdir -p /backup/sendly
```

### 9.2 Backup Script

Create `/root/backup-sendly.sh`:

```bash
#!/bin/bash
set -e

BACKUP_DIR="/backup/sendly"
DATE=$(date +%Y%m%d_%H%M%S)
RETENTION_DAYS=7

# Database backup (run this after Supabase is set up)
# pg_dump -h localhost -U postgres -d sendly > "$BACKUP_DIR/db_$DATE.sql"

# Docker volumes backup
docker run --rm \
  -v coolify_coolify-database:/data \
  -v $BACKUP_DIR:/backup \
  alpine tar czf /backup/coolify-db_$DATE.tar.gz -C /data .

# Clean old backups
find $BACKUP_DIR -name "*.sql" -mtime +$RETENTION_DAYS -delete
find $BACKUP_DIR -name "*.tar.gz" -mtime +$RETENTION_DAYS -delete

echo "Backup completed: $DATE"
```

Make executable:

```bash
chmod +x /root/backup-sendly.sh
```

### 9.3 Cron Job for Daily Backups

```bash
crontab -e

# Add this line (runs at 2 AM daily)
0 2 * * * /root/backup-sendly.sh >> /var/log/sendly-backup.log 2>&1
```

---

## Step 10: Verify Setup

Run these checks:

```bash
# Docker
docker --version
docker compose version
docker ps

# Coolify
curl -I http://localhost:8000

# Firewall
ufw status

# Disk space
df -h

# Memory
free -h

# Redis
redis-cli PING

# DNS
dig sendly.yourdomain.com
```

---

## Next Steps

1. ✅ VPS is ready
2. → Continue to `02-supabase-deployment.md` to set up self-hosted Supabase
3. → Then `03-sendly-deployment.md` to deploy the app

---

## Troubleshooting

### Docker Won't Start

```bash
systemctl status docker
journalctl -xe
```

### DNS Not Resolving

- Wait up to 48 hours for full propagation
- Check DNS with `dig` or `nslookup`
- Verify A records point to correct IP

### Out of Disk Space

```bash
# Check usage
df -h
ncdu /

# Clean Docker
docker system prune -a

# Check logs
du -sh /var/log/*
```

### High Memory Usage

```bash
# Check processes
htop

# Restart services
systemctl restart docker
docker restart $(docker ps -aq)
```

---

## Security Checklist

- [ ] Firewall configured (UFW)
- [ ] SSH hardened (no root, key-only)
- [ ] Fail2Ban installed
- [ ] Automatic updates enabled
- [ ] Strong passwords for all services
- [ ] Regular backups scheduled
- [ ] Monitoring set up
- [ ] SSL certificates configured
- [ ] Non-root user created

---

**Status:** VPS is production-ready ✅

**Next:** Set up self-hosted Supabase → `02-supabase-deployment.md`
