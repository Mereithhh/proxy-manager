import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { execFile } from 'child_process';
import { randomBytes, randomUUID } from 'crypto';
import * as yaml from 'js-yaml';
import { Host, type HostDocument, type HostSetupConfig } from './host.schema';
import { Node, type NodeDocument } from 'src/schema/node.schema';
import { Sub, type SubDocument } from 'src/schema/sub.schema';
import { getAppConfig } from 'src/common/config.util';
import { buildSingboxServerConfig } from 'src/common/host-config.util';
import {
  encryptSecret,
  makeRandomString,
  sha256Hex,
  signToken,
  verifyToken,
} from 'src/common/crypto.util';

const SETUP_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const PINNED_SINGBOX_VERSION = '1.14.9';
export const PINNED_REALM_VERSION = '2.7.0';

export interface SetupCommandResult {
  token: string;
  expiresAt: string;
  scriptUrl: string;
  oneLiner: string;
  scriptPreview: string;
}

@Injectable()
export class HostSetupService {
  constructor(
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
    @InjectModel(Node.name) private readonly nodeModel: Model<NodeDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
  ) {}

  defaultSetupConfig(host: Host): HostSetupConfig {
    const proto = host.setupConfig?.protocol || 'vless-reality';
    return {
      setupMode: host.setupConfig?.setupMode || 'full',
      protocol: proto,
      listenAddress: host.setupConfig?.listenAddress || '::',
      listenPort: host.setupConfig?.listenPort || 23973,
      inboundTag:
        host.setupConfig?.inboundTag ||
        (proto === 'hysteria2'
          ? 'hy2-in'
          : proto === 'shadowsocks-2022' || proto === 'shadowsocks'
            ? 'ss2022-in'
            : 'vless-reality-in'),
      decoyDomain: host.setupConfig?.decoyDomain || 'www.microsoft.com',
      sni: host.setupConfig?.sni || host.setupConfig?.decoyDomain || 'www.microsoft.com',
      publicKey: host.setupConfig?.publicKey || '',
      shortId: host.setupConfig?.shortId || '',
      clashApiPort: host.setupConfig?.clashApiPort || 9090,
      clashApiBind: host.setupConfig?.clashApiBind || '127.0.0.1',
      v2rayApiPort: host.setupConfig?.v2rayApiPort || 10085,
      blockPrivateIp: host.setupConfig?.blockPrivateIp ?? true,
      allowTailnet: host.setupConfig?.allowTailnet ?? false,
      enableBbr: host.setupConfig?.enableBbr ?? true,
      realmConfigPath: host.setupConfig?.realmConfigPath || '/usr/local/etc/realm/config.toml',
    };
  }

  /**
   * Collects active per-user UUIDs from subscriptions that are enabled, non-expired,
   * and within traffic quota.
   */
  async collectActiveUsers(): Promise<Array<{ name: string; uuid: string; flow: string }>> {
    const now = Date.now();
    const subs = await this.subModel.find({ hide: { $ne: true }, enabled: { $ne: false } }).exec();
    const users: Array<{ name: string; uuid: string; flow: string }> = [];
    for (const s of subs) {
      if (!s.userUuid) continue;
      if (s.expireAt && new Date(s.expireAt).getTime() < now) continue;
      const used = (s.trafficUsedUpload || 0) + (s.trafficUsedDownload || 0);
      if (s.trafficLimitBytes && s.trafficLimitBytes > 0 && used >= s.trafficLimitBytes) {
        continue;
      }
      users.push({ name: String(s._id), uuid: s.userUuid, flow: 'xtls-rprx-vision' });
    }
    return users;
  }

  async generateSetupPackage(
    hostId: string,
    panelBaseUrl?: string,
    modeOverride?: 'full' | 'agent-only',
  ): Promise<SetupCommandResult> {
    const host = await this.hostModel.findById(hostId).exec();
    if (!host) throw new Error('Host not found');

    const cfg = getAppConfig();
    const base = (panelBaseUrl || cfg.publicUrl || 'http://127.0.0.1:3020').replace(/\/+$/, '');
    const agentToken = makeRandomString(40);
    const agentTokenHash = sha256Hex(agentToken);
    await this.hostModel.updateOne({ _id: host._id }, { $set: { agentTokenHash } }).exec();

    const mode = modeOverride || host.setupConfig?.setupMode || 'full';
    const exp = Date.now() + SETUP_TOKEN_TTL_MS;
    const token = signToken(
      {
        sub: String(host._id),
        purpose: 'setup',
        exp,
        meta: { agentToken, base, mode },
      },
      cfg.jwtSecret,
    );

    const scriptUrl = `${base}/api/hosts/setup-script/${token}`;
    const scriptPreview = await this.renderSetupScript(host, base, token, agentToken, mode);

    return {
      token,
      expiresAt: new Date(exp).toISOString(),
      scriptUrl,
      oneLiner: `curl -fsSL "${scriptUrl}" | sudo bash`,
      scriptPreview,
    };
  }

  async getScriptByToken(token: string): Promise<string | null> {
    const payload = verifyToken(token, getAppConfig().jwtSecret, 'setup');
    if (!payload) return null;
    const host = await this.hostModel.findById(payload.sub).exec();
    if (!host) return null;
    const base = payload.meta?.base || getAppConfig().publicUrl || 'http://127.0.0.1:3020';
    const agentToken = payload.meta?.agentToken || '';
    const mode =
      (payload.meta?.mode as 'full' | 'agent-only') || host.setupConfig?.setupMode || 'full';
    return this.renderSetupScript(host, base, token, agentToken, mode);
  }

  private renderHeartbeatScript(
    sc: HostSetupConfig,
    panelBaseUrl: string,
    agentToken: string,
    agentOnly: boolean,
  ): string {
    const inboundTag = sc.inboundTag || 'vless-reality-in';
    const realmCfg = sc.realmConfigPath || '/usr/local/etc/realm/config.toml';
    const decoyHost = sc.decoyDomain || sc.sni || '';
    return `#!/usr/bin/env bash
set -euo pipefail
PANEL_URL="${panelBaseUrl}"
AGENT_TOKEN="${agentToken}"
CLASH_API="http://${sc.clashApiBind}:${sc.clashApiPort}"
CLASH_SECRET="$(cat /etc/sing-box/controller.secret 2>/dev/null || true)"
INBOUND_TAG="${inboundTag}"
REALM_CFG="${realmCfg}"
DECOY_HOST="${decoyHost}"
AGENT_ONLY="${agentOnly ? '1' : '0'}"

UPTIME_SEC="$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0)"
LOAD1="$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo 0)"
MEM_TOTAL="$(awk '/MemTotal:/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
MEM_AVAIL="$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
MEM_USED="$((MEM_TOTAL - MEM_AVAIL))"
DISK_PCT="$(df -P / | awk 'NR==2 {gsub("%",""); print $5}' 2>/dev/null || echo 0)"
CPU_PCT="$(awk -v l="$LOAD1" -v c="$(nproc 2>/dev/null || echo 1)" 'BEGIN{v=(l/c)*100; if(v>100)v=100; printf "%.1f", v}')"

if command -v sing-box >/dev/null 2>&1; then
  ENG_VER="sing-box $(sing-box version 2>/dev/null | head -n1 | awk '{print $3}')"
elif command -v mihomo >/dev/null 2>&1; then
  ENG_VER="mihomo $(mihomo -v 2>/dev/null | head -n1 | awk '{print $2}')"
else
  ENG_VER="unknown"
fi

REALM_ACTIVE="false"
if systemctl is-active --quiet realm 2>/dev/null || pgrep -x realm >/dev/null 2>&1; then
  REALM_ACTIVE="true"
fi

# Check local/remote Reality decoy TLS cert days remaining (catches Caddy LE cert expiry early!)
DECOY_DAYS="-1"
if [[ -n "$DECOY_HOST" ]] && command -v openssl >/dev/null 2>&1; then
  END_STR="$(echo | timeout 4 openssl s_client -servername "$DECOY_HOST" -connect "\${DECOY_HOST}:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
  if [[ -n "$END_STR" ]]; then
    END_EPOCH="$(date -d "$END_STR" +%s 2>/dev/null || echo 0)"
    NOW_EPOCH="$(date +%s)"
    if [[ "$END_EPOCH" -gt 0 ]]; then
      DECOY_DAYS="$(( (END_EPOCH - NOW_EPOCH) / 86400 ))"
    fi
  fi
fi

CONNS_JSON="$(curl -fsS --max-time 3 -H "Authorization: Bearer \${CLASH_SECRET}" "\${CLASH_API}/connections" 2>/dev/null || echo '{}')"
UP_BYTES="$(echo "$CONNS_JSON" | sed -n 's/.*"uploadTotal":\\([0-9]*\\).*/\\1/p' | head -n1)"
DOWN_BYTES="$(echo "$CONNS_JSON" | sed -n 's/.*"downloadTotal":\\([0-9]*\\).*/\\1/p' | head -n1)"
UP_BYTES="\${UP_BYTES:-0}"
DOWN_BYTES="\${DOWN_BYTES:-0}"

# Auto-detect live VLESS inbound tag so multi-inbound hosts with custom tags (e.g. vless-in / VLESSReality) work seamlessly
DETECTED_TAG=""
if command -v jq >/dev/null 2>&1 && [[ -f /etc/sing-box/config.json ]]; then
  HAS_CFG_TAG="$(jq --arg t "$INBOUND_TAG" '[.inbounds[]? | select(.tag == $t)] | length' /etc/sing-box/config.json 2>/dev/null || echo 0)"
  if [[ "$HAS_CFG_TAG" -gt 0 ]]; then
    DETECTED_TAG="$INBOUND_TAG"
  else
    DETECTED_TAG="$(jq -r '[.inbounds[]? | select(.type == "vless") | .tag // empty][0] // empty' /etc/sing-box/config.json 2>/dev/null || true)"
    [[ -n "$DETECTED_TAG" ]] && INBOUND_TAG="$DETECTED_TAG"
  fi
fi

# Query byte-exact per-user traffic deltas from sing-box v2ray_api StatsService (if enabled)
USER_DELTAS="[]"
if [[ -x /usr/local/bin/pm-v2ray-stats ]]; then
  RAW_DELTAS="$(/usr/local/bin/pm-v2ray-stats -addr 127.0.0.1:10085 -reset 2>/dev/null || echo '[]')"
  if [[ "$RAW_DELTAS" == "["*"]" ]]; then
    USER_DELTAS="$RAW_DELTAS"
  fi
fi

PAYLOAD="{\\"engineVersion\\":\\"\${ENG_VER}\\",\\"uptimeSec\\":\${UPTIME_SEC},\\"cpuPercent\\":\${CPU_PCT},\\"load1\\":\${LOAD1},\\"memUsedMb\\":\${MEM_USED},\\"memTotalMb\\":\${MEM_TOTAL},\\"diskPercent\\":\${DISK_PCT},\\"totalUploadBytes\\":\${UP_BYTES},\\"totalDownloadBytes\\":\${DOWN_BYTES},\\"realmActive\\":\${REALM_ACTIVE},\\"userTrafficDeltas\\":\${USER_DELTAS}"
if [[ "$DECOY_DAYS" -ge 0 ]]; then
  PAYLOAD="\${PAYLOAD},\\"decoyCertDaysLeft\\":\${DECOY_DAYS}"
fi
if [[ -n "$DETECTED_TAG" ]]; then
  PAYLOAD="\${PAYLOAD},\\"detectedInboundTag\\":\\"\${DETECTED_TAG}\\""
fi
PAYLOAD="\${PAYLOAD}}"

UA_STR="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36"
curl -fsS --max-time 5 -A "$UA_STR" -X POST "\${PANEL_URL}/api/telemetry/report" \\
  -H "Authorization: Bearer \${AGENT_TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d "$PAYLOAD" >/dev/null || true

# Tag-safe, legacy-preserving per-user UUID + v2ray_api stats sync (preserves existing non-ObjectId shared users!)
if [[ "$AGENT_ONLY" != "1" || "\${SYNC_USERS:-0}" == "1" ]] && command -v jq >/dev/null 2>&1 && [[ -f /etc/sing-box/config.json ]]; then
  mkdir -p /var/lib/sing-box
  SYNC_JSON="$(curl -fsS --max-time 5 -A "$UA_STR" -H "Authorization: Bearer \${AGENT_TOKEN}" "\${PANEL_URL}/api/hosts/agent/users" 2>/dev/null || true)"
  NEW_HASH="$(echo "$SYNC_JSON" | jq -r '.data.hash // empty' 2>/dev/null || true)"
  USER_CNT="$(echo "$SYNC_JSON" | jq -r '.data.users | length // 0' 2>/dev/null || echo 0)"
  OLD_HASH="$(cat /var/lib/sing-box/users.hash 2>/dev/null || true)"
  HAS_TAG="$(jq --arg t "$INBOUND_TAG" '[.inbounds[]? | select(.tag == $t)] | length' /etc/sing-box/config.json 2>/dev/null || echo 0)"
  if [[ -n "$NEW_HASH" && "$NEW_HASH" != "$OLD_HASH" && "$USER_CNT" -gt 0 && "$HAS_TAG" -gt 0 ]]; then
    echo "$SYNC_JSON" | jq '.data.users' >/tmp/pm-users.json
    jq --arg t "$INBOUND_TAG" --slurpfile u /tmp/pm-users.json '
      ($u[0] | map(.uuid)) as $panel_uuids |
      (.inbounds[] | select(.tag == $t)).users |= (
        ([.[]? | select(((.name // "") | test("^[0-9a-fA-F]{24}$") | not) and ((.uuid // "") as $id | ($panel_uuids | index($id)) == null))] + $u[0])
      ) |
      if .experimental.v2ray_api.stats.enabled == true then
        .experimental.v2ray_api.stats.users = ([.inbounds[]? | select(.tag == $t) | .users[]?.name // empty] | unique)
      else . end
    ' /etc/sing-box/config.json >/tmp/pm-config.json
    if sing-box check -c /tmp/pm-config.json >/dev/null 2>&1; then
      cp -a /etc/sing-box/config.json /etc/sing-box/config.json.last-good
      mv /tmp/pm-config.json /etc/sing-box/config.json
      chmod 600 /etc/sing-box/config.json
      printf '%s' "$NEW_HASH" >/var/lib/sing-box/users.hash
      systemctl reload-or-restart sing-box.service || true
    fi
    rm -f /tmp/pm-users.json /tmp/pm-config.json
  fi
fi

# Managed realm port-forwarding sync (disabled in agent-only mode so existing realm configs are never overwritten)
if [[ "$AGENT_ONLY" != "1" ]] && command -v jq >/dev/null 2>&1; then
  FWD_JSON="$(curl -fsS --max-time 5 -H "Authorization: Bearer \${AGENT_TOKEN}" "\${PANEL_URL}/api/hosts/agent/forwards" 2>/dev/null || true)"
  FWD_CNT="$(echo "$FWD_JSON" | jq -r '.data.count // 0' 2>/dev/null || echo 0)"
  FWD_HASH="$(echo "$FWD_JSON" | jq -r '.data.hash // empty' 2>/dev/null || true)"
  OLD_FWD_HASH="$(cat /var/lib/proxy-manager/forwards.hash 2>/dev/null || true)"
  if [[ "$FWD_CNT" -gt 0 && -n "$FWD_HASH" && "$FWD_HASH" != "$OLD_FWD_HASH" ]]; then
    mkdir -p "$(dirname "$REALM_CFG")" /var/lib/proxy-manager
    [[ -f "$REALM_CFG" ]] && cp -a "$REALM_CFG" "\${REALM_CFG}.bak-$(date +%Y%m%d%H%M%S)"
    echo "$FWD_JSON" | jq -r '.data.toml' >"$REALM_CFG"
    printf '%s' "$FWD_HASH" >/var/lib/proxy-manager/forwards.hash
    systemctl restart realm 2>/dev/null || true
  fi
fi`;
  }

  private async renderSetupScript(
    host: Host,
    panelBaseUrl: string,
    setupToken: string,
    agentToken: string,
    mode: 'full' | 'agent-only',
  ): Promise<string> {
    const sc = this.defaultSetupConfig(host);
    const heartbeatBody = this.renderHeartbeatScript(
      sc,
      panelBaseUrl,
      agentToken,
      mode === 'agent-only',
    );

    // Non-destructive Adopt Existing Host mode: preserves existing sing-box / mihomo / realm configs!
    if (mode === 'agent-only') {
      return `#!/usr/bin/env bash
# Proxy Manager v2 — Non-Destructive Adopt Existing Host Script
# Host: ${host.name} (${host.address}) | Mode: agent-only (preserves existing configs)
# Generated at: ${new Date().toISOString()}
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERR: Please run as root (sudo bash)" >&2
  exit 1
fi

echo "[1/3] Installing lightweight telemetry & auto-ops agent (zero config overwrite)..."
mkdir -p /var/lib/proxy-manager /var/lib/sing-box
cat >/usr/local/bin/proxy-manager-heartbeat.sh <<'HB'
${heartbeatBody}
HB
chmod 700 /usr/local/bin/proxy-manager-heartbeat.sh

echo "[2/3] Enabling 60s systemd timer..."
cat >/etc/systemd/system/proxy-manager-heartbeat.service <<'HBSVC'
[Unit]
Description=Proxy Manager Host Telemetry & Auto-Ops Agent
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/proxy-manager-heartbeat.sh
HBSVC

cat >/etc/systemd/system/proxy-manager-heartbeat.timer <<'HBTMR'
[Unit]
Description=Run Proxy Manager Heartbeat every 60s

[Timer]
OnBootSec=10s
OnUnitActiveSec=60s

[Install]
WantedBy=timers.target
HBTMR

systemctl daemon-reload
systemctl enable --now proxy-manager-heartbeat.timer

echo "[3/3] Sending initial heartbeat..."
/usr/local/bin/proxy-manager-heartbeat.sh
echo "DONE: Host ${host.name} adopted cleanly (existing sing-box/realm configs untouched)."
`;
    }

    const activeUsers = await this.collectActiveUsers();
    const defaultUuid = randomUUID();
    const clashSecret = makeRandomString(24);
    const ss2022Key = randomBytes(16).toString('base64');
    const hy2Obfs = makeRandomString(20);
    const effectiveUsers =
      activeUsers.length > 0 ? activeUsers : [{ name: 'default', uuid: defaultUuid }];

    const configObj = buildSingboxServerConfig(sc, effectiveUsers, {
      privateKey: '${PRIVATE_KEY}',
      shortId: '${SHORT_ID}',
      clashSecret: '${CLASH_SECRET}',
      ss2022ServerKey: ss2022Key,
      hy2ObfsPassword: hy2Obfs,
    });
    const configJson = JSON.stringify(configObj, null, 2);

    const hy2CertStep =
      sc.protocol === 'hysteria2'
        ? `if [[ ! -f /etc/sing-box/hy2.crt ]]; then
  openssl req -x509 -nodes -newkey ec:<(openssl ecparam -name prime256v1) \\
    -keyout /etc/sing-box/hy2.key -out /etc/sing-box/hy2.crt -days 3650 -subj "/CN=${sc.sni}" >/dev/null 2>&1
  chmod 600 /etc/sing-box/hy2.key
fi`
        : '';

    return `#!/usr/bin/env bash
# Proxy Manager v2 — Idempotent Host Setup Script (sing-box 1.14 best practices)
# Host: ${host.name} (${host.address}) | Protocol: ${sc.protocol} | Engine: sing-box ${PINNED_SINGBOX_VERSION}
# Generated at: ${new Date().toISOString()}
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "ERR: Please run as root (sudo bash)" >&2
  exit 1
fi

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "ERR: Unsupported arch: $ARCH_RAW" >&2; exit 1 ;;
esac

echo "[1/6] Configuring kernel BBR & network sysctl..."
${
  sc.enableBbr
    ? `cat >/etc/sysctl.d/99-proxy-manager-bbr.conf <<'SYSCTL'
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.ipv4.ip_forward = 1
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
SYSCTL
sysctl --system >/dev/null 2>&1 || true`
    : 'echo "BBR tuning skipped by host config"'
}

echo "[2/6] Installing pinned sing-box v${PINNED_SINGBOX_VERSION} ($ARCH)..."
SB_VER="${PINNED_SINGBOX_VERSION}"
if ! command -v sing-box >/dev/null 2>&1 || ! sing-box version 2>/dev/null | grep -q "$SB_VER"; then
  TMPD="$(mktemp -d)"
  trap 'rm -rf "$TMPD"' EXIT
  TARBALL="sing-box-\${SB_VER}-linux-\${ARCH}.tar.gz"
  curl -fsSL -o "\${TMPD}/\${TARBALL}" \\
    "https://github.com/SagerNet/sing-box/releases/download/v\${SB_VER}/\${TARBALL}"
  tar -xzf "\${TMPD}/\${TARBALL}" -C "$TMPD"
  install -m 0755 "\${TMPD}/sing-box-\${SB_VER}-linux-\${ARCH}/sing-box" /usr/local/bin/sing-box
fi
sing-box version | head -n 1

echo "[3/6] Generating credentials & Reality X25519 keypair..."
mkdir -p /etc/sing-box /var/lib/sing-box /var/lib/proxy-manager
if [[ -f /etc/sing-box/reality.env ]]; then
  source /etc/sing-box/reality.env
else
  KP="$(sing-box generate reality-keypair)"
  PRIVATE_KEY="$(echo "$KP" | awk '/PrivateKey:/ {print $2}')"
  PUBLIC_KEY="$(echo "$KP" | awk '/PublicKey:/ {print $2}')"
  SHORT_ID="$(sing-box generate rand --hex 4)"
  cat >/etc/sing-box/reality.env <<RENV
PRIVATE_KEY=\${PRIVATE_KEY}
PUBLIC_KEY=\${PUBLIC_KEY}
SHORT_ID=\${SHORT_ID}
RENV
  chmod 600 /etc/sing-box/reality.env
fi
${hy2CertStep}

CLASH_SECRET="${clashSecret}"
if [[ -f /etc/sing-box/controller.secret ]]; then
  CLASH_SECRET="$(cat /etc/sing-box/controller.secret)"
else
  printf '%s' "$CLASH_SECRET" >/etc/sing-box/controller.secret
  chmod 600 /etc/sing-box/controller.secret
fi

echo "[4/6] Rendering /etc/sing-box/config.json (sing-box 1.14 schema + sniff action)..."
if [[ -f /etc/sing-box/config.json ]]; then
  cp -a /etc/sing-box/config.json "/etc/sing-box/config.json.bak-$(date +%Y%m%d%H%M%S)"
fi

cat >/etc/sing-box/config.json <<JSON
${configJson}
JSON
chmod 600 /etc/sing-box/config.json
sing-box check -c /etc/sing-box/config.json

echo "[5/6] Installing systemd service & telemetry/auto-ops heartbeat..."
cat >/etc/systemd/system/sing-box.service <<'UNIT'
[Unit]
Description=sing-box proxy service (managed by Proxy Manager)
After=network-online.target nss-lookup.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/sing-box run -c /etc/sing-box/config.json
Restart=on-failure
RestartSec=3s
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
UNIT

cat >/usr/local/bin/proxy-manager-heartbeat.sh <<'HB'
${heartbeatBody}
HB
chmod 700 /usr/local/bin/proxy-manager-heartbeat.sh

cat >/etc/systemd/system/proxy-manager-heartbeat.service <<'HBSVC'
[Unit]
Description=Proxy Manager Host Telemetry & Auto-Ops Agent
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/proxy-manager-heartbeat.sh
HBSVC

cat >/etc/systemd/system/proxy-manager-heartbeat.timer <<'HBTMR'
[Unit]
Description=Run Proxy Manager Heartbeat every 60s

[Timer]
OnBootSec=15s
OnUnitActiveSec=60s

[Install]
WantedBy=timers.target
HBTMR

systemctl daemon-reload
systemctl enable --now sing-box.service proxy-manager-heartbeat.timer
systemctl restart sing-box.service

echo "[6/6] Registering node credentials back to Proxy Manager..."
CB_BODY="{\\"publicKey\\":\\"\${PUBLIC_KEY}\\",\\"shortId\\":\\"\${SHORT_ID}\\",\\"uuid\\":\\"${effectiveUsers[0]?.uuid || defaultUuid}\\",\\"controllerSecret\\":\\"\${CLASH_SECRET}\\",\\"controllerUrl\\":\\"http://${sc.clashApiBind === '127.0.0.1' ? host.address : sc.clashApiBind}:${sc.clashApiPort}\\"}"
curl -fsS --max-time 10 -X POST "${panelBaseUrl}/api/hosts/setup-callback/${setupToken}" \\
  -H "Content-Type: application/json" \\
  -d "$CB_BODY" && echo "" || echo "WARN: Callback failed (check panel reachability)"

echo "DONE: sing-box (${sc.protocol}) is live on ${sc.listenAddress}:${sc.listenPort}"
`;
  }

  /**
   * Build safe atomic binary upgrade script (validates existing config with the NEW binary
   * BEFORE replacing the live binary, and automatically rolls back if systemd fails to start).
   */
  buildUpgradeScript(
    engine: 'sing-box' | 'mihomo',
    targetVersion: string,
    downloadMirror?: string,
  ): string {
    const cleanVer = targetVersion.replace(/^v/, '');
    const mirrorPrefix = downloadMirror ? `${downloadMirror.replace(/\/+$/, '')}/` : '';
    if (engine === 'mihomo') {
      return `#!/usr/bin/env bash
set -euo pipefail
VER="v${cleanVer}"
ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "Unsupported arch: $ARCH_RAW" >&2; exit 1 ;;
esac
TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT
curl -fsSL -o "\${TMPD}/mihomo.gz" "${mirrorPrefix}https://github.com/MetaCubeX/mihomo/releases/download/\${VER}/mihomo-linux-\${ARCH}-\${VER}.gz"
gunzip "\${TMPD}/mihomo.gz"
chmod 0755 "\${TMPD}/mihomo"
BIN_PATH="$(command -v mihomo || echo /usr/local/bin/mihomo)"
[[ -f "$BIN_PATH" ]] && cp -a "$BIN_PATH" "\${BIN_PATH}.bak"
install -m 0755 "\${TMPD}/mihomo" "$BIN_PATH"
systemctl restart mihomo 2>/dev/null || true
"$BIN_PATH" -v | head -n1
`;
    }

    return `#!/usr/bin/env bash
set -euo pipefail
VER="${cleanVer}"
ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "Unsupported arch: $ARCH_RAW" >&2; exit 1 ;;
esac
TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT
TARBALL="sing-box-\${VER}-linux-\${ARCH}.tar.gz"
curl -fsSL -o "\${TMPD}/\${TARBALL}" "${mirrorPrefix}https://github.com/SagerNet/sing-box/releases/download/v\${VER}/\${TARBALL}"
tar -xzf "\${TMPD}/\${TARBALL}" -C "$TMPD"
NEW_BIN="\${TMPD}/sing-box-\${VER}-linux-\${ARCH}/sing-box"
chmod 0755 "$NEW_BIN"

# Pre-flight validation matching live systemd ExecStart mode (-C directory vs -c config.json)
EXEC_LINE="$(systemctl show -p ExecStart --value sing-box 2>/dev/null || true)"
if echo "$EXEC_LINE" | grep -q ' -C /etc/sing-box'; then
  "$NEW_BIN" check -C /etc/sing-box
elif [[ -f /etc/sing-box/config.json ]]; then
  "$NEW_BIN" check -c /etc/sing-box/config.json
fi

BIN_PATH="$(command -v sing-box || echo /usr/local/bin/sing-box)"
[[ -f "$BIN_PATH" ]] && cp -a "$BIN_PATH" "\${BIN_PATH}.bak"
install -m 0755 "$NEW_BIN" "$BIN_PATH"

# Hold dpkg package if installed via apt so unattended-upgrades won't downgrade the binary
if command -v dpkg-query >/dev/null 2>&1 && dpkg-query -W sing-box >/dev/null 2>&1; then
  apt-mark hold sing-box >/dev/null 2>&1 || true
fi

if ! systemctl restart sing-box.service; then
  echo "ERR: sing-box restart failed — rolling back to backup binary!" >&2
  [[ -f "\${BIN_PATH}.bak" ]] && mv "\${BIN_PATH}.bak" "$BIN_PATH"
  systemctl restart sing-box.service || true
  exit 1
fi
sleep 1
if ! systemctl is-active --quiet sing-box.service; then
  echo "ERR: sing-box unhealthy after upgrade — rolling back!" >&2
  [[ -f "\${BIN_PATH}.bak" ]] && mv "\${BIN_PATH}.bak" "$BIN_PATH"
  systemctl restart sing-box.service || true
  exit 1
fi
"$BIN_PATH" version | head -n1
`;
  }

  async runSshScript(
    host: Host,
    script: string,
    timeoutMs = 120_000,
  ): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    const args = [
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=10',
      '-o',
      'StrictHostKeyChecking=accept-new',
    ];
    if (host.proxyJump) {
      args.push('-J', host.proxyJump);
    }
    if (host.sshAlias) {
      args.push(host.sshAlias, 'sudo bash -s');
    } else {
      const target = `${host.sshUser || 'root'}@${host.address}`;
      const port = String(host.sshPort || 22);
      args.push('-p', port, target, 'sudo bash -s');
    }
    return new Promise((resolve) => {
      const child = execFile('ssh', args, { timeout: timeoutMs }, (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: stdout || '',
          stderr: stderr || (error ? error.message : ''),
        });
      });
      child.stdin?.write(script);
      child.stdin?.end();
    });
  }

  async runSshUpgrade(hostId: string, targetVersion?: string) {
    const host = await this.hostModel.findById(hostId).exec();
    if (!host) throw new Error('Host not found');
    const ver = targetVersion || PINNED_SINGBOX_VERSION;
    const script = this.buildUpgradeScript(host.engine || 'sing-box', ver, host.downloadMirror);
    const res = await this.runSshScript(host, script, 150_000);
    if (res.ok) {
      await this.hostModel
        .updateOne({ _id: host._id }, { $set: { lastUpgradedAt: new Date() } })
        .exec();
    }
    return { host: host.name, engine: host.engine, targetVersion: ver, ...res };
  }

  async handleSetupCallback(
    token: string,
    body: {
      publicKey?: string;
      shortId?: string;
      uuid?: string;
      controllerSecret?: string;
      controllerUrl?: string;
    },
  ) {
    const payload = verifyToken(token, getAppConfig().jwtSecret, 'setup');
    if (!payload) {
      throw new Error('Invalid or expired setup token');
    }
    const host = await this.hostModel.findById(payload.sub).exec();
    if (!host) throw new Error('Host not found');

    const sc = this.defaultSetupConfig(host);
    const updatedSetup: HostSetupConfig = {
      ...sc,
      publicKey: body.publicKey || sc.publicKey,
      shortId: body.shortId || sc.shortId,
    };

    const updateFields: Record<string, unknown> = {
      setupConfig: updatedSetup,
    };
    if (body.controllerSecret) {
      updateFields.controllerSecretEnc = encryptSecret(
        body.controllerSecret,
        getAppConfig().encryptionKey,
      );
    }
    if (body.controllerUrl && !host.controllerUrl) {
      updateFields.controllerUrl = body.controllerUrl;
    }

    await this.hostModel.updateOne({ _id: host._id }, { $set: updateFields }).exec();

    const nodeName = `${host.name}-vless-reality`;
    if (body.publicKey && body.uuid && sc.protocol === 'vless-reality') {
      const clashObj = {
        name: nodeName,
        type: 'vless',
        server: host.address,
        port: sc.listenPort,
        uuid: body.uuid,
        network: 'tcp',
        tls: true,
        udp: true,
        flow: 'xtls-rprx-vision',
        'packet-encoding': 'xudp',
        servername: sc.sni,
        'reality-opts': {
          'public-key': body.publicKey,
          'short-id': body.shortId || '',
        },
        'client-fingerprint': 'chrome',
      };
      const clashRule = yaml.dump(clashObj);
      const existing = await this.nodeModel
        .findOne({ name: nodeName, deleted: { $ne: true } })
        .exec();
      if (existing) {
        await this.nodeModel
          .updateOne({ _id: existing._id }, { $set: { clashRule, enabled: true } })
          .exec();
      } else {
        await this.nodeModel.create({
          name: nodeName,
          type: 'vless',
          clashRule,
          tags: host.tags?.length ? host.tags : [host.region || 'auto-setup'],
          enabled: true,
          deleted: false,
          note: `Auto-provisioned from host ${host.name}`,
        });
      }
    }

    return { host: host.name, nodeName, registered: true };
  }

  async runSshSetup(
    hostId: string,
    panelBaseUrl?: string,
    modeOverride?: 'full' | 'agent-only',
  ): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    const host = await this.hostModel.findById(hostId).exec();
    if (!host) throw new Error('Host not found');
    const pkg = await this.generateSetupPackage(hostId, panelBaseUrl, modeOverride);
    return this.runSshScript(host, pkg.scriptPreview, 120_000);
  }
}
