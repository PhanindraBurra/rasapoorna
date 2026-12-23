# Staging & Production Deployment Guide (SOW Sections 4 & 5)

## Target Stack (Ubuntu 22.04/24.04 VPS)
- **Node.js 20/22 LTS** running `backend/src/server.js` via **PM2**
- **PostgreSQL 16/17** (local or managed)
- **Nginx** serving `frontend/dist` and reverse-proxying `/api` → `127.0.0.1:5000`
- **Certbot (Let's Encrypt)** for HTTPS

## Quick Deployment Steps
1. **Build frontend:**
   ```bash
   cd frontend && npm ci && npm run build
   ```
2. **Prepare backend:**
   ```bash
   cd backend && npm ci --omit=dev
   cp .env.example .env   # set NODE_ENV=production, strong JWT_SECRET, DB creds, COOKIE_SECURE=true
   npm run migrate
   npm run seed
   npm run bootstrap:admin
   ```
3. **Start API with PM2:**
   ```bash
   pm2 start deploy/ecosystem.config.cjs
   pm2 save && pm2 startup
   ```
4. **Configure Nginx + HTTPS:**
   ```bash
   sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/rasapos
   sudo ln -s /etc/nginx/sites-available/rasapos /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d pos.example.com
   ```
5. **Enable daily automatic database backups (2:00 AM):**
   ```bash
   chmod +x deploy/backup-db.sh
   (crontab -l 2>/dev/null; echo "0 2 * * * /var/www/rasapos/deploy/backup-db.sh >> /var/log/rasapos-backup.log 2>&1") | crontab -
   ```
   On Windows staging/local, run `deploy/backup-db.ps1` (or register it in Task Scheduler).
