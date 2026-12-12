import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as yaml from 'js-yaml';
import { PortForward, PortForwardDocument } from './port-forward.schema';
import {
  AlertChannelConfig,
  AutomationConfig,
  AutomationConfigDocument,
} from './automation-config.schema';
import { Host, HostDocument } from 'src/modules/hosts/host.schema';
import { Plane, PlaneDocument } from 'src/schema/plane.schema';
import { Node, NodeDocument } from 'src/schema/node.schema';
import {
  HostSetupService,
  PINNED_REALM_VERSION,
  PINNED_SINGBOX_VERSION,
} from 'src/modules/hosts/host-setup.service';
import { getAppConfig } from 'src/common/config.util';
import { decryptSecret, encryptSecret, sha256Hex } from 'src/common/crypto.util';
import { renderRealmToml } from 'src/common/host-config.util';

export interface ReleaseInfo {
  checkedAt: string;
  singbox: { latest: string; pinned: string; url: string };
  mihomo: { latest: string; pinned: string; url: string };
}

@Injectable()
export class AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationService.name);
  private alertCooldowns = new Map<string, number>();
  private releaseCache: { ts: number; data: ReleaseInfo } | null = null;
  private cronTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectModel(PortForward.name) private readonly forwardModel: Model<PortForwardDocument>,
    @InjectModel(AutomationConfig.name)
    private readonly configModel: Model<AutomationConfigDocument>,
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
    @InjectModel(Plane.name) private readonly planeModel: Model<PlaneDocument>,
    @InjectModel(Node.name) private readonly nodeModel: Model<NodeDocument>,
    private readonly hostSetup: HostSetupService,
  ) {}

  async onModuleInit() {
    await this.getOrCreateConfig();
    const cfg = getAppConfig();
    if (cfg.disablePoller) return;
    // Check upstream plane auto-sync every 5 minutes
    this.cronTimer = setInterval(
      () => {
        void this.syncDuePlanes();
      },
      5 * 60 * 1000,
    );
    this.cronTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.cronTimer) {
      clearInterval(this.cronTimer);
      this.cronTimer = null;
    }
  }

  // ── Automation Settings & Alert Channels ──

  async getOrCreateConfig(): Promise<AutomationConfigDocument> {
    let doc = await this.configModel.findOne({ key: 'global' }).exec();
    if (!doc) {
      doc = await this.configModel.create({ key: 'global' });
    }
    return doc;
  }

  async getSanitizedConfig() {
    const doc = (await this.getOrCreateConfig()).toObject();
    return {
      ...doc,
      alertChannels: (doc.alertChannels || []).map((ch) => ({
        id: ch.id,
        name: ch.name,
        kind: ch.kind,
        url: ch.url,
        topic: ch.topic || '',
        chatId: ch.chatId || '',
        hasToken: Boolean(ch.tokenEnc),
        enabled: ch.enabled !== false,
      })),
    };
  }

  async updateConfig(body: {
    alertsEnabled?: boolean;
    alertCooldownMinutes?: number;
    autoHealEnabled?: boolean;
    autoHealAfterFailures?: number;
    autoHealCooldownMinutes?: number;
    autoUpgradeEnabled?: boolean;
    decoyCertWarnDays?: number;
    cpuWarnPercent?: number;
    diskWarnPercent?: number;
    upstreamAutoSyncEnabled?: boolean;
    alertChannels?: Array<{
      id?: string;
      name: string;
      kind: 'ntfy' | 'telegram' | 'webhook';
      url: string;
      topic?: string;
      chatId?: string;
      token?: string;
      enabled?: boolean;
    }>;
  }) {
    const existing = await this.getOrCreateConfig();
    const encKey = getAppConfig().encryptionKey;
    const oldMap = new Map((existing.alertChannels || []).map((c) => [c.id, c]));

    const patch: Record<string, unknown> = {};
    const scalarKeys = [
      'alertsEnabled',
      'alertCooldownMinutes',
      'autoHealEnabled',
      'autoHealAfterFailures',
      'autoHealCooldownMinutes',
      'autoUpgradeEnabled',
      'decoyCertWarnDays',
      'cpuWarnPercent',
      'diskWarnPercent',
      'upstreamAutoSyncEnabled',
    ] as const;
    for (const k of scalarKeys) {
      if (body[k] !== undefined) patch[k] = body[k];
    }

    if (Array.isArray(body.alertChannels)) {
      const nextChannels: AlertChannelConfig[] = body.alertChannels.map((ch, idx) => {
        const id = ch.id || `ch-${Date.now()}-${idx}`;
        const prev = oldMap.get(id);
        let tokenEnc = prev?.tokenEnc || '';
        if (ch.token && ch.token.trim()) {
          tokenEnc = encryptSecret(ch.token.trim(), encKey);
        }
        return {
          id,
          name: ch.name.trim() || `${ch.kind}-${idx + 1}`,
          kind: ch.kind,
          url: (ch.url || '').trim(),
          topic: (ch.topic || '').trim(),
          chatId: (ch.chatId || '').trim(),
          tokenEnc,
          enabled: ch.enabled !== false,
        };
      });
      patch.alertChannels = nextChannels;
    }

    await this.configModel.updateOne({ key: 'global' }, { $set: patch }).exec();
    return this.getSanitizedConfig();
  }

  /**
   * Deliver alert to all enabled channels (ntfy / Telegram / Generic Webhook) with cooldown guard.
   */
  async sendAlert(
    dedupeKey: string,
    title: string,
    message: string,
    priority: 'default' | 'high' | 'urgent' = 'high',
    bypassCooldown = false,
  ) {
    const cfg = await this.getOrCreateConfig();
    if (!cfg.alertsEnabled && !bypassCooldown) return { sent: 0, skipped: 'disabled' };

    const cooldownMs = Math.max(1, cfg.alertCooldownMinutes || 30) * 60 * 1000;
    const last = this.alertCooldowns.get(dedupeKey) || 0;
    if (!bypassCooldown && Date.now() - last < cooldownMs) {
      return { sent: 0, skipped: 'cooldown' };
    }

    const channels = (cfg.alertChannels || []).filter((c) => c.enabled !== false);
    if (channels.length === 0) return { sent: 0, skipped: 'no-channels' };

    const encKey = getAppConfig().encryptionKey;
    const results: Array<{ channel: string; ok: boolean; status?: number; error?: string }> = [];

    for (const ch of channels) {
      const token = ch.tokenEnc ? decryptSecret(ch.tokenEnc, encKey) : '';
      try {
        if (ch.kind === 'ntfy') {
          const base = ch.url.replace(/\/+$/, '');
          const endpoint = ch.topic ? `${base}/${encodeURIComponent(ch.topic)}` : base;
          const headers: Record<string, string> = {
            Title: title,
            Priority: priority,
            Tags: priority === 'urgent' ? 'rotating_light' : 'warning',
          };
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: message,
            signal: AbortSignal.timeout(8000),
          });
          results.push({ channel: ch.name, ok: res.ok, status: res.status });
        } else if (ch.kind === 'telegram') {
          const base = (ch.url || 'https://api.telegram.org').replace(/\/+$/, '');
          const endpoint = `${base}/bot${token}/sendMessage`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              chat_id: ch.chatId,
              text: `[${title}]\n${message}`,
            }),
            signal: AbortSignal.timeout(8000),
          });
          results.push({ channel: ch.name, ok: res.ok, status: res.status });
        } else {
          const headers: Record<string, string> = { 'content-type': 'application/json' };
          if (token) headers.Authorization = `Bearer ${token}`;
          const res = await fetch(ch.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              source: 'proxy-manager',
              title,
              message,
              priority,
              timestamp: new Date().toISOString(),
            }),
            signal: AbortSignal.timeout(8000),
          });
          results.push({ channel: ch.name, ok: res.ok, status: res.status });
        }
      } catch (err) {
        results.push({ channel: ch.name, ok: false, error: (err as Error).message });
      }
    }

    if (results.some((r) => r.ok)) {
      this.alertCooldowns.set(dedupeKey, Date.now());
    }
    return { sent: results.filter((r) => r.ok).length, results };
  }

  // ── SSH Auto-Heal ──

  async healHost(hostId: string, reason = 'manual') {
    const host = await this.hostModel.findById(hostId).exec();
    if (!host) throw new NotFoundException('Host not found');

    const cfg = await this.getOrCreateConfig();
    if (reason !== 'manual' && host.lastHealedAt) {
      const cooldownMs = Math.max(5, cfg.autoHealCooldownMinutes || 15) * 60 * 1000;
      if (Date.now() - new Date(host.lastHealedAt).getTime() < cooldownMs) {
        return { skipped: true, reason: 'cooldown', host: host.name };
      }
    }

    const svcName = host.engine === 'mihomo' ? 'mihomo' : 'sing-box';
    const script = `#!/usr/bin/env bash
set -euo pipefail
if [[ "${svcName}" == "sing-box" ]] && [[ -f /etc/sing-box/config.json ]]; then
  sing-box check -c /etc/sing-box/config.json
fi
systemctl restart ${svcName}.service || systemctl restart ${svcName}
if systemctl list-unit-files | grep -q '^realm\\.service'; then
  systemctl restart realm.service || true
fi
systemctl is-active ${svcName}.service || systemctl is-active ${svcName}
`;

    const res = await this.hostSetup.runSshScript(host, script, 45_000);
    await this.hostModel
      .updateOne(
        { _id: host._id },
        {
          $set: {
            lastHealedAt: new Date(),
            consecutiveFailures: res.ok ? 0 : host.consecutiveFailures,
          },
        },
      )
      .exec();

    await this.sendAlert(
      `heal:${host.name}`,
      `Auto-Heal ${res.ok ? 'Recovered' : 'Failed'}: ${host.name}`,
      `Trigger: ${reason}\nEngine: ${svcName}\nResult: ${res.ok ? 'Service restarted & active' : res.stderr || 'SSH restart failed'}`,
      res.ok ? 'default' : 'urgent',
    );

    return { host: host.name, reason, ...res };
  }

  // ── Release Checker (GitHub Releases API, 6h cache) ──

  async checkLatestReleases(force = false): Promise<ReleaseInfo> {
    if (!force && this.releaseCache && Date.now() - this.releaseCache.ts < 6 * 3600 * 1000) {
      return this.releaseCache.data;
    }

    const fetchLatestTag = async (repo: string, fallback: string) => {
      try {
        const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
          headers: { 'user-agent': 'proxy-manager-v2', accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return { latest: fallback, url: `https://github.com/${repo}/releases` };
        const json = (await res.json()) as { tag_name?: string; html_url?: string };
        return {
          latest: (json.tag_name || fallback).replace(/^v/, ''),
          url: json.html_url || `https://github.com/${repo}/releases`,
        };
      } catch {
        return { latest: fallback, url: `https://github.com/${repo}/releases` };
      }
    };

    const [sb, mh] = await Promise.all([
      fetchLatestTag('SagerNet/sing-box', PINNED_SINGBOX_VERSION),
      fetchLatestTag('MetaCubeX/mihomo', '1.19.11'),
    ]);

    const data: ReleaseInfo = {
      checkedAt: new Date().toISOString(),
      singbox: { latest: sb.latest, pinned: PINNED_SINGBOX_VERSION, url: sb.url },
      mihomo: { latest: mh.latest, pinned: '1.19.11', url: mh.url },
    };
    this.releaseCache = { ts: Date.now(), data };
    return data;
  }

  // ── Port Forwarding (realm / sing-box relay) ──

  async listForwards(hostId?: string) {
    const filter = hostId ? { hostId } : {};
    return this.forwardModel.find(filter).sort({ hostId: 1, listenPort: 1 }).lean().exec();
  }

  async createForward(dto: Partial<PortForward>) {
    if (!dto.hostId || !dto.listenPort || !dto.remoteHost || !dto.remotePort) {
      throw new BadRequestException('hostId, listenPort, remoteHost, and remotePort are required');
    }
    return this.forwardModel.create({
      name: dto.name?.trim() || `:${dto.listenPort} -> ${dto.remoteHost}:${dto.remotePort}`,
      hostId: dto.hostId,
      listenAddress: dto.listenAddress || '0.0.0.0',
      listenPort: Number(dto.listenPort),
      targetHostId: dto.targetHostId || '',
      remoteHost: dto.remoteHost.trim(),
      remotePort: Number(dto.remotePort),
      protocol: dto.protocol || 'tcp+udp',
      engine: dto.engine || 'realm',
      enabled: dto.enabled !== false,
      note: dto.note || '',
    });
  }

  async updateForward(id: string, dto: Partial<PortForward>) {
    const updated = await this.forwardModel
      .findByIdAndUpdate(id, { $set: dto }, { new: true })
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Port forward rule not found');
    return updated;
  }

  async deleteForward(id: string) {
    const res = await this.forwardModel.findByIdAndDelete(id).exec();
    if (!res) throw new NotFoundException('Port forward rule not found');
    return { deleted: true, id };
  }

  async renderHostForwardsPackage(hostId: string) {
    const host = await this.hostModel.findById(hostId).lean().exec();
    if (!host) throw new NotFoundException('Host not found');
    const forwards = await this.forwardModel
      .find({ hostId: String(host._id), enabled: true })
      .sort({ listenPort: 1 })
      .lean()
      .exec();
    const toml = renderRealmToml(forwards);
    const hash = sha256Hex(toml);
    const configPath = host.setupConfig?.realmConfigPath || '/usr/local/etc/realm/config.toml';
    return {
      host: host.name,
      configPath,
      count: forwards.length,
      hash,
      toml,
    };
  }

  async syncForwardsViaSsh(hostId: string) {
    const host = await this.hostModel.findById(hostId).exec();
    if (!host) throw new NotFoundException('Host not found');
    const pkg = await this.renderHostForwardsPackage(hostId);
    const b64 = Buffer.from(pkg.toml, 'utf-8').toString('base64');

    const script = `#!/usr/bin/env bash
set -euo pipefail
CFG_PATH="${pkg.configPath}"
mkdir -p "$(dirname "$CFG_PATH")" /var/lib/proxy-manager

if ! command -v realm >/dev/null 2>&1; then
  ARCH_RAW="$(uname -m)"
  case "$ARCH_RAW" in
    x86_64|amd64) TARGET="x86_64-unknown-linux-gnu" ;;
    aarch64|arm64) TARGET="aarch64-unknown-linux-gnu" ;;
    *) echo "Unsupported arch: $ARCH_RAW" >&2; exit 1 ;;
  esac
  TMPD="$(mktemp -d)"
  trap 'rm -rf "$TMPD"' EXIT
  curl -fsSL -o "\${TMPD}/realm.tar.gz" "https://github.com/zhboner/realm/releases/download/v${PINNED_REALM_VERSION}/realm-\${TARGET}.tar.gz"
  tar -xzf "\${TMPD}/realm.tar.gz" -C "$TMPD"
  install -m 0755 "\${TMPD}/realm" /usr/local/bin/realm
fi

if [[ ! -f /etc/systemd/system/realm.service ]]; then
  cat >/etc/systemd/system/realm.service <<UNIT
[Unit]
Description=realm port forwarder (managed by Proxy Manager)
After=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/realm -c ${pkg.configPath}
Restart=on-failure
RestartSec=3s
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable realm.service
fi

[[ -f "$CFG_PATH" ]] && cp -a "$CFG_PATH" "\${CFG_PATH}.bak-$(date +%Y%m%d%H%M%S)"
printf '%s' "${b64}" | base64 -d >"$CFG_PATH"
printf '%s' "${pkg.hash}" >/var/lib/proxy-manager/forwards.hash
systemctl restart realm.service
systemctl is-active realm.service
`;

    const res = await this.hostSetup.runSshScript(host, script, 90_000);
    if (res.ok) {
      await this.forwardModel
        .updateMany(
          { hostId: String(host._id), enabled: true },
          { $set: { lastSyncedAt: new Date() } },
        )
        .exec();
    }
    return { ...pkg, ...res };
  }

  // ── Upstream Plane Subscription Auto-Sync ──

  async syncPlaneNow(planeId: string) {
    const plane = await this.planeModel.findById(planeId).exec();
    if (!plane) throw new NotFoundException('Upstream plane not found');
    if (!plane.link?.trim()) throw new BadRequestException('Plane subscription URL is empty');

    try {
      const res = await fetch(plane.link.trim(), {
        headers: { 'user-agent': 'clash-verge/v2.2.3 mihomo/1.19' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rawText = await res.text();
      const parsed = yaml.load(rawText) as { proxies?: Array<Record<string, unknown>> } | null;
      const proxies = Array.isArray(parsed?.proxies) ? parsed.proxies : [];
      if (proxies.length === 0) {
        throw new Error('No Clash proxies[] found in upstream subscription');
      }

      let upserted = 0;
      const tagName = `plane:${plane.name}`;
      for (const p of proxies) {
        const name = String(p.name || '').trim();
        if (!name) continue;
        const clashRule = yaml.dump(p);
        const type = String(p.type || 'proxy');
        const existing = await this.nodeModel.findOne({ name, deleted: { $ne: true } }).exec();
        if (existing) {
          await this.nodeModel
            .updateOne(
              { _id: existing._id },
              { $set: { clashRule, type, enabled: true }, $addToSet: { tags: tagName } },
            )
            .exec();
        } else {
          await this.nodeModel.create({
            name,
            type,
            clashRule,
            tags: [tagName],
            enabled: true,
            deleted: false,
            note: `Synced from upstream plane ${plane.name}`,
          });
        }
        upserted++;
      }

      await this.planeModel
        .updateOne(
          { _id: plane._id },
          {
            $set: {
              lastSyncedAt: new Date(),
              lastSyncStatus: `ok (${upserted} nodes)`,
              lastSyncCount: upserted,
            },
          },
        )
        .exec();

      return { plane: plane.name, synced: upserted, ok: true };
    } catch (err) {
      const msg = (err as Error).message;
      await this.planeModel
        .updateOne(
          { _id: plane._id },
          { $set: { lastSyncedAt: new Date(), lastSyncStatus: `error: ${msg}` } },
        )
        .exec();
      return { plane: plane.name, synced: 0, ok: false, error: msg };
    }
  }

  async syncDuePlanes() {
    const cfg = await this.getOrCreateConfig();
    if (!cfg.upstreamAutoSyncEnabled) return;
    const planes = await this.planeModel.find({ autoSync: true }).exec();
    const now = Date.now();
    for (const p of planes) {
      const intervalMs = Math.max(30, p.interval || 360) * 60 * 1000;
      const last = p.lastSyncedAt ? new Date(p.lastSyncedAt).getTime() : 0;
      if (now - last >= intervalMs) {
        this.logger.log(`Auto-syncing upstream plane: ${p.name}`);
        await this.syncPlaneNow(String(p._id));
      }
    }
  }
}
