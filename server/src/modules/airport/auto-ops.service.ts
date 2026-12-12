import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as net from 'net';
import * as yaml from 'js-yaml';
import { Host, HostDocument } from 'src/modules/hosts/host.schema';
import { Node, NodeDocument } from 'src/schema/node.schema';
import { Sub, SubDocument } from 'src/schema/sub.schema';
import { Line, LineDocument, UptimeBucket } from './line.schema';
import { Announcement, AnnouncementDocument } from './announcement.schema';
import { UptimeCheck, UptimeCheckDocument } from './uptime-check.schema';
import { PortForward, PortForwardDocument } from 'src/modules/automation/port-forward.schema';
import { AutomationService } from 'src/modules/automation/automation.service';
import { ControllerApiService } from 'src/modules/hosts/controller-api.service';
import { TelemetryService } from 'src/modules/telemetry/telemetry.service';
import { getAppConfig } from 'src/common/config.util';

export interface AutoOpsEvent {
  id: string;
  ts: string;
  level: 'good' | 'warn' | 'critical' | 'info';
  target: string;
  message: string;
}

function tcpProbe(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    if (!host || !port) {
      resolve({ ok: false, latencyMs: 0, error: 'missing host/port' });
      return;
    }
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean, error?: string) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, latencyMs: ok ? Math.max(1, Date.now() - start) : 0, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'timeout'));
    socket.once('error', (err) => finish(false, err.message));
  });
}

function parseNodeEndpoint(node: Partial<Node>): {
  server: string;
  port: number;
  protocol: string;
} {
  if (!node.clashRule) return { server: '', port: 0, protocol: node.type || 'proxy' };
  try {
    const parsed = yaml.load(node.clashRule) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      return {
        server: String(parsed.server || ''),
        port: Number(parsed.port || 0),
        protocol: String(parsed.type || node.type || 'proxy'),
      };
    }
  } catch {
    // ignore malformed rule
  }
  return { server: '', port: 0, protocol: node.type || 'proxy' };
}

@Injectable()
export class AutoOpsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoOpsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private recentEvents: AutoOpsEvent[] = [];

  constructor(
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
    @InjectModel(Node.name) private readonly nodeModel: Model<NodeDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
    @InjectModel(Line.name) private readonly lineModel: Model<LineDocument>,
    @InjectModel(Announcement.name) private readonly announcementModel: Model<AnnouncementDocument>,
    @InjectModel(UptimeCheck.name) private readonly uptimeModel: Model<UptimeCheckDocument>,
    @InjectModel(PortForward.name) private readonly forwardModel: Model<PortForwardDocument>,
    private readonly controllerApi: ControllerApiService,
    private readonly telemetry: TelemetryService,
    private readonly automation: AutomationService,
  ) {}

  async onModuleInit() {
    const annCount = await this.announcementModel.countDocuments().exec();
    if (annCount === 0) {
      await this.announcementModel.create({
        title: 'Welcome to Proxy Manager v2',
        content:
          'Auto-Ops topology & real-time uptime monitoring are active. Use your Redeem Code in the portal to activate or extend quota.',
        level: 'release',
        pinned: true,
        published: true,
        author: 'system',
      });
    }

    const cfg = getAppConfig();
    if (cfg.disablePoller) return;
    const intervalMs = Math.max(60_000, cfg.telemetryPollIntervalMs * 2);
    this.timer = setInterval(() => {
      void this.runAutoOpsCycle();
    }, intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private pushEvent(level: AutoOpsEvent['level'], target: string, message: string) {
    const ev: AutoOpsEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      level,
      target,
      message,
    };
    this.recentEvents = [ev, ...this.recentEvents].slice(0, 40);
  }

  private async computeUptimeStats(targetId: string) {
    const now = Date.now();
    const since30d = new Date(now - 30 * 86400 * 1000);
    const checks = await this.uptimeModel
      .find({ targetId, checkedAt: { $gte: since30d } })
      .sort({ checkedAt: -1 })
      .limit(500)
      .lean()
      .exec();

    const calc = (windowMs: number) => {
      const cutoff = now - windowMs;
      const subset = checks.filter((c) => new Date(c.checkedAt).getTime() >= cutoff);
      if (subset.length === 0) return 100;
      const ok = subset.filter((c) => c.ok).length;
      return Math.round((ok / subset.length) * 10000) / 100;
    };

    return {
      uptime24h: calc(86400 * 1000),
      uptime7d: calc(7 * 86400 * 1000),
      uptime30d: calc(30 * 86400 * 1000),
    };
  }

  /**
   * Auto-Ops Cycle:
   * 1. Auto-discovers managed hosts into lines if missing (so linked hosts immediately show up on status board)
   * 2. Probes every enabled line (via linked Host live status / controller API or real TCP RTT)
   * 3. Updates rolling 30-slot pixel heartbeat bar + 24h/7d/30d uptime %
   * 4. Emits topology_tick over SSE and records anomalies
   */
  async runAutoOpsCycle(options?: { autoDiscover?: boolean }) {
    if (this.running) return { skipped: true };
    this.running = true;
    try {
      const [hosts, nodes, existingLines] = await Promise.all([
        this.hostModel.find({ enabled: { $ne: false } }).exec(),
        this.nodeModel.find({ deleted: { $ne: true }, enabled: { $ne: false } }).exec(),
        this.lineModel.find().exec(),
      ]);

      const hostById = new Map(hosts.map((h) => [String(h._id), h]));
      const hostByAddr = new Map(hosts.map((h) => [h.address, h]));

      // Auto-discover managed hosts that don't yet have a corresponding Line
      if (options?.autoDiscover !== false) {
        const linkedHostIds = new Set(existingLines.map((l) => l.hostId).filter(Boolean));
        let createdCount = 0;
        for (const h of hosts) {
          if (linkedHostIds.has(String(h._id))) continue;
          const matchingNode = nodes.find((n) => parseNodeEndpoint(n).server === h.address);
          const ep = matchingNode
            ? parseNodeEndpoint(matchingNode)
            : { server: h.address, port: 443, protocol: h.engine };
          const lineDoc = await this.lineModel.create({
            name: h.name,
            region: h.region || 'GLOBAL',
            tier: h.role === 'router' ? 'home' : h.role === 'relay' ? 'iepl' : 'pro',
            protocol: ep.protocol || h.engine,
            multiplier: h.role === 'relay' ? 1.5 : 1.0,
            hostId: String(h._id),
            nodeId: matchingNode ? String(matchingNode._id) : '',
            endpointHost: ep.server || h.address,
            endpointPort: ep.port || 443,
            tags: h.tags || [],
            status: h.lastStatus?.online ? 'online' : 'offline',
            visibleToUsers: true,
            enabled: true,
          });
          existingLines.push(lineDoc);
          createdCount++;
        }
        if (createdCount > 0) {
          this.pushEvent(
            'info',
            'auto-discover',
            `Linked ${createdCount} managed host(s) into line catalog`,
          );
        }
      }

      const lines = await this.lineModel.find({ enabled: { $ne: false } }).exec();
      let onlineCount = 0;
      let degradedCount = 0;
      let offlineCount = 0;

      for (const line of lines) {
        if (line.status === 'maintenance') continue;

        const linkedHost =
          (line.hostId && hostById.get(line.hostId)) ||
          (line.endpointHost && hostByAddr.get(line.endpointHost)) ||
          null;

        let ok = false;
        let latencyMs = 0;
        let errorMsg = '';

        if (linkedHost?.lastStatus?.checkedAt) {
          const ageMs = Date.now() - new Date(linkedHost.lastStatus.checkedAt).getTime();
          if (ageMs < 5 * 60 * 1000 && linkedHost.lastStatus.online) {
            ok = true;
            latencyMs = line.latencyMs > 0 ? line.latencyMs : 28;
          }
        }

        if (!ok && linkedHost?.controllerUrl) {
          const started = Date.now();
          const probed = await this.controllerApi.probeHost(linkedHost);
          if (probed.online) {
            ok = true;
            latencyMs = Math.max(1, Date.now() - started);
          } else {
            errorMsg = probed.error || 'controller unreachable';
          }
        }

        if (!ok && line.endpointHost && line.endpointPort) {
          const tcp = await tcpProbe(line.endpointHost, line.endpointPort, 2200);
          ok = tcp.ok;
          latencyMs = tcp.latencyMs;
          errorMsg = tcp.error || errorMsg;
        }

        const nowDate = new Date();
        await this.uptimeModel.create({
          targetType: 'line',
          targetId: String(line._id),
          targetName: line.name,
          ok,
          latencyMs,
          error: errorMsg,
          checkedAt: nowDate,
        });

        const stats = await this.computeUptimeStats(String(line._id));
        const bucket: UptimeBucket = { ts: nowDate.toISOString(), ok, latencyMs };
        const nextChecks = [...(line.recentChecks || []), bucket].slice(-30);
        const nextStatus: Line['status'] = !ok
          ? 'offline'
          : latencyMs > 300 || (linkedHost?.lastStatus?.cpuPercent || 0) > 85
            ? 'degraded'
            : 'online';

        if (nextStatus === 'online') {
          onlineCount++;
          if (linkedHost && (linkedHost.consecutiveFailures || 0) > 0) {
            await this.hostModel
              .updateOne({ _id: linkedHost._id }, { $set: { consecutiveFailures: 0 } })
              .exec();
          }
          const autoCfg = await this.automation.getOrCreateConfig();
          const certDays = linkedHost?.lastStatus?.decoyCertDaysLeft;
          if (
            typeof certDays === 'number' &&
            certDays >= 0 &&
            certDays <= (autoCfg.decoyCertWarnDays || 14)
          ) {
            this.pushEvent('warn', line.name, `Reality decoy TLS cert expires in ${certDays}d`);
            void this.automation.sendAlert(
              `cert:${line.name}`,
              `Decoy TLS Cert Expiring: ${line.name}`,
              `Reality decoy domain TLS certificate expires in ${certDays} day(s). Check Caddy / ACME renewal.`,
              certDays <= 3 ? 'urgent' : 'high',
            );
          }
          if ((linkedHost?.lastStatus?.diskPercent || 0) >= (autoCfg.diskWarnPercent || 90)) {
            void this.automation.sendAlert(
              `disk:${line.name}`,
              `High Disk Usage: ${line.name}`,
              `Root disk is at ${linkedHost?.lastStatus?.diskPercent}%`,
              'high',
            );
          }
        } else if (nextStatus === 'degraded') {
          degradedCount++;
          this.pushEvent('warn', line.name, `Degraded health (${latencyMs}ms)`);
        } else {
          offlineCount++;
          this.pushEvent('critical', line.name, `Probe failed: ${errorMsg || 'unreachable'}`);
          if (linkedHost) {
            const nextFails = (linkedHost.consecutiveFailures || 0) + 1;
            await this.hostModel
              .updateOne({ _id: linkedHost._id }, { $set: { consecutiveFailures: nextFails } })
              .exec();
            const autoCfg = await this.automation.getOrCreateConfig();
            if (nextFails >= (autoCfg.autoHealAfterFailures || 3)) {
              void this.automation.sendAlert(
                `offline:${linkedHost.name}`,
                `Host Offline: ${linkedHost.name}`,
                `Failed ${nextFails} consecutive checks (${errorMsg || 'unreachable'}).`,
                'urgent',
              );
              if (autoCfg.autoHealEnabled && linkedHost.autoHeal) {
                this.pushEvent('info', linkedHost.name, 'Triggering SSH Auto-Heal restart...');
                void this.automation.healHost(String(linkedHost._id), `offline-${nextFails}x`);
              }
            }
          }
        }

        await this.lineModel
          .updateOne(
            { _id: line._id },
            {
              $set: {
                status: nextStatus,
                latencyMs,
                uptime24h: stats.uptime24h,
                uptime7d: stats.uptime7d,
                uptime30d: stats.uptime30d,
                recentChecks: nextChecks,
                lastCheckedAt: nowDate,
              },
            },
          )
          .exec();

        if (line.nodeId && ok && latencyMs > 0) {
          await this.nodeModel
            .updateOne({ _id: line.nodeId }, { $set: { delay: latencyMs } })
            .exec();
        }
      }

      this.pushEvent(
        offlineCount > 0 ? 'warn' : 'good',
        'auto-ops',
        `Sync complete: ${onlineCount} online · ${degradedCount} degraded · ${offlineCount} offline`,
      );

      this.telemetry.emitEvent('topology_tick', {
        ts: new Date().toISOString(),
        onlineCount,
        degradedCount,
        offlineCount,
      });

      return {
        checked: lines.length,
        onlineCount,
        degradedCount,
        offlineCount,
        ts: new Date().toISOString(),
      };
    } catch (err) {
      this.logger.warn(`Auto-Ops cycle failed: ${(err as Error).message}`);
      return { error: (err as Error).message };
    } finally {
      this.running = false;
    }
  }

  /**
   * Build live interactive topology graph connecting:
   * Clients/Subs -> Control Plane / Relay Routers -> Egress Hosts & Lines
   */
  async getTopology() {
    const [hosts, lines, subs, nodes, forwards] = await Promise.all([
      this.hostModel.find().sort({ name: 1 }).lean().exec(),
      this.lineModel.find().sort({ sortOrder: 1, name: 1 }).lean().exec(),
      this.subModel
        .find({ hide: { $ne: true } })
        .lean()
        .exec(),
      this.nodeModel
        .find({ deleted: { $ne: true } })
        .lean()
        .exec(),
      this.forwardModel.find({ enabled: true }).lean().exec(),
    ]);

    const activeSubs = subs.filter((s) => s.enabled !== false);
    const totalConns = hosts.reduce((acc, h) => acc + (h.lastStatus?.activeConnections || 0), 0);
    const totalDownBps = hosts.reduce((acc, h) => acc + (h.lastStatus?.downloadRateBps || 0), 0);
    const totalUpBps = hosts.reduce((acc, h) => acc + (h.lastStatus?.uploadRateBps || 0), 0);

    const lineByHostId = new Map(lines.filter((l) => l.hostId).map((l) => [l.hostId, l]));

    const graphNodes: Array<{
      id: string;
      kind: 'clients' | 'hub' | 'relay' | 'egress';
      label: string;
      sublabel: string;
      region: string;
      engine: string;
      status: 'online' | 'degraded' | 'offline' | 'maintenance';
      latencyMs: number;
      uptime24h: number;
      cpuPercent: number;
      memPercent: number;
      activeConnections: number;
      downloadRateBps: number;
      uploadRateBps: number;
      recentChecks: UptimeBucket[];
      hostId?: string;
    }> = [];

    const edges: Array<{
      id: string;
      from: string;
      to: string;
      status: 'online' | 'degraded' | 'offline';
      rateBps: number;
      latencyMs: number;
    }> = [];

    graphNodes.push({
      id: 'clients',
      kind: 'clients',
      label: 'Clients',
      sublabel: `${activeSubs.length} subs · ${totalConns} conns`,
      region: 'EDGE',
      engine: 'Clash / sing-box',
      status: 'online',
      latencyMs: 0,
      uptime24h: 100,
      cpuPercent: 0,
      memPercent: 0,
      activeConnections: totalConns,
      downloadRateBps: totalDownBps,
      uploadRateBps: totalUpBps,
      recentChecks: [],
    });

    graphNodes.push({
      id: 'hub',
      kind: 'hub',
      label: 'Proxy Manager',
      sublabel: `${nodes.length} nodes · ${lines.length} lines`,
      region: 'CORE',
      engine: 'NestJS 11',
      status: 'online',
      latencyMs: 1,
      uptime24h: 100,
      cpuPercent: 0,
      memPercent: 0,
      activeConnections: totalConns,
      downloadRateBps: totalDownBps,
      uploadRateBps: totalUpBps,
      recentChecks: [],
    });

    edges.push({
      id: 'e-clients-hub',
      from: 'clients',
      to: 'hub',
      status: 'online',
      rateBps: totalDownBps + totalUpBps,
      latencyMs: 4,
    });

    const hostIdSet = new Set(hosts.map((h) => String(h._id)));
    const forwardSources = new Set<string>();
    const forwardTargets = new Set<string>();
    const edgeSeen = new Set<string>();

    // Inspect real PortForward edges first so we know true relay/gateway vs pure leaf roles
    for (const fwd of forwards) {
      if (!hostIdSet.has(fwd.hostId) || !fwd.targetHostId || !hostIdSet.has(fwd.targetHostId)) {
        continue;
      }
      if (fwd.hostId === fwd.targetHostId) continue;
      forwardSources.add(fwd.hostId);
      forwardTargets.add(fwd.targetHostId);
    }

    for (const h of hosts) {
      const hid = String(h._id);
      const linkedLine = lineByHostId.get(hid);
      const st = h.lastStatus || ({} as any);
      const memPct =
        st.memTotalMb && st.memTotalMb > 0
          ? Math.round(((st.memUsedMb || 0) / st.memTotalMb) * 100)
          : 0;
      const status: 'online' | 'degraded' | 'offline' | 'maintenance' =
        linkedLine?.status || (st.online ? 'online' : 'offline');
      const isRelay = h.role === 'relay' || h.role === 'router' || forwardSources.has(hid);
      const nodeId = `host-${hid}`;
      const rawVer = String(st.engineVersion || h.engine || '').trim();
      const cleanVer = rawVer.replace(/\s*\[.*$/, '').trim() || h.engine;

      graphNodes.push({
        id: nodeId,
        kind: isRelay ? 'relay' : 'egress',
        label: h.name,
        sublabel: cleanVer,
        region: h.region || 'GLOBAL',
        engine: h.engine,
        status,
        latencyMs: linkedLine?.latencyMs || (st.online ? 24 : 0),
        uptime24h: linkedLine?.uptime24h ?? (st.online ? 100 : 0),
        cpuPercent: Math.round(st.cpuPercent || 0),
        memPercent: memPct,
        activeConnections: st.activeConnections || 0,
        downloadRateBps: st.downloadRateBps || 0,
        uploadRateBps: st.uploadRateBps || 0,
        recentChecks: linkedLine?.recentChecks || [],
        hostId: hid,
      });

      // Connect host directly from Proxy Manager if it is NOT strictly behind an upstream relay
      // (or if it is a direct/gateway entry point with its own public inbound).
      const isPureDownstream =
        forwardTargets.has(hid) && h.role !== 'gateway' && !h.tags?.includes('direct');
      if (!isPureDownstream) {
        const key = `hub->${nodeId}`;
        edgeSeen.add(key);
        edges.push({
          id: `e-hub-${nodeId}`,
          from: 'hub',
          to: nodeId,
          status: status === 'maintenance' ? 'degraded' : status,
          rateBps: (st.downloadRateBps || 0) + (st.uploadRateBps || 0),
          latencyMs: linkedLine?.latencyMs || 18,
        });
      }
    }

    // Wire real deduplicated multi-hop PortForward edges (zero fabricated round-robin edges!)
    for (const fwd of forwards) {
      if (!hostIdSet.has(fwd.hostId) || !fwd.targetHostId || !hostIdSet.has(fwd.targetHostId)) {
        continue;
      }
      if (fwd.hostId === fwd.targetHostId) continue;
      const fromId = `host-${fwd.hostId}`;
      const toId = `host-${fwd.targetHostId}`;
      const key = `${fromId}->${toId}`;
      if (edgeSeen.has(key)) continue;
      edgeSeen.add(key);

      const targetLine = lineByHostId.get(fwd.targetHostId);
      const targetHost = hosts.find((h) => String(h._id) === fwd.targetHostId);
      const status: 'online' | 'degraded' | 'offline' =
        targetLine?.status === 'offline' || !targetHost?.lastStatus?.online
          ? 'offline'
          : targetLine?.status === 'degraded'
            ? 'degraded'
            : 'online';
      edges.push({
        id: `e-fwd-${String(fwd._id)}`,
        from: fromId,
        to: toId,
        status,
        rateBps:
          (targetHost?.lastStatus?.downloadRateBps || 0) +
          (targetHost?.lastStatus?.uploadRateBps || 0),
        latencyMs: targetLine?.latencyMs || 24,
      });
    }

    // Also include standalone lines (without a hostId) as egress leaves
    for (const l of lines) {
      if (l.hostId) continue;
      const nodeId = `line-${String(l._id)}`;
      graphNodes.push({
        id: nodeId,
        kind: 'egress',
        label: l.name,
        sublabel: `${l.protocol} · ${l.multiplier}x`,
        region: l.region || 'GLOBAL',
        engine: l.protocol,
        status: l.status,
        latencyMs: l.latencyMs || 0,
        uptime24h: l.uptime24h ?? 100,
        cpuPercent: 0,
        memPercent: 0,
        activeConnections: 0,
        downloadRateBps: 0,
        uploadRateBps: 0,
        recentChecks: l.recentChecks || [],
      });
      edges.push({
        id: `e-hub-${nodeId}`,
        from: 'hub',
        to: nodeId,
        status: l.status === 'maintenance' ? 'degraded' : l.status,
        rateBps: 0,
        latencyMs: l.latencyMs || 0,
      });
    }

    const avgUptime =
      lines.length > 0
        ? Math.round((lines.reduce((a, l) => a + (l.uptime24h ?? 100), 0) / lines.length) * 100) /
          100
        : 100;

    return {
      ts: new Date().toISOString(),
      nodes: graphNodes,
      edges,
      stats: {
        hostsTotal: hosts.length,
        hostsOnline: hosts.filter((h) => h.lastStatus?.online).length,
        linesTotal: lines.length,
        linesOnline: lines.filter((l) => l.status === 'online').length,
        avgUptime24h: avgUptime,
        totalConnections: totalConns,
        downloadRateBps: totalDownBps,
        uploadRateBps: totalUpBps,
      },
      autoOpsEvents: this.recentEvents.slice(0, 12),
    };
  }
}
