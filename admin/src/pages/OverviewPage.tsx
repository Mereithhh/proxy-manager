import { useCallback, useEffect, useState } from 'react';
import { Activity, Bell, Network, Radio, RefreshCw, Server, Users, Zap } from 'lucide-react';
import { api } from '../api/client';
import {
  PixelTopologyCanvas,
  type TopologyEdge,
  type TopologyNode,
} from '../components/PixelTopologyCanvas';
import { TrafficChart, type TrafficPoint } from '../components/TrafficChart';
import { formatBytes, formatRateBps, formatTimeShort, formatUptime } from '../utils/format';
import { useToast } from '../components/ToastContext';

interface OverviewData {
  ts: string;
  uptimeSec: number;
  counts: {
    hostsTotal: number;
    hostsOnline: number;
    nodesTotal: number;
    nodesEnabled: number;
    groupsTotal: number;
    templatesTotal: number;
    subsTotal: number;
    subsActive30d: number;
    subsSuspended: number;
  };
  fleet: {
    uploadRateBps: number;
    downloadRateBps: number;
    totalUploadBytes: number;
    totalDownloadBytes: number;
    activeConnections: number;
  };
  hosts: Array<{
    id: string;
    name: string;
    region: string;
    address: string;
    role: string;
    engine: string;
    enabled: boolean;
    hasController: boolean;
    lastStatus: {
      online?: boolean;
      checkedAt?: string;
      engineVersion?: string;
      activeConnections?: number;
      uploadRateBps?: number;
      downloadRateBps?: number;
      cpuPercent?: number;
      memUsedMb?: number;
      memTotalMb?: number;
    };
  }>;
  userQuotas: Array<{
    id: string;
    name: string;
    enabled: boolean;
    upload: number;
    download: number;
    used: number;
    limit: number;
    percent: number;
    overQuota: boolean;
    expired: boolean;
  }>;
  trafficSeries: TrafficPoint[];
  recentAccess: Array<{
    id: string;
    subName: string;
    format: string;
    clientIp: string;
    userAgent: string;
    statusCode: number;
    blockedReason: string;
    createdAt: string;
  }>;
}

interface TopologyData {
  ts: string;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  stats: {
    hostsTotal: number;
    hostsOnline: number;
    linesTotal: number;
    linesOnline: number;
    avgUptime24h: number;
    totalConnections: number;
    downloadRateBps: number;
    uploadRateBps: number;
  };
  autoOpsEvents: Array<{
    id: string;
    ts: string;
    level: 'good' | 'warn' | 'critical' | 'info';
    target: string;
    message: string;
  }>;
}

export function OverviewPage({
  liveTick,
  onNavigate,
}: {
  liveTick: number;
  onNavigate: (tab: string) => void;
}) {
  const { push } = useToast();
  const [data, setData] = useState<OverviewData | null>(null);
  const [topo, setTopo] = useState<TopologyData | null>(null);
  const [announcements, setAnnouncements] = useState<
    Array<{ _id: string; title: string; content: string; level: string; pinned: boolean }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ov, tp, anns] = await Promise.all([
        api.getOverview(),
        api.getTopology(),
        api.listAnnouncements(),
      ]);
      setData(ov);
      setTopo(tp);
      setAnnouncements(anns || []);
    } catch (err) {
      push(`Overview load failed: ${(err as Error).message}`, 'critical');
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load, liveTick]);

  const handleAutoOpsSync = async () => {
    setSyncing(true);
    try {
      const [probeRes, syncRes] = await Promise.all([
        api.probeAllHosts().catch(() => null),
        api.syncTopology(true),
      ]);
      void probeRes;
      await load();
      push(
        `Auto-Ops synced ${syncRes.checked ?? 0} lines (${syncRes.onlineCount ?? 0} online)`,
        (syncRes.offlineCount || 0) > 0 ? 'critical' : 'good',
      );
    } catch (err) {
      push(`Auto-Ops sync failed: ${(err as Error).message}`, 'critical');
    } finally {
      setSyncing(false);
    }
  };

  if (loading && !data) {
    return <div className="empty-box pixel">LOADING NODE MAP &amp; TELEMETRY...</div>;
  }
  if (!data) {
    return <div className="empty-box pixel">FAILED TO LOAD OVERVIEW</div>;
  }

  const pinnedNotice = announcements.find((a) => a.pinned) || announcements[0];

  return (
    <div>
      {/* Pinned Notice Ticker */}
      {pinnedNotice && (
        <div
          className={`notice-item ${pinnedNotice.level === 'release' ? 'release' : pinnedNotice.level === 'warning' ? 'warn' : ''}`}
          style={{
            marginBottom: 18,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <Bell size={14} />
          <span className="tag vip">
            {pinnedNotice.pinned ? 'NOTICE' : pinnedNotice.level.toUpperCase()}
          </span>
          <strong style={{ fontSize: 13.5 }}>{pinnedNotice.title}</strong>
          <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{pinnedNotice.content}</span>
          <button
            className="btn sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => onNavigate('lines')}
          >
            All Notices
          </button>
        </div>
      )}

      {/* KPI HUD */}
      <section className="sec">
        <div className="sec-head">
          <h2>Fleet Overview</h2>
          <span className="note">
            Uptime {formatUptime(data.uptimeSec)} · Updated {formatTimeShort(data.ts)}
          </span>
          <button className="btn primary sm" onClick={handleAutoOpsSync} disabled={syncing}>
            <Zap size={13} />
            {syncing ? 'Syncing...' : 'Auto-Ops Sync'}
          </button>
          <button className="btn sm" onClick={() => void load()}>
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>

        <div className="grid-12">
          <div className="card col-3">
            <div className="kpi-top">
              <div className="lbl">Nodes Online</div>
              <span className="kpi-icon">
                <Server size={15} />
              </span>
            </div>
            <div className="kpi-val">
              <span style={{ color: data.counts.hostsOnline > 0 ? 'var(--good)' : 'var(--ink)' }}>
                {data.counts.hostsOnline}
              </span>
              <span className="dim">/{data.counts.hostsTotal}</span>
            </div>
            <div className="kpi-sub">{data.fleet.activeConnections} active conns</div>
          </div>

          <div className="card col-3">
            <div className="kpi-top">
              <div className="lbl">24h Uptime</div>
              <span className="kpi-icon">
                <Radio size={15} />
              </span>
            </div>
            <div className="kpi-val" style={{ color: 'var(--good)' }}>
              {topo?.stats.avgUptime24h ?? 100}%
            </div>
            <div className="kpi-sub">
              {topo?.stats.linesOnline ?? 0}/{topo?.stats.linesTotal ?? 0} lines healthy
            </div>
          </div>

          <div className="card col-3">
            <div className="kpi-top">
              <div className="lbl">Active Subs</div>
              <span className="kpi-icon">
                <Users size={15} />
              </span>
            </div>
            <div className="kpi-val">
              {data.counts.subsTotal}
              <span className="dim" style={{ fontSize: 12 }}>
                {' '}
                ({data.counts.subsActive30d} ok)
              </span>
            </div>
            <div className="kpi-sub">{data.counts.subsSuspended} over quota / off</div>
          </div>

          <div className="card col-3">
            <div className="kpi-top">
              <div className="lbl">Live Speed</div>
              <span className="kpi-icon">
                <Activity size={15} />
              </span>
            </div>
            <div className="kpi-val" style={{ fontSize: 18 }}>
              ↓ {formatRateBps(data.fleet.downloadRateBps)}
            </div>
            <div className="kpi-sub">
              ↑ {formatRateBps(data.fleet.uploadRateBps)} ·{' '}
              {formatBytes(data.fleet.totalUploadBytes + data.fleet.totalDownloadBytes)}
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Live Node Topology Map */}
      <section className="sec">
        <div className="sec-head">
          <h2>Live Node Topology</h2>
          <span className="note">
            Click any node to inspect live CPU, latency &amp; 30-day Uptime
          </span>
          <button className="btn sm" onClick={() => onNavigate('hosts')}>
            <Network size={13} />
            Hosts &amp; API
          </button>
        </div>

        <div className="card">
          {topo && topo.nodes.length > 0 ? (
            <PixelTopologyCanvas
              nodes={topo.nodes}
              edges={topo.edges}
              onSelectHost={() => onNavigate('hosts')}
            />
          ) : (
            <div className="empty-box">
              No nodes mapped yet — add a host or click Auto-Ops Sync.
            </div>
          )}
        </div>
      </section>

      {/* Live Throughput & Auto-Ops Feed */}
      <section className="sec">
        <div className="grid-12">
          <div className="card col-7">
            <div className="card-head">
              <h3>Fleet Throughput (24h)</h3>
              <span className="sub">Bytes/sec · P97 cap</span>
            </div>
            <TrafficChart points={data.trafficSeries} />
          </div>

          <div className="card col-5">
            <div className="card-head">
              <h3>Auto-Ops Feed</h3>
              <span className="sub">Automated health &amp; discovery</span>
              <div className="tools">
                <button className="btn sm" onClick={() => onNavigate('lines')}>
                  Lines
                </button>
              </div>
            </div>
            {topo && topo.autoOpsEvents.length > 0 ? (
              <div style={{ maxHeight: 245, overflowY: 'auto' }}>
                {topo.autoOpsEvents.map((ev) => (
                  <div key={ev.id} className="chg">
                    <div className="when">{formatTimeShort(ev.ts)}</div>
                    <div className="rail-line">
                      <i className={ev.level === 'critical' ? 'err' : ''} />
                    </div>
                    <div className="body">
                      <div
                        style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        <span
                          className={`tag ${
                            ev.level === 'good'
                              ? 'good'
                              : ev.level === 'critical'
                                ? 'critical'
                                : ev.level === 'warn'
                                  ? 'warn'
                                  : 'accent'
                          }`}
                        >
                          {ev.target}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, marginTop: 3 }}>{ev.message}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-box" style={{ padding: 20 }}>
                Auto-Ops standing by — click <strong>Auto-Ops Sync</strong> to probe all linked
                hosts &amp; lines.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* User Quotas & Recent Activity */}
      <section className="sec">
        <div className="grid-12">
          <div className="card col-6">
            <div className="card-head">
              <h3>User Quota Utilization</h3>
              <span className="sub">Top {Math.min(10, data.userQuotas.length)} users</span>
              <div className="tools">
                <button className="btn sm" onClick={() => onNavigate('plans')}>
                  Plans
                </button>
                <button className="btn sm" onClick={() => onNavigate('subscriptions')}>
                  All Subs
                </button>
              </div>
            </div>
            {data.userQuotas.length === 0 ? (
              <div className="empty-box">No subscriptions configured yet</div>
            ) : (
              <div>
                <div className="caphead">
                  <div>User</div>
                  <div>Status</div>
                  <div>Usage</div>
                  <div className="num">Used / Cap</div>
                </div>
                {data.userQuotas.slice(0, 10).map((u) => {
                  const fillColor =
                    u.overQuota || u.percent >= 95
                      ? 'var(--critical)'
                      : u.percent >= 80
                        ? 'var(--warn)'
                        : 'var(--good)';
                  const barPct = u.limit > 0 ? Math.min(100, u.percent) : 0;
                  return (
                    <div key={u.id} className="cap">
                      <div className="who" title={u.name}>
                        {u.name}
                      </div>
                      <div>
                        {!u.enabled ? (
                          <span className="tag critical">OFF</span>
                        ) : u.expired ? (
                          <span className="tag critical">EXP</span>
                        ) : u.overQuota ? (
                          <span className="tag critical">OVER</span>
                        ) : (
                          <span className="tag good">OK</span>
                        )}
                      </div>
                      <div className="track">
                        {u.limit > 0 ? (
                          <>
                            <div
                              className="fill"
                              style={{ width: `${barPct}%`, backgroundColor: fillColor }}
                            />
                            {u.overQuota && <div className="over" />}
                          </>
                        ) : (
                          <div
                            className="pixel"
                            style={{ fontSize: 8.5, color: 'var(--ink-3)', paddingLeft: 4 }}
                          >
                            UNLIMITED
                          </div>
                        )}
                      </div>
                      <div className="num">
                        <strong style={{ color: 'var(--ink)' }}>{formatBytes(u.used)}</strong> /{' '}
                        {u.limit > 0 ? formatBytes(u.limit) : '∞'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card col-6">
            <div className="card-head">
              <h3>Recent Subscription Fetches</h3>
              <span className="sub">Latest {data.recentAccess.length} requests</span>
            </div>
            {data.recentAccess.length === 0 ? (
              <div className="empty-box">No subscription downloads recorded yet</div>
            ) : (
              <div style={{ maxHeight: 340, overflowY: 'auto' }}>
                {data.recentAccess.slice(0, 16).map((ev) => (
                  <div key={ev.id} className="chg">
                    <div className="when">{formatTimeShort(ev.createdAt)}</div>
                    <div className="rail-line">
                      <i className={ev.statusCode >= 400 ? 'err' : ''} />
                    </div>
                    <div className="body">
                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
                      >
                        <strong style={{ color: 'var(--ink)' }}>{ev.subName}</strong>
                        <span className="tag">{ev.format}</span>
                        <span className={`tag ${ev.statusCode >= 400 ? 'critical' : 'good'}`}>
                          {ev.statusCode}
                        </span>
                        {ev.blockedReason && (
                          <span className="tag critical">{ev.blockedReason}</span>
                        )}
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 11,
                          color: 'var(--ink-3)',
                          marginTop: 3,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ev.clientIp || '·'} · {ev.userAgent || 'Unknown client'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
