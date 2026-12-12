import {
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { type Observable, Subject, merge, interval } from 'rxjs';
import { map } from 'rxjs/operators';
import { Host, type HostDocument } from 'src/modules/hosts/host.schema';
import { ControllerApiService } from 'src/modules/hosts/controller-api.service';
import { Sub, type SubDocument } from 'src/schema/sub.schema';
import { Node, type NodeDocument } from 'src/schema/node.schema';
import { Group, type GroupDocument } from 'src/schema/group.schema';
import { Template, type TemplateDocument } from 'src/schema/template.schema';
import { SubAccessLog, type SubAccessLogDocument } from './sub-access-log.schema';
import { TrafficSnapshot, type TrafficSnapshotDocument } from './traffic-snapshot.schema';
import { Line, type LineDocument } from 'src/modules/airport/line.schema';
import { UptimeCheck, type UptimeCheckDocument } from 'src/modules/airport/uptime-check.schema';
import { getAppConfig } from 'src/common/config.util';
import { sha256Hex } from 'src/common/crypto.util';

export interface HostReportPayload {
  engineVersion?: string;
  uptimeSec?: number;
  cpuPercent?: number;
  memUsedMb?: number;
  memTotalMb?: number;
  diskPercent?: number;
  load1?: number;
  activeConnections?: number;
  uploadRateBps?: number;
  downloadRateBps?: number;
  totalUploadBytes?: number;
  totalDownloadBytes?: number;
  decoyCertDaysLeft?: number;
  realmActive?: boolean;
  detectedInboundTag?: string;
  /** Optional per-user byte deltas reported from sing-box v2ray_api StatsService */
  userTrafficDeltas?: Array<{
    subId: string;
    uploadBytes: number;
    downloadBytes: number;
  }>;
}

@Injectable()
export class TelemetryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly eventBus = new Subject<{ type: string; data: unknown }>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isPolling = false;

  constructor(
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
    @InjectModel(Node.name) private readonly nodeModel: Model<NodeDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(Template.name)
    private readonly templateModel: Model<TemplateDocument>,
    @InjectModel(SubAccessLog.name)
    private readonly accessLogModel: Model<SubAccessLogDocument>,
    @InjectModel(TrafficSnapshot.name)
    private readonly snapshotModel: Model<TrafficSnapshotDocument>,
    @InjectModel(Line.name) private readonly lineModel: Model<LineDocument>,
    @InjectModel(UptimeCheck.name)
    private readonly uptimeModel: Model<UptimeCheckDocument>,
    private readonly controllerApi: ControllerApiService,
  ) {}

  onModuleInit() {
    const cfg = getAppConfig();
    if (cfg.disablePoller) return;
    const ms = Math.max(10_000, cfg.telemetryPollIntervalMs);
    this.pollTimer = setInterval(() => {
      void this.pollFleetOnce();
    }, ms);
    // Run an initial non-blocking poll shortly after boot
    setTimeout(() => {
      void this.pollFleetOnce();
    }, 3000);
  }

  onModuleDestroy() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  emitEvent(type: string, data: unknown) {
    this.eventBus.next({ type, data });
  }

  getStream(): Observable<MessageEvent> {
    const live$ = this.eventBus
      .asObservable()
      .pipe(map((ev) => ({ type: ev.type, data: ev.data }) as MessageEvent));
    const keepalive$ = interval(15_000).pipe(
      map(
        () =>
          ({
            type: 'heartbeat',
            data: { ts: new Date().toISOString() },
          }) as MessageEvent,
      ),
    );
    return merge(live$, keepalive$);
  }

  async pollFleetOnce() {
    if (this.isPolling) return;
    this.isPolling = true;
    try {
      const hosts = await this.hostModel.find({ enabled: { $ne: false } }).exec();
      if (hosts.length === 0) return;

      let fleetUpBps = 0;
      let fleetDownBps = 0;
      let fleetUpTotal = 0;
      let fleetDownTotal = 0;
      let fleetConns = 0;
      let onlineCount = 0;

      await Promise.all(
        hosts.map(async (host) => {
          if (!host.controllerUrl) {
            if (host.lastStatus?.online) onlineCount++;
            fleetUpBps += host.lastStatus?.uploadRateBps || 0;
            fleetDownBps += host.lastStatus?.downloadRateBps || 0;
            fleetUpTotal += host.lastStatus?.totalUploadBytes || 0;
            fleetDownTotal += host.lastStatus?.totalDownloadBytes || 0;
            fleetConns += host.lastStatus?.activeConnections || 0;
            return;
          }
          const status = await this.controllerApi.probeHost(host);
          await this.hostModel
            .updateOne({ _id: host._id }, { $set: { lastStatus: status } })
            .exec();
          if (status.online) onlineCount++;
          fleetUpBps += status.uploadRateBps || 0;
          fleetDownBps += status.downloadRateBps || 0;
          fleetUpTotal += status.totalUploadBytes || 0;
          fleetDownTotal += status.totalDownloadBytes || 0;
          fleetConns += status.activeConnections || 0;
        }),
      );

      await this.snapshotModel.create({
        timestamp: new Date(),
        scope: 'fleet',
        targetId: 'fleet',
        targetName: 'fleet',
        uploadBytes: fleetUpTotal,
        downloadBytes: fleetDownTotal,
        uploadRateBps: fleetUpBps,
        downloadRateBps: fleetDownBps,
        activeConnections: fleetConns,
      });

      this.emitEvent('fleet_tick', {
        ts: new Date().toISOString(),
        onlineHosts: onlineCount,
        totalHosts: hosts.length,
        uploadRateBps: fleetUpBps,
        downloadRateBps: fleetDownBps,
        activeConnections: fleetConns,
      });
    } catch (err) {
      this.logger.warn(`Fleet poll failed: ${(err as Error).message}`);
    } finally {
      this.isPolling = false;
    }
  }

  async ingestHostReport(bearerToken: string, payload: HostReportPayload) {
    if (!bearerToken) return null;
    const hash = sha256Hex(bearerToken);
    const host = await this.hostModel.findOne({ agentTokenHash: hash }).exec();
    if (!host) return null;

    const status = {
      ...(host.lastStatus || {}),
      online: true,
      checkedAt: new Date(),
      engineVersion: payload.engineVersion || host.lastStatus?.engineVersion,
      uptimeSec: payload.uptimeSec ?? host.lastStatus?.uptimeSec,
      cpuPercent: payload.cpuPercent ?? host.lastStatus?.cpuPercent,
      memUsedMb: payload.memUsedMb ?? host.lastStatus?.memUsedMb,
      memTotalMb: payload.memTotalMb ?? host.lastStatus?.memTotalMb,
      diskPercent: payload.diskPercent ?? host.lastStatus?.diskPercent,
      load1: payload.load1 ?? host.lastStatus?.load1,
      activeConnections: payload.activeConnections ?? host.lastStatus?.activeConnections,
      uploadRateBps: payload.uploadRateBps ?? host.lastStatus?.uploadRateBps ?? 0,
      downloadRateBps: payload.downloadRateBps ?? host.lastStatus?.downloadRateBps ?? 0,
      totalUploadBytes: payload.totalUploadBytes ?? host.lastStatus?.totalUploadBytes ?? 0,
      totalDownloadBytes: payload.totalDownloadBytes ?? host.lastStatus?.totalDownloadBytes ?? 0,
      decoyCertDaysLeft: payload.decoyCertDaysLeft ?? host.lastStatus?.decoyCertDaysLeft,
      realmActive: payload.realmActive ?? host.lastStatus?.realmActive,
      detectedInboundTag: payload.detectedInboundTag || host.lastStatus?.detectedInboundTag,
      error: undefined,
    };

    await this.hostModel
      .updateOne({ _id: host._id }, { $set: { lastStatus: status, consecutiveFailures: 0 } })
      .exec();

    // Per-user traffic accounting (guard valid 24-hex ObjectId so legacy "shared" user never throws CastError)
    if (Array.isArray(payload.userTrafficDeltas)) {
      for (const delta of payload.userTrafficDeltas) {
        const subId = String(delta?.subId || '').trim();
        if (!/^[0-9a-f]{24}$/i.test(subId)) continue;
        const up = Math.max(0, Math.floor(Number(delta.uploadBytes || 0)));
        const down = Math.max(0, Math.floor(Number(delta.downloadBytes || 0)));
        if (up === 0 && down === 0) continue;
        await this.ensureMonthlyReset(subId);
        await this.subModel
          .updateOne(
            { _id: subId },
            {
              $inc: {
                trafficUsedUpload: up,
                trafficUsedDownload: down,
              },
            },
          )
          .exec();
      }
    }

    await this.snapshotModel.create({
      timestamp: new Date(),
      scope: 'host',
      targetId: String(host._id),
      targetName: host.name,
      uploadBytes: status.totalUploadBytes || 0,
      downloadBytes: status.totalDownloadBytes || 0,
      uploadRateBps: status.uploadRateBps || 0,
      downloadRateBps: status.downloadRateBps || 0,
      activeConnections: status.activeConnections || 0,
    });

    this.emitEvent('host_report', {
      hostId: String(host._id),
      name: host.name,
      status,
    });

    return { ok: true, host: host.name };
  }

  async ensureMonthlyReset(subId: string) {
    const sub = await this.subModel.findById(subId).exec();
    if (!sub) return;
    const resetDay = Math.min(28, Math.max(1, sub.trafficResetDay || 1));
    const now = new Date();
    const cycleStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), resetDay, 0, 0, 0),
    );
    if (now < cycleStart) {
      cycleStart.setUTCMonth(cycleStart.getUTCMonth() - 1);
    }
    if (!sub.lastTrafficResetAt || new Date(sub.lastTrafficResetAt) < cycleStart) {
      await this.subModel
        .updateOne(
          { _id: sub._id },
          {
            $set: {
              trafficUsedUpload: 0,
              trafficUsedDownload: 0,
              lastTrafficResetAt: now,
            },
          },
        )
        .exec();
    }
  }

  async recordSubAccess(entry: {
    subId: string;
    subName: string;
    format: string;
    clientIp: string;
    userAgent: string;
    statusCode: number;
    blockedReason?: string;
  }) {
    try {
      await this.accessLogModel.create({
        ...entry,
        blockedReason: entry.blockedReason || '',
        createdAt: new Date(),
      });
      await this.subModel
        .updateOne(
          { _id: entry.subId },
          {
            $set: {
              lastAccessedAt: new Date(),
              lastClientUa: entry.userAgent.slice(0, 200),
              lastClientIp: entry.clientIp.slice(0, 64),
            },
            $inc: { accessCount: 1 },
          },
        )
        .exec();
      this.emitEvent('sub_access', {
        ...entry,
        ts: new Date().toISOString(),
      });
    } catch (err) {
      this.logger.warn(`Failed to log sub access: ${(err as Error).message}`);
    }
  }

  async getOverview() {
    const now = Date.now();
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

    const [hosts, subs, nodes, groups, templates, recentAccess, series] = await Promise.all([
      this.hostModel.find().sort({ name: 1 }).exec(),
      this.subModel
        .find({ hide: { $ne: true } })
        .sort({ _id: -1 })
        .exec(),
      this.nodeModel.find({ deleted: { $ne: true } }).exec(),
      this.groupModel.find().exec(),
      this.templateModel.find().exec(),
      this.accessLogModel.find().sort({ createdAt: -1 }).limit(30).exec(),
      this.snapshotModel
        .find({ scope: 'fleet', timestamp: { $gte: oneDayAgo } })
        .sort({ timestamp: 1 })
        .limit(288)
        .exec(),
    ]);

    const enabledNodes = nodes.filter((n) => n.enabled !== false);
    const onlineHosts = hosts.filter((h) => h.lastStatus?.online);

    const fleetUpRate = hosts.reduce((sum, h) => sum + (h.lastStatus?.uploadRateBps || 0), 0);
    const fleetDownRate = hosts.reduce((sum, h) => sum + (h.lastStatus?.downloadRateBps || 0), 0);
    const fleetTotalUp = hosts.reduce((sum, h) => sum + (h.lastStatus?.totalUploadBytes || 0), 0);
    const fleetTotalDown = hosts.reduce(
      (sum, h) => sum + (h.lastStatus?.totalDownloadBytes || 0),
      0,
    );
    const activeConnections = hosts.reduce(
      (sum, h) => sum + (h.lastStatus?.activeConnections || 0),
      0,
    );

    const activeSubs30d = subs.filter(
      (s) => s.lastAccessedAt && new Date(s.lastAccessedAt) >= thirtyDaysAgo,
    );
    const suspendedSubs = subs.filter((s) => s.enabled === false);

    const userQuotas = subs.map((s) => {
      const upload = s.trafficUsedUpload || 0;
      const download = s.trafficUsedDownload || 0;
      const used = upload + download;
      const limit = s.trafficLimitBytes || 0;
      const pct = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 0;
      const expired = Boolean(s.expireAt && new Date(s.expireAt).getTime() < now);
      const overQuota = limit > 0 && used >= limit;
      return {
        id: String(s._id),
        name: s.name || '(unnamed)',
        enabled: s.enabled !== false,
        upload,
        download,
        used,
        limit,
        percent: pct,
        overQuota,
        expired,
        expireAt: s.expireAt || null,
        rateLimitMbps: s.rateLimitMbps || 0,
        lastAccessedAt: s.lastAccessedAt || null,
        accessCount: s.accessCount || 0,
        lastClientUa: s.lastClientUa || '',
      };
    });

    // Sort quotas: over-quota / highest usage first
    userQuotas.sort((a, b) => b.percent - a.percent || b.used - a.used);

    return {
      ts: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime()),
      counts: {
        hostsTotal: hosts.length,
        hostsOnline: onlineHosts.length,
        nodesTotal: nodes.length,
        nodesEnabled: enabledNodes.length,
        groupsTotal: groups.length,
        templatesTotal: templates.length,
        subsTotal: subs.length,
        subsActive30d: activeSubs30d.length,
        subsSuspended: suspendedSubs.length,
      },
      fleet: {
        uploadRateBps: fleetUpRate,
        downloadRateBps: fleetDownRate,
        totalUploadBytes: fleetTotalUp,
        totalDownloadBytes: fleetTotalDown,
        activeConnections,
      },
      hosts: hosts.map((h) => ({
        id: String(h._id),
        name: h.name,
        region: h.region,
        address: h.address,
        role: h.role,
        engine: h.engine,
        enabled: h.enabled,
        hasController: Boolean(h.controllerUrl),
        lastStatus: h.lastStatus || { online: false },
      })),
      userQuotas,
      trafficSeries: series.map((pt) => ({
        ts: pt.timestamp,
        uploadRateBps: pt.uploadRateBps,
        downloadRateBps: pt.downloadRateBps,
        activeConnections: pt.activeConnections,
      })),
      recentAccess: recentAccess.map((r) => ({
        id: String(r._id),
        subId: r.subId,
        subName: r.subName,
        format: r.format,
        clientIp: r.clientIp,
        userAgent: r.userAgent,
        statusCode: r.statusCode,
        blockedReason: r.blockedReason,
        createdAt: r.createdAt,
      })),
    };
  }

  async getAccessLogs(subId?: string, limit = 100) {
    const filter = subId ? { subId } : {};
    return this.accessLogModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(500, limit))
      .exec();
  }

  async getTrafficSeries(scope: 'fleet' | 'host' | 'sub' = 'fleet', hours = 24) {
    const since = new Date(Date.now() - Math.min(720, hours) * 3600 * 1000);
    return this.snapshotModel
      .find({ scope, timestamp: { $gte: since } })
      .sort({ timestamp: 1 })
      .limit(1000)
      .exec();
  }

  /**
   * Rich multi-dimensional analytics across site throughput, per-host traffic & stability,
   * per-user quotas & subscription pulls, probe error rates, P50/P95 latency, and cross-tab matrices.
   */
  async getAnalytics(hoursRaw = 24) {
    const hours = Math.max(1, Math.min(720, Number(hoursRaw) || 24));
    const now = Date.now();
    const sinceMs = now - hours * 3600 * 1000;
    const since = new Date(sinceMs);

    const [hosts, subs, lines, fleetSnaps, hostSnaps, uptimeChecks, accessLogs] = await Promise.all(
      [
        this.hostModel.find().sort({ name: 1 }).lean().exec(),
        this.subModel
          .find({ hide: { $ne: true } })
          .sort({ _id: -1 })
          .lean()
          .exec(),
        this.lineModel
          .find({ enabled: { $ne: false } })
          .sort({ sortOrder: 1 })
          .lean()
          .exec(),
        this.snapshotModel
          .find({ scope: 'fleet', timestamp: { $gte: since } })
          .sort({ timestamp: 1 })
          .limit(1500)
          .lean()
          .exec(),
        this.snapshotModel
          .find({ scope: 'host', timestamp: { $gte: since } })
          .sort({ timestamp: 1 })
          .limit(4000)
          .lean()
          .exec(),
        this.uptimeModel
          .find({ checkedAt: { $gte: since } })
          .sort({ checkedAt: 1 })
          .limit(5000)
          .lean()
          .exec(),
        this.accessLogModel
          .find({ createdAt: { $gte: since } })
          .sort({ createdAt: 1 })
          .limit(5000)
          .lean()
          .exec(),
      ],
    );

    const percentile = (vals: number[], p: number): number => {
      if (vals.length === 0) return 0;
      const sorted = [...vals].sort((a, b) => a - b);
      const idx = Math.min(
        sorted.length - 1,
        Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
      );
      return Math.round(sorted[idx]);
    };

    // Map lines by hostId and lineId for stability / latency correlation
    const lineIdToHostId = new Map<string, string>();
    const lineByHostId = new Map<string, (typeof lines)[number]>();
    for (const l of lines) {
      if (l.hostId) {
        lineIdToHostId.set(String(l._id), l.hostId);
        if (!lineByHostId.has(l.hostId)) lineByHostId.set(l.hostId, l);
      }
    }

    // Group uptime checks by hostId
    const checksByHost = new Map<string, Array<{ ok: boolean; latencyMs: number }>>();
    const allLatencies: number[] = [];
    let totalChecks = 0;
    let failedChecks = 0;
    for (const c of uptimeChecks) {
      totalChecks++;
      if (!c.ok) failedChecks++;
      if (c.ok && c.latencyMs > 0) allLatencies.push(c.latencyMs);
      const hid = lineIdToHostId.get(String(c.targetId)) || String(c.targetId);
      const arr = checksByHost.get(hid) || [];
      arr.push({ ok: Boolean(c.ok), latencyMs: Number(c.latencyMs || 0) });
      checksByHost.set(hid, arr);
    }

    // Group host snapshots for per-host sparklines
    const sparkByHost = new Map<string, number[]>();
    for (const s of hostSnaps) {
      const arr = sparkByHost.get(s.targetId) || [];
      arr.push((s.downloadRateBps || 0) + (s.uploadRateBps || 0));
      sparkByHost.set(s.targetId, arr);
    }

    // Bucketed time-series (24..48 buckets depending on window)
    const bucketCount = hours <= 1 ? 20 : hours <= 24 ? 24 : hours <= 168 ? 28 : 30;
    const bucketMs = (hours * 3600 * 1000) / bucketCount;
    const buckets = Array.from({ length: bucketCount }, (_, i) => {
      const start = sinceMs + i * bucketMs;
      const d = new Date(start);
      const label =
        hours <= 24
          ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
          : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}h`;
      return {
        ts: d.toISOString(),
        label,
        downSum: 0,
        upSum: 0,
        connsSum: 0,
        snapCount: 0,
        totalBytes: 0,
        checksOk: 0,
        checksFail: 0,
        latencies: [] as number[],
        subRequests: 0,
        subErrors: 0,
      };
    });

    const bucketIndex = (ms: number) =>
      Math.max(0, Math.min(bucketCount - 1, Math.floor((ms - sinceMs) / bucketMs)));

    for (const s of fleetSnaps) {
      const idx = bucketIndex(new Date(s.timestamp).getTime());
      const b = buckets[idx];
      b.downSum += s.downloadRateBps || 0;
      b.upSum += s.uploadRateBps || 0;
      b.connsSum += s.activeConnections || 0;
      b.totalBytes = Math.max(b.totalBytes, (s.uploadBytes || 0) + (s.downloadBytes || 0));
      b.snapCount++;
    }

    // Fallback to host snapshots if fleet snaps haven't accumulated yet
    if (fleetSnaps.length === 0 && hostSnaps.length > 0) {
      for (const s of hostSnaps) {
        const idx = bucketIndex(new Date(s.timestamp).getTime());
        const b = buckets[idx];
        b.downSum += s.downloadRateBps || 0;
        b.upSum += s.uploadRateBps || 0;
        b.connsSum += s.activeConnections || 0;
        b.totalBytes += (s.uploadBytes || 0) + (s.downloadBytes || 0);
        b.snapCount = 1;
      }
    }

    for (const c of uptimeChecks) {
      const idx = bucketIndex(new Date(c.checkedAt).getTime());
      const b = buckets[idx];
      if (c.ok) {
        b.checksOk++;
        if (c.latencyMs > 0) b.latencies.push(c.latencyMs);
      } else {
        b.checksFail++;
      }
    }

    // Hourly activity heatmap (7 days x 24 hours) + per-sub access aggregation
    const subStats = new Map<
      string,
      { total: number; ok: number; err: number; clash: number; singbox: number }
    >();
    const heatGrid = Array.from({ length: 7 }, () =>
      Array.from({ length: 24 }, () => ({ ok: 0, err: 0 })),
    );
    let totalSubReqs = 0;
    let totalSubErrs = 0;
    let totalClashPulls = 0;
    let totalSingboxPulls = 0;

    for (const log of accessLogs) {
      totalSubReqs++;
      const isErr = (log.statusCode || 200) >= 400 || Boolean(log.blockedReason);
      if (isErr) totalSubErrs++;
      const fmt = String(log.format || 'clash').toLowerCase();
      if (fmt === 'singbox') totalSingboxPulls++;
      else totalClashPulls++;

      const st = subStats.get(log.subId) || { total: 0, ok: 0, err: 0, clash: 0, singbox: 0 };
      st.total++;
      if (isErr) st.err++;
      else st.ok++;
      if (fmt === 'singbox') st.singbox++;
      else st.clash++;
      subStats.set(log.subId, st);

      const dt = new Date(log.createdAt);
      const idx = bucketIndex(dt.getTime());
      buckets[idx].subRequests++;
      if (isErr) buckets[idx].subErrors++;

      const dow = dt.getDay();
      const hr = dt.getHours();
      if (isErr) heatGrid[dow][hr].err++;
      else heatGrid[dow][hr].ok++;
    }

    const siteSeries = buckets.map((b) => {
      const checksTot = b.checksOk + b.checksFail;
      const uptimePct = checksTot > 0 ? Math.round((b.checksOk / checksTot) * 1000) / 10 : 100;
      const errorRatePct = checksTot > 0 ? Math.round((b.checksFail / checksTot) * 1000) / 10 : 0;
      return {
        ts: b.ts,
        label: b.label,
        downloadRateBps: b.snapCount > 0 ? Math.round(b.downSum / b.snapCount) : 0,
        uploadRateBps: b.snapCount > 0 ? Math.round(b.upSum / b.snapCount) : 0,
        activeConnections: b.snapCount > 0 ? Math.round(b.connsSum / b.snapCount) : 0,
        totalBytes: b.totalBytes,
        uptimePct,
        errorRatePct,
        p50LatencyMs: percentile(b.latencies, 50),
        p95LatencyMs: percentile(b.latencies, 95),
        subRequests: b.subRequests,
        subErrors: b.subErrors,
      };
    });

    // Per-host analytics
    const perHost = hosts.map((h) => {
      const hid = String(h._id);
      const st = h.lastStatus || ({} as any);
      const line = lineByHostId.get(hid);
      const checks = checksByHost.get(hid) || [];
      const okChecks = checks.filter((c) => c.ok);
      const failChecks = checks.length - okChecks.length;
      const lats = okChecks.map((c) => c.latencyMs).filter((n) => n > 0);
      const uptimePct =
        checks.length > 0
          ? Math.round((okChecks.length / checks.length) * 1000) / 10
          : (line?.uptime24h ?? (st.online ? 100 : 0));
      const errorRatePct =
        checks.length > 0
          ? Math.round((failChecks / checks.length) * 1000) / 10
          : st.online
            ? 0
            : 100;
      const avgLatencyMs =
        lats.length > 0
          ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length)
          : line?.latencyMs || 0;
      const p95LatencyMs = lats.length > 0 ? percentile(lats, 95) : line?.latencyMs || 0;
      const memPct =
        st.memTotalMb && st.memTotalMb > 0
          ? Math.round(((st.memUsedMb || 0) / st.memTotalMb) * 100)
          : 0;
      const upBytes = st.totalUploadBytes || 0;
      const downBytes = st.totalDownloadBytes || 0;
      const spark = (sparkByHost.get(hid) || []).slice(-20);

      return {
        id: hid,
        name: h.name,
        region: h.region || 'GLOBAL',
        role: h.role,
        engine: String(st.engineVersion || h.engine || '').replace(/\s*\[.*$/, ''),
        online: Boolean(st.online),
        uploadBytes: upBytes,
        downloadBytes: downBytes,
        totalBytes: upBytes + downBytes,
        uploadRateBps: st.uploadRateBps || 0,
        downloadRateBps: st.downloadRateBps || 0,
        activeConnections: st.activeConnections || 0,
        cpuPercent: Math.round((st.cpuPercent || 0) * 10) / 10,
        memPercent: memPct,
        diskPercent: Math.round(st.diskPercent || 0),
        decoyCertDaysLeft: typeof st.decoyCertDaysLeft === 'number' ? st.decoyCertDaysLeft : null,
        realmActive: Boolean(st.realmActive),
        uptimePct,
        errorRatePct,
        avgLatencyMs,
        p95LatencyMs,
        checksTotal: checks.length,
        checksFailed: failChecks,
        sparkline: spark,
      };
    });
    perHost.sort(
      (a, b) => b.totalBytes - a.totalBytes || b.activeConnections - a.activeConnections,
    );

    // Per-user / subscription analytics
    const perUser = subs.map((s) => {
      const sid = String(s._id);
      const st = subStats.get(sid) || { total: 0, ok: 0, err: 0, clash: 0, singbox: 0 };
      const up = s.trafficUsedUpload || 0;
      const down = s.trafficUsedDownload || 0;
      const total = up + down;
      const limit = s.trafficLimitBytes || 0;
      const quotaPct = limit > 0 ? Math.round((total / limit) * 1000) / 10 : 0;
      const reqTotal = st.total > 0 ? st.total : s.accessCount || 0;
      const errorRatePct = st.total > 0 ? Math.round((st.err / st.total) * 1000) / 10 : 0;
      return {
        id: sid,
        name: s.name || '(unnamed)',
        enabled: s.enabled !== false,
        uploadBytes: up,
        downloadBytes: down,
        totalBytes: total,
        limitBytes: limit,
        quotaPct,
        requestsTotal: reqTotal,
        requestsWindow: st.total,
        requestsSuccess: st.ok,
        requestsError: st.err,
        errorRatePct,
        clashPulls: st.clash,
        singboxPulls: st.singbox,
        lastAccessedAt: s.lastAccessedAt || null,
        lastClientUa: s.lastClientUa || '',
        lastClientIp: s.lastClientIp || '',
      };
    });
    perUser.sort(
      (a, b) =>
        b.totalBytes - a.totalBytes ||
        b.requestsWindow - a.requestsWindow ||
        b.requestsTotal - a.requestsTotal,
    );

    // Cross-tab 1: Region x Performance & Traffic
    const regionMap = new Map<
      string,
      {
        region: string;
        hostsTotal: number;
        hostsOnline: number;
        totalBytes: number;
        rateBps: number;
        activeConnections: number;
        latencies: number[];
        uptimes: number[];
        errorRates: number[];
      }
    >();
    for (const h of perHost) {
      const reg = h.region || 'GLOBAL';
      const r = regionMap.get(reg) || {
        region: reg,
        hostsTotal: 0,
        hostsOnline: 0,
        totalBytes: 0,
        rateBps: 0,
        activeConnections: 0,
        latencies: [],
        uptimes: [],
        errorRates: [],
      };
      r.hostsTotal++;
      if (h.online) r.hostsOnline++;
      r.totalBytes += h.totalBytes;
      r.rateBps += h.downloadRateBps + h.uploadRateBps;
      r.activeConnections += h.activeConnections;
      if (h.avgLatencyMs > 0) r.latencies.push(h.avgLatencyMs);
      r.uptimes.push(h.uptimePct);
      r.errorRates.push(h.errorRatePct);
      regionMap.set(reg, r);
    }
    const regionCross = Array.from(regionMap.values())
      .map((r) => ({
        region: r.region,
        hostsTotal: r.hostsTotal,
        hostsOnline: r.hostsOnline,
        totalBytes: r.totalBytes,
        rateBps: r.rateBps,
        activeConnections: r.activeConnections,
        avgLatencyMs:
          r.latencies.length > 0
            ? Math.round(r.latencies.reduce((a, b) => a + b, 0) / r.latencies.length)
            : 0,
        p95LatencyMs: percentile(r.latencies, 95),
        stabilityPct:
          r.uptimes.length > 0
            ? Math.round((r.uptimes.reduce((a, b) => a + b, 0) / r.uptimes.length) * 10) / 10
            : 100,
        errorRatePct:
          r.errorRates.length > 0
            ? Math.round((r.errorRates.reduce((a, b) => a + b, 0) / r.errorRates.length) * 10) / 10
            : 0,
      }))
      .sort((a, b) => b.totalBytes - a.totalBytes || b.hostsTotal - a.hostsTotal);

    // Cross-tab 2: Host x Health Dimension Matrix
    const hostHealthMatrix = perHost.map((h) => ({
      hostId: h.id,
      name: h.name,
      region: h.region,
      online: h.online,
      cells: [
        {
          metric: 'CPU',
          label: `${h.cpuPercent}%`,
          value: h.cpuPercent,
          level: !h.online
            ? 'crit'
            : h.cpuPercent >= 85
              ? 'crit'
              : h.cpuPercent >= 60
                ? 'warn'
                : 'good',
        },
        {
          metric: 'Mem',
          label: `${h.memPercent}%`,
          value: h.memPercent,
          level: !h.online
            ? 'crit'
            : h.memPercent >= 90
              ? 'crit'
              : h.memPercent >= 75
                ? 'warn'
                : 'good',
        },
        {
          metric: 'Disk',
          label: `${h.diskPercent}%`,
          value: h.diskPercent,
          level: !h.online
            ? 'crit'
            : h.diskPercent >= 88
              ? 'crit'
              : h.diskPercent >= 75
                ? 'warn'
                : 'good',
        },
        {
          metric: 'Uptime',
          label: `${h.uptimePct}%`,
          value: h.uptimePct,
          level: h.uptimePct < 95 ? 'crit' : h.uptimePct < 99 ? 'warn' : 'good',
        },
        {
          metric: 'Error',
          label: `${h.errorRatePct}%`,
          value: h.errorRatePct,
          level: h.errorRatePct >= 5 ? 'crit' : h.errorRatePct > 0 ? 'warn' : 'good',
        },
        {
          metric: 'RTT',
          label: h.avgLatencyMs > 0 ? `${h.avgLatencyMs}ms` : '—',
          value: h.avgLatencyMs,
          level: h.avgLatencyMs >= 260 ? 'crit' : h.avgLatencyMs >= 150 ? 'warn' : 'good',
        },
        {
          metric: 'TLS Cert',
          label: h.decoyCertDaysLeft !== null ? `${h.decoyCertDaysLeft}d` : 'N/A',
          value: h.decoyCertDaysLeft ?? 999,
          level:
            h.decoyCertDaysLeft === null
              ? 'neutral'
              : h.decoyCertDaysLeft <= 7
                ? 'crit'
                : h.decoyCertDaysLeft <= 20
                  ? 'warn'
                  : 'good',
        },
      ],
    }));

    const fleetTotalUp = perHost.reduce((s, h) => s + h.uploadBytes, 0);
    const fleetTotalDown = perHost.reduce((s, h) => s + h.downloadBytes, 0);
    const fleetUpRate = perHost.reduce((s, h) => s + h.uploadRateBps, 0);
    const fleetDownRate = perHost.reduce((s, h) => s + h.downloadRateBps, 0);
    const activeConnections = perHost.reduce((s, h) => s + h.activeConnections, 0);
    const overallUptimePct =
      totalChecks > 0
        ? Math.round(((totalChecks - failedChecks) / totalChecks) * 10000) / 100
        : perHost.length > 0
          ? Math.round((perHost.filter((h) => h.online).length / perHost.length) * 10000) / 100
          : 100;
    const probeErrorRatePct =
      totalChecks > 0 ? Math.round((failedChecks / totalChecks) * 10000) / 100 : 0;
    const subErrorRatePct =
      totalSubReqs > 0 ? Math.round((totalSubErrs / totalSubReqs) * 10000) / 100 : 0;

    return {
      ts: new Date().toISOString(),
      hours,
      summary: {
        totalBytes: fleetTotalUp + fleetTotalDown,
        totalUploadBytes: fleetTotalUp,
        totalDownloadBytes: fleetTotalDown,
        uploadRateBps: fleetUpRate,
        downloadRateBps: fleetDownRate,
        activeConnections,
        hostsOnline: perHost.filter((h) => h.online).length,
        hostsTotal: perHost.length,
        overallUptimePct,
        probeErrorRatePct,
        subErrorRatePct,
        p50LatencyMs: percentile(allLatencies, 50),
        p95LatencyMs: percentile(allLatencies, 95),
        checksTotal: totalChecks,
        checksFailed: failedChecks,
        subRequestsTotal: totalSubReqs,
        subRequestsError: totalSubErrs,
        subsActive: perUser.filter((u) => u.requestsWindow > 0 || u.totalBytes > 0).length,
        subsTotal: perUser.length,
      },
      siteSeries,
      perHost,
      perUser,
      crossStats: {
        regionCross,
        hostHealthMatrix,
        hourlyActivityHeatmap: heatGrid,
        formatShare: [
          { name: 'Clash / mihomo', value: totalClashPulls, color: 'accent' },
          { name: 'sing-box 1.14', value: totalSingboxPulls, color: 'good' },
          { name: 'Errors / Blocked', value: totalSubErrs, color: 'critical' },
        ],
      },
    };
  }
}
