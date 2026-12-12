import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Download,
  Globe,
  RefreshCw,
  Server,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { formatBytes, formatRateBps, formatTimeShort } from '../utils/format';

interface AnalyticsSummary {
  totalBytes: number;
  totalUploadBytes: number;
  totalDownloadBytes: number;
  uploadRateBps: number;
  downloadRateBps: number;
  activeConnections: number;
  hostsOnline: number;
  hostsTotal: number;
  overallUptimePct: number;
  probeErrorRatePct: number;
  subErrorRatePct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  checksTotal: number;
  checksFailed: number;
  subRequestsTotal: number;
  subRequestsError: number;
  subsActive: number;
  subsTotal: number;
}

interface SeriesPoint {
  ts: string;
  label: string;
  downloadRateBps: number;
  uploadRateBps: number;
  activeConnections: number;
  totalBytes: number;
  uptimePct: number;
  errorRatePct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  subRequests: number;
  subErrors: number;
}

interface HostMetric {
  id: string;
  name: string;
  region: string;
  role: string;
  engine: string;
  online: boolean;
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  uploadRateBps: number;
  downloadRateBps: number;
  activeConnections: number;
  cpuPercent: number;
  memPercent: number;
  diskPercent: number;
  decoyCertDaysLeft: number | null;
  realmActive: boolean;
  uptimePct: number;
  errorRatePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  checksTotal: number;
  checksFailed: number;
  sparkline: number[];
}

interface UserMetric {
  id: string;
  name: string;
  enabled: boolean;
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  limitBytes: number;
  quotaPct: number;
  requestsTotal: number;
  requestsWindow: number;
  requestsSuccess: number;
  requestsError: number;
  errorRatePct: number;
  clashPulls: number;
  singboxPulls: number;
  lastAccessedAt: string | null;
  lastClientUa: string;
  lastClientIp: string;
}

interface RegionCrossRow {
  region: string;
  hostsTotal: number;
  hostsOnline: number;
  totalBytes: number;
  rateBps: number;
  activeConnections: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  stabilityPct: number;
  errorRatePct: number;
}

interface HealthMatrixRow {
  hostId: string;
  name: string;
  region: string;
  online: boolean;
  cells: Array<{ metric: string; label: string; value: number; level: string }>;
}

interface AnalyticsData {
  ts: string;
  hours: number;
  summary: AnalyticsSummary;
  siteSeries: SeriesPoint[];
  perHost: HostMetric[];
  perUser: UserMetric[];
  crossStats: {
    regionCross: RegionCrossRow[];
    hostHealthMatrix: HealthMatrixRow[];
    hourlyActivityHeatmap: Array<Array<{ ok: number; err: number }>>;
    formatShare: Array<{ name: string; value: number; color: string }>;
  };
}

const WINDOWS = [
  { label: '1H', hours: 1 },
  { label: '24H', hours: 24 },
  { label: '7D', hours: 168 },
  { label: '30D', hours: 720 },
] as const;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PALETTE = ['#ff6b57', '#2f9e66', '#3b82f6', '#a855f7', '#f59e0b', '#06b6d4', '#ec4899'];

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const cx = (prev.x + curr.x) / 2;
    d += ` C ${cx.toFixed(1)} ${prev.y.toFixed(1)}, ${cx.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }
  return d;
}

function formatAxisRate(bps: number): string {
  if (bps <= 0) return '0 B/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(bps >= 100 * 1024 ? 0 : 1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatLocalTick(iso: string, hours: number): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours <= 24) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}h`;
}

function MiniSparkline({ values, color }: { values: number[]; color: string }) {
  const data = values.length >= 2 ? values : [0, 0];
  const max = Math.max(1, ...data);
  const w = 78;
  const h = 24;
  const pts = data.map((v, i) => ({
    x: (i / (data.length - 1)) * (w - 4) + 2,
    y: h - 3 - (v / max) * (h - 6),
  }));
  const line = buildSmoothPath(pts);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function DonutCard({
  title,
  subtitle,
  slices,
  centerLabel,
  centerValue,
  formatVal,
}: {
  title: string;
  subtitle: string;
  slices: Array<{ name: string; value: number; color: string }>;
  centerLabel: string;
  centerValue: string;
  formatVal: (v: number) => string;
}) {
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  const r = 52;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="card col-6">
      <div className="card-head">
        <div>
          <h3>{title}</h3>
          <div className="sub">{subtitle}</div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', width: 140, height: 140, flexShrink: 0 }}>
          <svg width="140" height="140" viewBox="0 0 140 140">
            <circle cx="70" cy="70" r={r} fill="none" stroke="var(--border)" strokeWidth="16" />
            {total > 0 &&
              slices.map((s) => {
                const frac = Math.max(0, s.value) / total;
                const dash = frac * circ;
                const el = (
                  <circle
                    key={s.name}
                    cx="70"
                    cy="70"
                    r={r}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="16"
                    strokeDasharray={`${dash} ${circ - dash}`}
                    strokeDashoffset={-offset}
                    transform="rotate(-90 70 70)"
                    strokeLinecap="butt"
                  />
                );
                offset += dash;
                return el;
              })}
          </svg>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <div className="mono" style={{ fontWeight: 700, fontSize: 15 }}>
              {centerValue}
            </div>
            <div className="dim" style={{ fontSize: 10.5 }}>
              {centerLabel}
            </div>
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 160, display: 'grid', gap: 8 }}>
          {slices.length === 0 || total === 0 ? (
            <div className="dim" style={{ fontSize: 12.5 }}>
              Collecting live traffic samples…
            </div>
          ) : (
            slices.map((s) => {
              const pct = total > 0 ? Math.round((s.value / total) * 1000) / 10 : 0;
              return (
                <div
                  key={s.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    fontSize: 12.5,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 3,
                        background: s.color,
                        display: 'inline-block',
                      }}
                    />
                    <span>{s.name}</span>
                  </span>
                  <span className="mono dim">
                    {formatVal(s.value)} · <strong style={{ color: 'var(--ink)' }}>{pct}%</strong>
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function AnalyticsPage({ liveTick }: { liveTick: number }) {
  const [hours, setHours] = useState(1);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [stabHoverIdx, setStabHoverIdx] = useState<number | null>(null);
  const [stabMode, setStabMode] = useState<'stability' | 'latency'>('stability');
  const [hostSort, setHostSort] = useState<'traffic' | 'rate' | 'latency' | 'error'>('traffic');
  const [userSort, setUserSort] = useState<'traffic' | 'pulls' | 'error'>('traffic');
  const [crossTab, setCrossTab] = useState<'health' | 'region' | 'userFormat'>('health');

  const load = useCallback(async () => {
    try {
      const res = await api.getAnalytics(hours);
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [hours]);

  useEffect(() => {
    void load();
  }, [load, liveTick]);

  const sortedHosts = useMemo(() => {
    const list = [...(data?.perHost || [])];
    if (hostSort === 'rate') {
      list.sort(
        (a, b) => b.downloadRateBps + b.uploadRateBps - (a.downloadRateBps + a.uploadRateBps),
      );
    } else if (hostSort === 'latency') {
      list.sort((a, b) => b.p95LatencyMs - a.p95LatencyMs);
    } else if (hostSort === 'error') {
      list.sort((a, b) => b.errorRatePct - a.errorRatePct || a.uptimePct - b.uptimePct);
    } else {
      list.sort((a, b) => b.totalBytes - a.totalBytes || b.activeConnections - a.activeConnections);
    }
    return list;
  }, [data, hostSort]);

  const sortedUsers = useMemo(() => {
    const list = [...(data?.perUser || [])];
    if (userSort === 'pulls') {
      list.sort((a, b) => b.requestsTotal - a.requestsTotal);
    } else if (userSort === 'error') {
      list.sort((a, b) => b.errorRatePct - a.errorRatePct || b.requestsError - a.requestsError);
    } else {
      list.sort((a, b) => b.totalBytes - a.totalBytes || b.requestsTotal - a.requestsTotal);
    }
    return list;
  }, [data, userSort]);

  const exportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proxy-analytics-${hours}h-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !data) {
    return (
      <div className="card" style={{ padding: 40, textAlign: 'center' }}>
        <div className="dim">Loading fleet telemetry & cross-analytics…</div>
      </div>
    );
  }
  if (!data) return null;

  const s = data.summary;
  const series = data.siteSeries || [];

  // Chart 1 geometry (Site Throughput + Connections)
  const W = 760;
  const H = 224;
  const padL = 78;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxRate = Math.max(
    1024,
    ...series.map((p) => Math.max(p.downloadRateBps, p.uploadRateBps)),
  );
  const maxConns = Math.max(1, ...series.map((p) => p.activeConnections));

  const xOf = (i: number) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
  const yRate = (v: number) => padT + plotH - (v / maxRate) * plotH;
  const yConn = (v: number) => padT + plotH - (v / maxConns) * plotH;

  const downPts = series.map((p, i) => ({ x: xOf(i), y: yRate(p.downloadRateBps) }));
  const upPts = series.map((p, i) => ({ x: xOf(i), y: yRate(p.uploadRateBps) }));
  const connPts = series.map((p, i) => ({ x: xOf(i), y: yConn(p.activeConnections) }));

  const downPath = buildSmoothPath(downPts);
  const upPath = buildSmoothPath(upPts);
  const connPath = buildSmoothPath(connPts);
  const downArea =
    downPts.length > 0
      ? `${downPath} L ${downPts[downPts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${downPts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';
  const upArea =
    upPts.length > 0
      ? `${upPath} L ${upPts[upPts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${upPts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  // Chart 2 geometry (Stability & Error % vs Latency P50/P95)
  const maxLat = Math.max(50, ...series.map((p) => Math.max(p.p95LatencyMs, p.p50LatencyMs)));
  const yLat = (v: number) => padT + plotH - (v / maxLat) * plotH;
  const yPct = (v: number) => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const uptimePts = series.map((p, i) => ({ x: xOf(i), y: yPct(p.uptimePct) }));
  const p50Pts = series.map((p, i) => ({ x: xOf(i), y: yLat(p.p50LatencyMs) }));
  const p95Pts = series.map((p, i) => ({ x: xOf(i), y: yLat(p.p95LatencyMs) }));

  const regionSlices = data.crossStats.regionCross.map((r, i) => ({
    name: `${r.region} (${r.hostsOnline}/${r.hostsTotal})`,
    value: r.totalBytes > 0 ? r.totalBytes : r.hostsOnline,
    color: PALETTE[i % PALETTE.length],
  }));
  const regionHasBytes = data.crossStats.regionCross.some((r) => r.totalBytes > 0);

  const formatSlices = data.crossStats.formatShare.map((f) => ({
    name: f.name,
    value: f.value,
    color: f.color === 'good' ? '#2f9e66' : f.color === 'critical' ? '#e5484d' : '#ff6b57',
  }));

  const maxHostBytes = Math.max(1, ...sortedHosts.map((h) => h.totalBytes));
  const maxUserMetric = Math.max(
    1,
    ...sortedUsers.map((u) => (u.totalBytes > 0 ? u.totalBytes : u.requestsTotal)),
  );
  const anyUserBytes = sortedUsers.some((u) => u.totalBytes > 0);

  // Max activity cell for 7x24 heatmap
  const heatCells = data.crossStats.hourlyActivityHeatmap || [];
  const maxHeat = Math.max(1, ...heatCells.flatMap((row) => row.map((c) => c.ok + c.err)));

  const levelBg = (lvl: string) => {
    if (lvl === 'crit') return 'rgba(229, 72, 77, 0.16)';
    if (lvl === 'warn') return 'rgba(217, 119, 6, 0.16)';
    if (lvl === 'good') return 'rgba(47, 158, 102, 0.15)';
    return 'var(--surface-2)';
  };
  const levelColor = (lvl: string) => {
    if (lvl === 'crit') return 'var(--critical)';
    if (lvl === 'warn') return 'var(--warn)';
    if (lvl === 'good') return 'var(--good)';
    return 'var(--ink-3)';
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {/* Header Control Bar */}
      <div
        className="card"
        style={{
          padding: '14px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BarChart3 size={18} style={{ color: 'var(--accent)' }} />
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Fleet Analytics & Cross-Telemetry</div>
            <div className="dim" style={{ fontSize: 12 }}>
              Site throughput, per-host & per-user traffic, error rates, stability &
              multi-dimensional matrices
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'inline-flex',
              background: 'var(--recessed)',
              padding: 3,
              borderRadius: 10,
              border: '1px solid var(--border)',
              gap: 2,
            }}
          >
            {WINDOWS.map((w) => (
              <button
                key={w.hours}
                className={`btn sm ${hours === w.hours ? 'primary' : ''}`}
                style={{
                  border: 'none',
                  padding: '5px 10px',
                  background: hours === w.hours ? undefined : 'transparent',
                }}
                onClick={() => setHours(w.hours)}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button className="btn sm" onClick={() => void load()}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button className="btn sm" onClick={exportJson}>
            <Download size={13} /> Export JSON
          </button>
        </div>
      </div>

      {/* 6 Hero KPI Strip (Arc Grid-12 Cards) */}
      <div className="grid-12">
        <div className="card col-4">
          <div className="kpi-top">
            <span>Site Total Traffic</span>
            <span className="kpi-icon">
              <Activity size={14} />
            </span>
          </div>
          <div className="kpi-val">{formatBytes(s.totalBytes)}</div>
          <div className="kpi-sub">
            ↓ {formatBytes(s.totalDownloadBytes)} · ↑ {formatBytes(s.totalUploadBytes)}
          </div>
        </div>
        <div className="card col-4">
          <div className="kpi-top">
            <span>Live Throughput</span>
            <span className="kpi-icon">
              <Globe size={14} />
            </span>
          </div>
          <div className="kpi-val">{formatRateBps(s.downloadRateBps + s.uploadRateBps)}</div>
          <div className="kpi-sub">
            {s.activeConnections} active conns · {s.hostsOnline}/{s.hostsTotal} hosts online
          </div>
        </div>
        <div className="card col-4">
          <div className="kpi-top">
            <span>Fleet Stability</span>
            <span className="kpi-icon">
              <ShieldCheck size={14} />
            </span>
          </div>
          <div
            className="kpi-val"
            style={{
              color:
                s.overallUptimePct >= 99
                  ? 'var(--good)'
                  : s.overallUptimePct >= 95
                    ? 'var(--warn)'
                    : 'var(--critical)',
            }}
          >
            {s.overallUptimePct.toFixed(2)}%
          </div>
          <div className="kpi-sub">
            {s.checksTotal - s.checksFailed}/{s.checksTotal} probes passed
          </div>
        </div>
        <div className="card col-4">
          <div className="kpi-top">
            <span>Error Rate</span>
            <span className="kpi-icon">
              <AlertTriangle size={14} />
            </span>
          </div>
          <div
            className="kpi-val"
            style={{
              color:
                s.probeErrorRatePct > 5 || s.subErrorRatePct > 5
                  ? 'var(--critical)'
                  : s.probeErrorRatePct > 0 || s.subErrorRatePct > 0
                    ? 'var(--warn)'
                    : 'var(--good)',
            }}
          >
            {s.probeErrorRatePct.toFixed(2)}%
          </div>
          <div className="kpi-sub">Probe err · Sub err {s.subErrorRatePct.toFixed(1)}%</div>
        </div>
        <div className="card col-4">
          <div className="kpi-top">
            <span>Latency P50 / P95</span>
            <span className="kpi-icon">
              <Server size={14} />
            </span>
          </div>
          <div className="kpi-val">
            {s.p50LatencyMs}
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)' }}>
              {' '}
              / {s.p95LatencyMs}ms
            </span>
          </div>
          <div className="kpi-sub">Across {s.hostsTotal} managed nodes</div>
        </div>
        <div className="card col-4">
          <div className="kpi-top">
            <span>Subscription Pulls</span>
            <span className="kpi-icon">
              <Users size={14} />
            </span>
          </div>
          <div className="kpi-val">{s.subRequestsTotal}</div>
          <div className="kpi-sub">
            {s.subsActive}/{s.subsTotal} active · {s.subRequestsError} blocked
          </div>
        </div>
      </div>

      {/* Main Charts Row: Site Throughput + Stability/Latency */}
      <div className="grid-12">
        {/* Chart 1: Site Throughput & Connections */}
        <div className="card col-6">
          <div className="card-head">
            <div>
              <h3>Site Throughput & Active Connections</h3>
              <div className="sub">
                ↓ Download (coral) · ↑ Upload (emerald) · Connections (dashed)
              </div>
            </div>
            {hoverIdx !== null && series[hoverIdx] && (
              <span className="tag accent mono">
                {formatLocalTick(series[hoverIdx].ts, hours)} · ↓
                {formatRateBps(series[hoverIdx].downloadRateBps)} · ↑
                {formatRateBps(series[hoverIdx].uploadRateBps)} ·{' '}
                {series[hoverIdx].activeConnections}c
              </span>
            )}
          </div>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: '100%', height: 'auto', display: 'block' }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="pmDownGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ff6b57" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#ff6b57" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id="pmUpGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2f9e66" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#2f9e66" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + plotH * (1 - frac);
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--ink-3)"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatAxisRate(maxRate * frac)}
                  </text>
                </g>
              );
            })}
            {downArea && <path d={downArea} fill="url(#pmDownGrad)" />}
            {upArea && <path d={upArea} fill="url(#pmUpGrad)" />}
            {downPath && (
              <path
                d={downPath}
                fill="none"
                stroke="#ff6b57"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            )}
            {upPath && (
              <path d={upPath} fill="none" stroke="#2f9e66" strokeWidth="2" strokeLinecap="round" />
            )}
            {connPath && (
              <path
                d={connPath}
                fill="none"
                stroke="#3b82f6"
                strokeWidth="1.4"
                strokeDasharray="4 4"
                opacity="0.8"
              />
            )}
            {hoverIdx !== null && series[hoverIdx] && (
              <g>
                <line
                  x1={xOf(hoverIdx)}
                  x2={xOf(hoverIdx)}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="var(--accent)"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={xOf(hoverIdx)}
                  cy={yRate(series[hoverIdx].downloadRateBps)}
                  r="4.5"
                  fill="#ff6b57"
                  stroke="#fff"
                  strokeWidth="1.8"
                />
                <circle
                  cx={xOf(hoverIdx)}
                  cy={yRate(series[hoverIdx].uploadRateBps)}
                  r="4"
                  fill="#2f9e66"
                  stroke="#fff"
                  strokeWidth="1.8"
                />
              </g>
            )}
            {series.map((p, i) => {
              const showLabel =
                i === 0 ||
                i === series.length - 1 ||
                i % Math.max(1, Math.floor(series.length / 5)) === 0;
              return (
                <g key={p.ts}>
                  {showLabel && (
                    <text
                      x={xOf(i)}
                      y={H - 8}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--ink-3)"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatLocalTick(p.ts, hours)}
                    </text>
                  )}
                  <rect
                    x={xOf(i) - plotW / Math.max(2, series.length * 2)}
                    y={padT}
                    width={plotW / Math.max(1, series.length)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(i)}
                  />
                </g>
              );
            })}
          </svg>
        </div>

        {/* Chart 2: Stability & Error Rate / P50-P95 Latency */}
        <div className="card col-6">
          <div className="card-head">
            <div>
              <h3>
                {stabMode === 'stability'
                  ? 'Stability (Uptime %) & Error Rate'
                  : 'Latency Trend (P50 / P95 ms)'}
              </h3>
              <div className="sub">
                {stabMode === 'stability'
                  ? 'Green curve = Uptime % · Red bars = Probe Error %'
                  : 'Coral = P95 tail latency · Blue = P50 median latency'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className={`btn sm ${stabMode === 'stability' ? 'primary' : ''}`}
                onClick={() => setStabMode('stability')}
              >
                Stability / Err
              </button>
              <button
                className={`btn sm ${stabMode === 'latency' ? 'primary' : ''}`}
                onClick={() => setStabMode('latency')}
              >
                P50 / P95 RTT
              </button>
            </div>
          </div>
          {stabHoverIdx !== null && series[stabHoverIdx] && (
            <div style={{ marginBottom: 6 }}>
              <span className="tag mono">
                {formatLocalTick(series[stabHoverIdx].ts, hours)} · Uptime{' '}
                {series[stabHoverIdx].uptimePct}% · Err {series[stabHoverIdx].errorRatePct}% · P50{' '}
                {series[stabHoverIdx].p50LatencyMs}ms · P95 {series[stabHoverIdx].p95LatencyMs}ms
              </span>
            </div>
          )}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: '100%', height: 'auto', display: 'block' }}
            onMouseLeave={() => setStabHoverIdx(null)}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + plotH * (1 - frac);
              const lbl =
                stabMode === 'stability'
                  ? `${Math.round(frac * 100)}%`
                  : `${Math.round(maxLat * frac)}ms`;
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--ink-3)"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {lbl}
                  </text>
                </g>
              );
            })}
            {stabMode === 'stability' ? (
              <>
                {series.map((p, i) => {
                  const bh = (p.errorRatePct / 100) * plotH;
                  if (bh <= 0.5) return null;
                  const bw = Math.max(6, (plotW / Math.max(1, series.length)) * 0.45);
                  return (
                    <rect
                      key={`err-${p.ts}`}
                      x={xOf(i) - bw / 2}
                      y={padT + plotH - bh}
                      width={bw}
                      height={bh}
                      rx="3"
                      fill="rgba(229, 72, 77, 0.55)"
                    />
                  );
                })}
                <path
                  d={buildSmoothPath(uptimePts)}
                  fill="none"
                  stroke="#2f9e66"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <>
                <path
                  d={buildSmoothPath(p95Pts)}
                  fill="none"
                  stroke="#ff6b57"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <path
                  d={buildSmoothPath(p50Pts)}
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </>
            )}
            {stabHoverIdx !== null && series[stabHoverIdx] && (
              <line
                x1={xOf(stabHoverIdx)}
                x2={xOf(stabHoverIdx)}
                y1={padT}
                y2={padT + plotH}
                stroke="var(--accent)"
                strokeDasharray="3 3"
              />
            )}
            {series.map((p, i) => {
              const showLabel =
                i === 0 ||
                i === series.length - 1 ||
                i % Math.max(1, Math.floor(series.length / 5)) === 0;
              return (
                <g key={`s-${p.ts}`}>
                  {showLabel && (
                    <text
                      x={xOf(i)}
                      y={H - 8}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--ink-3)"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatLocalTick(p.ts, hours)}
                    </text>
                  )}
                  <rect
                    x={xOf(i) - plotW / Math.max(2, series.length * 2)}
                    y={padT}
                    width={plotW / Math.max(1, series.length)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setStabHoverIdx(i)}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Donut Breakdown Pair */}
      <div className="grid-12">
        <DonutCard
          title="Traffic Share by Region"
          subtitle={
            regionHasBytes
              ? 'Cumulative host volume by region'
              : 'Online node distribution by region'
          }
          slices={regionSlices}
          centerLabel={regionHasBytes ? 'Total Volume' : 'Online Hosts'}
          centerValue={
            regionHasBytes ? formatBytes(s.totalBytes) : `${s.hostsOnline}/${s.hostsTotal}`
          }
          formatVal={(v) => (regionHasBytes ? formatBytes(v) : `${v} hosts`)}
        />
        <DonutCard
          title="Client Format & Error Mix"
          subtitle={`Subscription pulls in last ${hours}h window`}
          slices={formatSlices}
          centerLabel="Total Pulls"
          centerValue={String(s.subRequestsTotal)}
          formatVal={(v) => `${v} req`}
        />
      </div>

      {/* Per-Node Traffic & Stability Leaderboard */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Per-Node Traffic, Sparkline & Stability</h3>
            <div className="sub">
              Upload (emerald) + Download (coral) stacked volume, live throughput, error rate & P95
              latency
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['traffic', 'rate', 'latency', 'error'] as const).map((k) => (
              <button
                key={k}
                className={`btn sm ${hostSort === k ? 'primary' : ''}`}
                onClick={() => setHostSort(k)}
              >
                Sort: {k}
              </button>
            ))}
          </div>
        </div>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Node</th>
                <th>Traffic Volume (↓ / ↑)</th>
                <th>Trend</th>
                <th>Live Rate</th>
                <th>Conns</th>
                <th>Stability</th>
                <th>Error %</th>
                <th>Avg / P95 RTT</th>
                <th>TLS Cert</th>
              </tr>
            </thead>
            <tbody>
              {sortedHosts.map((h) => {
                const downPct = (h.downloadBytes / maxHostBytes) * 100;
                const upPct = (h.uploadBytes / maxHostBytes) * 100;
                return (
                  <tr key={h.id}>
                    <td style={{ whiteSpace: 'nowrap', paddingRight: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className={`dot ${h.online ? 'good' : 'critical'}`} />
                        <div>
                          <div style={{ fontWeight: 600 }}>{h.name}</div>
                          <div className="dim mono" style={{ fontSize: 11 }}>
                            {h.region} · {h.engine}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ minWidth: 205, whiteSpace: 'nowrap' }}>
                      <div className="mono" style={{ fontSize: 12, marginBottom: 4 }}>
                        <strong>{formatBytes(h.totalBytes)}</strong>{' '}
                        <span className="dim">
                          (↓{formatBytes(h.downloadBytes)} / ↑{formatBytes(h.uploadBytes)})
                        </span>
                      </div>
                      <div
                        style={{
                          height: 7,
                          borderRadius: 4,
                          background: 'var(--recessed)',
                          overflow: 'hidden',
                          display: 'flex',
                        }}
                      >
                        <div
                          style={{ width: `${Math.min(100, downPct)}%`, background: '#ff6b57' }}
                        />
                        <div style={{ width: `${Math.min(100, upPct)}%`, background: '#2f9e66' }} />
                      </div>
                    </td>
                    <td>
                      <MiniSparkline
                        values={h.sparkline}
                        color={h.online ? '#ff6b57' : '#e5484d'}
                      />
                    </td>
                    <td className="mono" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                      ↓ {formatRateBps(h.downloadRateBps)}
                      <div className="dim">↑ {formatRateBps(h.uploadRateBps)}</div>
                    </td>
                    <td className="mono">{h.activeConnections}</td>
                    <td className="mono">
                      <span
                        className={`tag ${h.uptimePct >= 99 ? 'good' : h.uptimePct >= 95 ? 'warn' : 'critical'}`}
                      >
                        {h.uptimePct}%
                      </span>
                    </td>
                    <td
                      className="mono"
                      style={{ color: h.errorRatePct > 0 ? 'var(--critical)' : 'var(--good)' }}
                    >
                      {h.errorRatePct}%
                    </td>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {h.avgLatencyMs > 0 ? `${h.avgLatencyMs} / ${h.p95LatencyMs}ms` : '—'}
                    </td>
                    <td className="mono">
                      {h.decoyCertDaysLeft !== null ? (
                        <span className={`tag ${h.decoyCertDaysLeft <= 14 ? 'warn' : 'good'}`}>
                          {h.decoyCertDaysLeft}d
                        </span>
                      ) : (
                        <span className="dim">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-User Traffic, Quotas & Request Errors */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Per-User Traffic, Quota Waterline & Subscription Pulls</h3>
            <div className="sub">
              Individual subscription usage, format distribution (Clash vs sing-box), and
              blocked/error ratio
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['traffic', 'pulls', 'error'] as const).map((k) => (
              <button
                key={k}
                className={`btn sm ${userSort === k ? 'primary' : ''}`}
                onClick={() => setUserSort(k)}
              >
                Sort: {k}
              </button>
            ))}
          </div>
        </div>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Subscription / User</th>
                <th>{anyUserBytes ? 'Traffic & Quota' : 'Pull Volume'}</th>
                <th>Clash / sing-box</th>
                <th>Requests ({hours}h / Total)</th>
                <th>Error Rate</th>
                <th>Last Seen</th>
              </tr>
            </thead>
            <tbody>
              {sortedUsers.map((u) => {
                const barVal = anyUserBytes ? u.totalBytes : u.requestsTotal;
                const barPct = Math.min(100, (barVal / maxUserMetric) * 100);
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className={`dot ${u.enabled ? 'good' : 'critical'}`} />
                        <div>
                          <div style={{ fontWeight: 600 }}>{u.name}</div>
                          <div className="dim mono" style={{ fontSize: 11 }}>
                            {u.lastClientIp || 'No recent pull'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ minWidth: 190 }}>
                      <div className="mono" style={{ fontSize: 12, marginBottom: 4 }}>
                        {u.totalBytes > 0 ? (
                          <>
                            <strong>{formatBytes(u.totalBytes)}</strong>
                            {u.limitBytes > 0 && (
                              <span className="dim">
                                {' '}
                                / {formatBytes(u.limitBytes)} ({u.quotaPct}%)
                              </span>
                            )}
                          </>
                        ) : (
                          <span>
                            <strong>{u.requestsTotal}</strong>{' '}
                            <span className="dim">total pulls</span>
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          height: 6,
                          borderRadius: 4,
                          background: 'var(--recessed)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${u.limitBytes > 0 ? Math.min(100, u.quotaPct) : barPct}%`,
                            height: '100%',
                            background:
                              u.quotaPct >= 90
                                ? '#e5484d'
                                : u.quotaPct >= 70
                                  ? '#d97706'
                                  : 'linear-gradient(90deg, #ff7e5f, #feb47b)',
                          }}
                        />
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      <span className="tag accent">Clash {u.clashPulls}</span>{' '}
                      <span className="tag good">SB {u.singboxPulls}</span>
                    </td>
                    <td className="mono">
                      {u.requestsWindow} <span className="dim">/ {u.requestsTotal}</span>
                    </td>
                    <td
                      className="mono"
                      style={{ color: u.errorRatePct > 0 ? 'var(--critical)' : 'var(--good)' }}
                    >
                      {u.errorRatePct}%
                    </td>
                    <td className="dim mono" style={{ fontSize: 12 }}>
                      {u.lastAccessedAt ? formatTimeShort(u.lastAccessedAt) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cross-Tabulation Studio + 7x24 Activity Heatmap */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Cross-Tabulation Studio (Multi-Dimensional Matrices)</h3>
            <div className="sub">
              Correlate hosts × health dimensions, regions × latency/stability, and users × client
              formats
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`btn sm ${crossTab === 'health' ? 'primary' : ''}`}
              onClick={() => setCrossTab('health')}
            >
              Host × Health Matrix
            </button>
            <button
              className={`btn sm ${crossTab === 'region' ? 'primary' : ''}`}
              onClick={() => setCrossTab('region')}
            >
              Region × Perf Cross-Tab
            </button>
            <button
              className={`btn sm ${crossTab === 'userFormat' ? 'primary' : ''}`}
              onClick={() => setCrossTab('userFormat')}
            >
              User × Format × Err
            </button>
          </div>
        </div>

        {crossTab === 'health' && (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Host</th>
                  <th>CPU</th>
                  <th>Mem</th>
                  <th>Disk</th>
                  <th>Uptime</th>
                  <th>Error %</th>
                  <th>RTT</th>
                  <th>TLS Cert</th>
                </tr>
              </thead>
              <tbody>
                {data.crossStats.hostHealthMatrix.map((row) => (
                  <tr key={row.hostId}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{row.name}</div>
                      <div className="dim mono" style={{ fontSize: 11 }}>
                        {row.region}
                      </div>
                    </td>
                    {row.cells.map((c) => (
                      <td key={c.metric}>
                        <span
                          className="mono"
                          style={{
                            display: 'inline-block',
                            minWidth: 58,
                            textAlign: 'center',
                            padding: '4px 8px',
                            borderRadius: 8,
                            fontSize: 12,
                            fontWeight: 600,
                            background: levelBg(c.level),
                            color: levelColor(c.level),
                          }}
                        >
                          {c.label}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {crossTab === 'region' && (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Region</th>
                  <th>Hosts Online</th>
                  <th>Total Traffic</th>
                  <th>Live Rate</th>
                  <th>Conns</th>
                  <th>Avg RTT</th>
                  <th>P95 RTT</th>
                  <th>Stability</th>
                  <th>Error Rate</th>
                </tr>
              </thead>
              <tbody>
                {data.crossStats.regionCross.map((r) => (
                  <tr key={r.region}>
                    <td>
                      <span className="tag accent">{r.region}</span>
                    </td>
                    <td className="mono">
                      {r.hostsOnline} / {r.hostsTotal}
                    </td>
                    <td className="mono">{formatBytes(r.totalBytes)}</td>
                    <td className="mono">{formatRateBps(r.rateBps)}</td>
                    <td className="mono">{r.activeConnections}</td>
                    <td className="mono">{r.avgLatencyMs > 0 ? `${r.avgLatencyMs}ms` : '—'}</td>
                    <td className="mono">{r.p95LatencyMs > 0 ? `${r.p95LatencyMs}ms` : '—'}</td>
                    <td className="mono">
                      <span
                        className={`tag ${r.stabilityPct >= 99 ? 'good' : r.stabilityPct >= 95 ? 'warn' : 'critical'}`}
                      >
                        {r.stabilityPct}%
                      </span>
                    </td>
                    <td
                      className="mono"
                      style={{ color: r.errorRatePct > 0 ? 'var(--critical)' : 'var(--good)' }}
                    >
                      {r.errorRatePct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {crossTab === 'userFormat' && (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>User / Sub</th>
                  <th>Clash Pulls</th>
                  <th>sing-box Pulls</th>
                  <th>2xx OK</th>
                  <th>4xx/5xx Err</th>
                  <th>Error %</th>
                  <th>Traffic Used</th>
                </tr>
              </thead>
              <tbody>
                {sortedUsers.map((u) => (
                  <tr key={`cf-${u.id}`}>
                    <td style={{ fontWeight: 600 }}>{u.name}</td>
                    <td className="mono">{u.clashPulls}</td>
                    <td className="mono">{u.singboxPulls}</td>
                    <td className="mono" style={{ color: 'var(--good)' }}>
                      {u.requestsSuccess}
                    </td>
                    <td
                      className="mono"
                      style={{ color: u.requestsError > 0 ? 'var(--critical)' : 'var(--ink-3)' }}
                    >
                      {u.requestsError}
                    </td>
                    <td className="mono">{u.errorRatePct}%</td>
                    <td className="mono">{formatBytes(u.totalBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 7x24 Subscription Activity & Error Heatmap */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>7 × 24h Subscription Activity & Error Heatmap</h3>
            <div className="sub">
              Day-of-week × Hour-of-day request intensity (coral = errors present, emerald/orange =
              normal pulls)
            </div>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ display: 'grid', gap: 5, minWidth: 620 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '44px repeat(24, 1fr)',
                gap: 4,
                fontSize: 10,
                color: 'var(--ink-3)',
                fontFamily: 'JetBrains Mono, monospace',
              }}
            >
              <span />
              {Array.from({ length: 24 }, (_, hr) => (
                <span key={hr} style={{ textAlign: 'center' }}>
                  {hr % 3 === 0 ? `${String(hr).padStart(2, '0')}` : ''}
                </span>
              ))}
            </div>
            {DAYS.map((dayName, dIdx) => (
              <div
                key={dayName}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '44px repeat(24, 1fr)',
                  gap: 4,
                  alignItems: 'center',
                }}
              >
                <span className="dim mono" style={{ fontSize: 11 }}>
                  {dayName}
                </span>
                {(heatCells[dIdx] || []).map((cell, hr) => {
                  const total = cell.ok + cell.err;
                  const intensity = total === 0 ? 0 : Math.max(0.22, total / maxHeat);
                  const bg =
                    total === 0
                      ? 'var(--recessed)'
                      : cell.err > 0
                        ? `rgba(229, 72, 77, ${Math.min(0.92, intensity)})`
                        : `rgba(255, 107, 87, ${Math.min(0.92, intensity)})`;
                  return (
                    <div
                      key={hr}
                      title={`${dayName} ${String(hr).padStart(2, '0')}:00 — ${cell.ok} ok, ${cell.err} err`}
                      style={{
                        height: 18,
                        borderRadius: 5,
                        background: bg,
                        border: '1px solid var(--hairline)',
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
