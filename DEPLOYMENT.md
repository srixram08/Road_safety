# RapidResQ X — Production Deployment & Operations Guide

## 1. Environments
- **Development**: `npm run dev` (`tsx server.ts` mounting Vite middleware on port 3000).
- **Production**: Build static assets (`npm run build`), then run `docker compose up -d --build` or `npm start` behind a TLS-terminating reverse proxy (Nginx / Caddy / Cloud Run).

## 2. Secrets & Environment Validation
Copy `.env.example` to `.env` (never commit `.env`). Server startup validates configured integrations without logging secret values.
- `MQTT_BROKER_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `DEVICE_INGEST_KEY` — physical ESP32 hardware links.
- `TRAFFIC_PROVIDER_URL`, `TRAFFIC_PROVIDER_KEY` — external live traffic API (URLs are screened against loopback/private/metadata IP ranges).
- `EMAIL_WEBHOOK_URL` / `EMAIL_PROVIDER_KEY`, `SMS_PROVIDER_URL` / `SMS_PROVIDER_KEY`, `PUSH_WEBHOOK_URL` / `PUSH_PROVIDER_KEY` — outbound notification gateways. When unset, channels report `Provider Unavailable`.
- `REDIS_URL`, `OBJECT_STORAGE_URL` — optional hooks for multi-node coordination and offloaded SOS media.

## 3. Monitoring & Health Endpoints
- `GET /api/health` — liveness probe (`ok`, `persistentStore`, `mqtt`, `traffic`).
- `GET /api/ready` — readiness probe (`ready`, `queue`, `mlModelVersion`).
- `GET /api/admin/system-health` — Super Admin operational summary (env status flags, store stats, rate limiter, background job queue, notification providers).

## 4. Backup & Recovery
- **Export**: Super Administrator calls `GET /api/admin/backup` to download a SHA-256 checksummed JSON envelope.
- **Restore**: Super Administrator posts the verified envelope to `POST /api/admin/restore`. The server verifies the SHA-256 checksum and schema collections before replacing data, saving a `.bak` copy beforehand.
- Schedule daily off-host backups of `/app/data` (or periodic `/api/admin/backup` exports) with retention testing.
