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
            fleetUpTotal += host.lastStatus?.totalUploadBytes || 0;
            fleetDownTotal += host.lastStatus?.totalDownloadBytes || 0;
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

    // Per-user traffic accounting
    if (Array.isArray(payload.userTrafficDeltas)) {
      for (const delta of payload.userTrafficDeltas) {
        if (!delta.subId) continue;
        const up = Math.max(0, Number(delta.uploadBytes || 0));
        const down = Math.max(0, Number(delta.downloadBytes || 0));
        if (up === 0 && down === 0) continue;
        await this.ensureMonthlyReset(delta.subId);
        await this.subModel
          .updateOne(
            { _id: delta.subId },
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
}
