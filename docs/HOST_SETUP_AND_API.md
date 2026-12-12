# Host Setup, sing-box / Clash API & User Traffic Control

## 1. Connecting Remote sing-box or Clash (mihomo) APIs

Proxy Manager connects directly to any host exposing a Clash-compatible REST API:
- **mihomo / OpenClash**: configured via `external-controller: 0.0.0.0:9090` and `secret: <token>`.
- **sing-box**: configured via `experimental.clash_api.external_controller` and `experimental.clash_api.secret`.

> **Security recommendation**: Never expose port `9090` on the public internet. Bind it to a private mesh / Tailscale / WireGuard interface (e.g. `100.64.0.1:9090`) and always configure a strong Bearer secret. Proxy Manager encrypts `controllerSecret` at rest using AES-256-GCM (`ENCRYPTION_KEY`).

Once registered under **02 / hosts & api**, Proxy Manager supports:
- Automatic periodic health & throughput polling (`TELEMETRY_POLL_INTERVAL_MS`)
- On-demand **Probe** (`GET /version`, `/configs`, `/proxies`, `/connections`, `/rules`)
- Live **Proxy Group Switching** (`PUT /proxies/:group`) and **Delay Testing** (`GET /proxies/:name/delay`)
- Live **Connections Inspector** with per-connection termination (`DELETE /connections/:id`)
- Remote **Config Reload** (`PUT /configs?force=true`)

---

## 2. Host Provisioning & Non-Destructive Adoption (`sing-box 1.14+` & `realm`)

Proxy Manager supports **two provisioning modes** per host under **Hosts & API → Setup**:

### Mode A: Adopt Existing Host (`agent-only`, Zero Overwrite)
Designed for existing multi-inbound VPSes (e.g. hosts already running Reality + SS2022 + HTTP/SOCKS5 or custom `realm.toml` configs):
- Installs **only** `/usr/local/bin/proxy-manager-heartbeat.sh` + `proxy-manager-heartbeat.timer` (60s telemetry).
- **Never modifies** `/etc/sing-box/config.json`, `sing-box.service`, or existing `realm` config files.
- Reports CPU, memory, disk, `sing-box` & `realm` systemd states, live Reality decoy TLS certificate `daysLeft` (`openssl s_client`), and Clash API stats.
- Optionally syncs active per-user UUIDs strictly into a named `inboundTag` (`jq select(.tag == $t)`), leaving all other inbounds untouched.

### Mode B: Fresh VPS Provision (`full`, `sing-box 1.14` Best Practice)
1. Register a host under **Hosts & API** (address, protocol: `vless-reality` / `hysteria2` / `shadowsocks-2022`, custom `listenAddress` & port, `allowTailnet` toggle, Reality decoy/SNI domain).
2. Click **Setup** to generate a time-limited signed one-liner:
   ```bash
   curl -fsSL "https://proxy.example.com/api/hosts/setup-script/<signed-token>?mode=full" | sudo bash
   ```
   Or click **Run via SSH** if the Proxy Manager host has SSH key/cert access to the target machine.

What the idempotent script configures:
1. Kernel TCP BBR + `fq` qdisc tuning (`/etc/sysctl.d/99-proxy-manager-bbr.conf`).
2. Official `sing-box 1.14.x` binary (`amd64` / `arm64`).
3. Fresh X25519 Reality keypair + shortId persisted in `/etc/sing-box/reality.env` (`chmod 600`) or self-signed cert / SS2022 PSK depending on protocol.
4. `/etc/sing-box/config.json` validated for `sing-box 1.14`:
   - `route.rules` begins with `{ "action": "sniff" }` so protocol rules (`bittorrent` reject) match reliably.
   - Blocks private CIDRs (`ip_is_private`) and Tailscale CGNAT (`100.64.0.0/10`) by default unless `allowTailnet: true` is explicitly enabled.
   - `experimental.clash_api` (random bearer secret) enabled by default; `experimental.v2ray_api` is opt-in only because official `SagerNet/sing-box` release binaries are compiled without `with_v2ray_api`.
5. `sing-box.service` + `proxy-manager-heartbeat.timer` (60s telemetry + decoy TLS expiry check + optional `realm` pull sync).
6. Callback (`POST /api/hosts/setup-callback/:token`) that saves Reality credentials and auto-creates the Clash node in Proxy Manager.

---

## 2.5. Full Automation: Port Forwarding (`realm`), Safe Upgrade, Auto-Heal & Alerting

Managed under **Auto-Ops & Relay**:
- **Zero-Copy Port Forwarding (`realm`)**: Define `(entryHost:listenPort -> targetHost:remotePort)` TCP+UDP relays with custom `realmConfigPath` support (e.g. `/usr/local/etc/realm/realm.toml`). Sync via agent pull (`GET /api/hosts/agent/forwards`) or one-click SSH push (`POST /api/forwards/host/:hostId/sync-ssh`). Active relays automatically wire multi-hop edges into the Live Node Topology Map.
- **Safe Atomic Binary Upgrade (`sing-box` / `mihomo`)**: Polls official GitHub Releases and runs a pre-flight `new-bin check -c /etc/sing-box/config.json` **before** swapping binaries, backing up `.bak` and rolling back automatically if `systemctl restart` fails.
- **Proactive Alerting (`ntfy` / Telegram / Webhook)**: Encrypted credentials (AES-256-GCM) with cooldown protection for host offline, Reality decoy TLS cert expiring soon (`decoyCertDaysLeft`), and high disk usage.
- **Opt-In SSH Auto-Heal**: Automatically restarts unhealthy `sing-box` / `realm` services after consecutive heartbeat failures (with per-host toggle & cooldown).
- **Upstream Subscription Auto-Sync**: Periodic cron poller + manual **Sync Now** for upstream `Plane` subscriptions.

---

## 3. User-Level Traffic Control & Quotas

Every subscription under **03 / subscriptions** supports:

- **Enable / Suspend Toggle**: Instantly returns HTTP `403` on subscription fetch without deleting the user.
- **Monthly Traffic Limit (GB)** + **Reset Day (1–28)**: Automatically resets usage each billing cycle.
- **Expiration Date**: Automatically rejects expired subscriptions.
- **Rate Limit (Mbps)**: Injects rate limits into rate-aware protocols (e.g. Hysteria2).
- **Standard `Subscription-Userinfo` Header**: Every `GET /api/sub/:path` response includes:
  ```text
  Subscription-Userinfo: upload=<bytes>; download=<bytes>; total=<bytes>; expire=<unix_ts>
  ```
  Supported natively by Clash Verge, Mihomo Party, FlClash, Shadowrocket, and sing-box clients.
- **Dedicated Per-User UUID (`userUuid`)**: When set, Proxy Manager injects that user's isolated UUID into their generated VLESS/VMess nodes so hosts can account traffic per user via `POST /api/telemetry/report` (`userTrafficDeltas`) and revoke individual users without rotating shared credentials.
- **Link Rotation (`revoke & rotate link`)**: Generates a fresh 64-char random pathname to invalidate leaked URLs immediately.

---

## 4. Multi-User RBAC, Self-Service Portal & API Tokens

Proxy Manager v2 includes a full database-backed user & RBAC system (`users` + `api_tokens` collections):

| Role | Access Scope |
|---|---|
| **`admin`** | Full access: manage users/roles/bindings, run host one-click/SSH setup, edit hosts, rotate subscription links, manage nodes/templates/quotas, mint `admin`/`operator`/`readonly` API tokens. |
| **`operator`** | Ops & config console: view fleet telemetry, probe hosts & inspect Controller API, manage nodes/groups/layered templates/subscriptions & quotas, mint `operator`/`readonly` API tokens. Denied from user management, host creation/deletion, SSH setup, and link rotation. |
| **`user`** | **Isolated Self-Service Portal**: sees *only* subscriptions bound to their account (Clash/sing-box links, QR codes, traffic waterline, reset day, expiry) and can change their own password. Strictly blocked (HTTP `403`) from all admin/ops/telemetry/node/host APIs. |
| **`readonly` API Token** | Scoped `pm_...` Bearer token restricted strictly to `GET` endpoints — ideal for read-only health checks (`proxy-check.py`) and monitoring scripts without storing admin passwords. |

Security controls built in:
- Passwords hashed with Node.js `scrypt` + per-user random 16-byte salt (`timingSafeEqual`).
- Login brute-force protection: max 10 failed attempts per `(IP, username)` in 15 minutes → HTTP `429`.
- Instant session revocation: disabling a user, changing/resetting password, or clicking **kick** increments `tokenVersion`, immediately invalidating all issued session tokens.
- Last-admin guard: prevents deleting, demoting, or disabling the final active `admin` account.
