# Private Deployment & v1 Upgrade Guide

## 1. Docker Compose (Recommended for Single Server / VPS)

```bash
cp .env.example .env
```

Generate strong cryptographic keys for `.env`:

```bash
openssl rand -hex 32   # paste into JWT_SECRET
openssl rand -hex 32   # paste into ENCRYPTION_KEY
```

Start the stack:

```bash
docker compose up -d --build
docker compose ps
```

### Reverse Proxy (Caddy Example)

> **Important for SSE (`/api/telemetry/stream`)**: disable response buffering on `/api/telemetry/stream` so live telemetry events arrive immediately.

```caddyfile
proxy.example.com {
    reverse_proxy 127.0.0.1:3020 {
        flush_interval -1
    }
}
```

### Reverse Proxy (Nginx Example)

```nginx
server {
    listen 443 ssl http2;
    server_name proxy.example.com;

    location /api/telemetry/stream {
        proxy_pass http://127.0.0.1:3020;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3020;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 2. Kubernetes Deployment

Manifests are provided under `deploy/kubernetes/`:

```bash
cp deploy/kubernetes/secret.example.yaml deploy/kubernetes/secret.yaml
# Edit deploy/kubernetes/secret.yaml with real MongoDB URL & secrets (never commit it!)
kubectl apply -f deploy/kubernetes/secret.yaml
kubectl apply -f deploy/kubernetes/deployment.yaml
kubectl apply -f deploy/kubernetes/service-ingress.yaml
kubectl rollout status deployment/proxy-manager
```

Note that `deploy/kubernetes/service-ingress.yaml` already sets `nginx.ingress.kubernetes.io/proxy-buffering: "off"` and `proxy-read-timeout: "3600"` for SSE live telemetry.

---

## 3. Upgrading from v1.x (Zero-Downtime & 100% Link Compatibility)

Proxy Manager v2 is designed as a drop-in upgrade for v1.x databases:

1. **Back up MongoDB first**:
   ```bash
   mongodump --uri="$MONGO_URL" --out=./backup-pre-v2
   ```
2. **Environment variables**:
   - `PASSWD` is still accepted as a fallback for `ADMIN_PASSWORD`.
   - If your scripts/tools log in with a legacy username (e.g. `legacyadmin`), set `ADMIN_USERNAME=legacyadmin` (or comma-separated `ADMIN_USERNAME=admin,legacyadmin`).
   - Set `JWT_SECRET` and `ENCRYPTION_KEY` so admin sessions persist across container restarts and host controller secrets stay decryptable.
3. **Existing subscriptions & templates**:
   - All existing `templates` default to `mode: "raw"` and render verbatim without modification.
   - All existing `subs` default to `enabled: true`, `trafficLimitBytes: 0` (unlimited), preserving every issued `/api/sub/:pathname` and `?format=singbox` URL.
   - On first boot, v2 seeds starter layers into the new `config_layers` collection without altering any existing v1 collection.

---

## 4. Environment Variables Reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `MONGO_URL` | Yes | `mongodb://127.0.0.1:27017/clash-server` | MongoDB connection URI |
| `ADMIN_USERNAME` | No | `admin` | Admin username(s), comma-separated |
| `ADMIN_PASSWORD` | Yes | `admin` | Admin password (`PASSWD` also supported for v1 compat) |
| `JWT_SECRET` | Recommended | random per boot | HMAC-SHA256 key for auth & setup tokens |
| `ENCRYPTION_KEY` | Recommended | derived from password | AES-256-GCM key for encrypting remote controller secrets |
| `PUBLIC_URL` | Recommended | inferred from request | External URL used in one-click VPS setup scripts |
| `PORT` | No | `3020` | HTTP listen port |
| `TELEMETRY_POLL_INTERVAL_MS` | No | `30000` | Background host polling interval (ms, min `10000`) |
| `CORS_ORIGIN` | No | `*` | Allowed CORS origins |
