<div align="center">

# Proxy Manager v2

**A Warm, Arc-Inspired Full-Stack Control Center for Clash (mihomo) & sing-box**

Live Luminous Node Topology · Auto-Ops Probing · Lines, Notices & Uptime · Plans & Redeem Codes · Dual-Core Verify · Mobile-Ready

[中文](./README.md) · **English**

[![License: MIT](https://img.shields.io/badge/License-MIT-2c6bed.svg?style=flat-square)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22-16864a.svg?style=flat-square)](https://nodejs.org/)
[![NestJS](https://img.shields.io/badge/NestJS-11-e0234e.svg?style=flat-square)](https://nestjs.com/)
[![React](https://img.shields.io/badge/React-19-2c6bed.svg?style=flat-square)](https://react.dev/)
[![Go](https://img.shields.io/badge/Go-1.24-00add8.svg?style=flat-square)](https://go.dev/)
[![Docker](https://img.shields.io/badge/Docker-Multi--Arch-2496ed.svg?style=flat-square)](./Dockerfile)

<br />

<img src="./docs/screenshots/overview.png" alt="Proxy Manager v2 — Arc-Inspired Overview & Live Node Topology" width="100%" />

</div>

---

## Why Proxy Manager v2?

Proxy infrastructure doesn't have to look like a gloomy 3 AM pager dashboard. Crafted with the **Arc Browser design system (`nexu-io/open-design`)**—translucent floating panes over warm user-selectable mood gradients (`Sunset`, `Aurora`, `Twilight`, `Midnight`)—**Proxy Manager v2** unifies personal proxy control with ready-to-scale multi-user quotas:

- **Interactive Luminous Node Topology + Auto-Ops Engine**: Automatically discovers linked VPS hosts & routers into a live `Clients → Proxy Manager → Relays → Egress` smooth Bezier flow map with animated light pulses. Click any node to inspect CPU, memory, latency, and a 30-day Uptime capsule strip.
- **Airport-Style Lines, Notice Board & Rolling Uptime**: Organize lines by region, tier (`IEPL` / `PRO` / `AI` / `HOME`), and traffic multiplier (`0.5x` / `1.0x` / `1.5x`). Automated TCP & controller probes track `24h / 7d / 30d` uptime alongside pinned portal announcements.
- **Personal Quota Management & Commercial Plans + Redeem Codes**: Define tiered plans (`Starter / Pro / VIP`), assign quotas directly, or batch-mint `PM-XXXX-XXXX-XXXX` redeem codes with atomic double-redeem protection.
- **Direct sing-box & Clash API + 1-Click VPS Provisioning**: Bootstrap hosts over SSH or 1-click shell scripts with heartbeat telemetry and VPS-side per-user UUID sync (automatic revocation when over-quota or disabled).
- **Layered Config Engine + Dual-Core Validation + 100% v1 Compatibility**: Reusable `Config Layers`, pre-deploy `Route Simulator`, native Clash YAML + `?format=singbox` (1.14) output, and 1-click fleet-wide `mihomo -t` + Go `clash2singbox` verification.
- **4 User-Selectable Arc Mood Themes + Floating Glass Mobile Dock**: Switch seamlessly between `Sunset`, `Aurora`, `Twilight`, and `Midnight`; mobile viewports feature a floating frosted glass bottom dock and 0px horizontal overflow.

---

## Visual Tour

### 1. Midnight Dark Glass Mode & Live Node Topology
Switch between 4 sidebar mood themes instantaneously—the Canvas 2D topology map adapts dynamically to theme tokens.

<img src="./docs/screenshots/overview-night.png" alt="Midnight Dark Glass Mode & Live Node Topology" width="100%" />

### 2. Notice Board, Airport Lines & 30-Slot Uptime
Monitor every line's RTT latency, traffic multiplier, 24h/7d/30d uptime percentage, and publish pinned portal announcements.

<img src="./docs/screenshots/lines-uptime.png" alt="Notice Board, Lines & 30-Slot Uptime" width="100%" />

### 3. Commercial Plans & Redeem Codes Vault
Create tiered quota plans, assign directly to subscriptions, or batch-mint single/multi-use redeem codes.

<img src="./docs/screenshots/plans-codes.png" alt="Plans & Redeem Codes Vault" width="100%" />

### 4. Isolated User Self-Service Portal (`user` role)
End users land in a calm, friendly personal space with pinned notices, instant Redeem Code top-up, quota bars, 1-click Clash / sing-box links & QR codes, and live line uptime status.

<img src="./docs/screenshots/user-portal.png" alt="User Self-Service Portal" width="100%" />

### 5. Mobile-First Experience (390px iPhone Verified — 0px Overflow)
Floating frosted glass bottom dock for effortless one-hand fleet and portal management on phones.

<p align="center">
  <img src="./docs/screenshots/mobile-admin.png" alt="Mobile Admin HUD & Bottom Dock" width="44%" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="./docs/screenshots/mobile-portal.png" alt="Mobile Player Portal" width="44%" />
</p>

---

## Quick Start (3-Minute Private Deployment)

### Option 1: Docker Compose (Recommended)

```bash
git clone https://github.com/Mereithhh/proxy-manager.git proxy-manager
cd proxy-manager
cp .env.example .env
# Edit .env with ADMIN_PASSWORD, JWT_SECRET, ENCRYPTION_KEY, PUBLIC_URL
docker compose up -d --build
```

Visit `http://<your-host>:3020`. Disable reverse-proxy buffering on `/api/telemetry/stream` for real-time SSE (see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)).

### Option 2: Kubernetes

```bash
cp deploy/kubernetes/secret.example.yaml deploy/kubernetes/secret.yaml
kubectl apply -f deploy/kubernetes/secret.yaml
kubectl apply -f deploy/kubernetes/deployment.yaml
kubectl apply -f deploy/kubernetes/service-ingress.yaml
```

---

## Local Development (`Node 22` + `pnpm 10` + `Go 1.24`)

```bash
pnpm install
pnpm build:converter
pnpm dev:server   # NestJS 11 (:3020)
pnpm dev:admin    # React 19 + Vite 6 (:5544)

pnpm lint && pnpm build && pnpm test
```

---

## Documentation

| Document | Scope |
| --- | --- |
| [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) | Docker Compose, Kubernetes, Caddy/Nginx SSE proxy & v1 zero-downtime upgrade |
| [docs/HOST_SETUP.md](./docs/HOST_SETUP.md) | 1-click VPS provisioning (VLESS-Reality / Hysteria2 / SS) & UUID sync |
| [docs/LAYERED_CONFIG.md](./docs/LAYERED_CONFIG.md) | Layered config engine, inheritance & Route Simulator |
| [docs/API.md](./docs/API.md) | REST API, RBAC, Plans/Redeem, Topology & SSE reference |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Contribution guidelines & workflow |

---

## License

Released under the [MIT License](./LICENSE).
