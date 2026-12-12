import { useId, useMemo, useState } from 'react';
import { formatRateBps, formatTimeShort } from '../utils/format';

export interface TrafficPoint {
  ts: string;
  uploadRateBps: number;
  downloadRateBps: number;
  activeConnections: number;
}

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C${midX},${p0.y.toFixed(1)} ${midX},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

export function TrafficChart({ points }: { points: TrafficPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  const width = 820;
  const height = 200;
  const pad = { top: 14, right: 16, bottom: 26, left: 82 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const { maxY, downPath, upPath, downArea, coords } = useMemo(() => {
    if (!points.length) {
      return { maxY: 1, downPath: '', upPath: '', downArea: '', coords: [] };
    }
    const vals = points
      .flatMap((p) => [p.downloadRateBps || 0, p.uploadRateBps || 0])
      .sort((a, b) => a - b);
    const p97 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.97))] || 0;
    const rawMax = Math.max(p97 * 1.15, vals[vals.length - 1] || 0, 1024);

    const stepX = points.length > 1 ? plotW / (points.length - 1) : 0;
    const cs = points.map((p, i) => {
      const x = pad.left + (points.length > 1 ? i * stepX : plotW / 2);
      const yDown = pad.top + plotH - Math.min(1, (p.downloadRateBps || 0) / rawMax) * plotH;
      const yUp = pad.top + plotH - Math.min(1, (p.uploadRateBps || 0) / rawMax) * plotH;
      return { x, yDown, yUp, p };
    });

    const dPath = buildSmoothPath(cs.map((c) => ({ x: c.x, y: c.yDown })));
    const uPath = buildSmoothPath(cs.map((c) => ({ x: c.x, y: c.yUp })));
    const dArea =
      cs.length > 1
        ? `${dPath} L${cs[cs.length - 1].x.toFixed(1)},${pad.top + plotH} L${cs[0].x.toFixed(1)},${pad.top + plotH} Z`
        : '';

    return { maxY: rawMax, downPath: dPath, upPath: uPath, downArea: dArea, coords: cs };
  }, [points, plotH, plotW]);

  if (!points.length) {
    return (
      <div className="empty-box">
        No telemetry samples yet — connect a sing-box or mihomo host to start streaming live
        throughput.
      </div>
    );
  }

  const hovered = hoverIdx !== null ? coords[hoverIdx] : null;
  const yTicks = [0, 0.5, 1];

  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          let best = 0;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = 0; i < coords.length; i++) {
            const dist = Math.abs(coords[i].x - relX);
            if (dist < bestDist) {
              bestDist = dist;
              best = i;
            }
          }
          setHoverIdx(best);
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--s3)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--s3)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((t) => {
          const y = pad.top + plotH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="var(--chart-grid)"
                strokeWidth="1"
                strokeDasharray={t === 0 ? undefined : '3 3'}
              />
              <text
                x={pad.left - 10}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--ink-3)"
                fontSize="10.5"
                fontFamily="var(--mono)"
              >
                {formatRateBps(maxY * t)}
              </text>
            </g>
          );
        })}

        {downArea && <path d={downArea} fill={`url(#${gradId})`} />}
        {downPath && (
          <path
            d={downPath}
            fill="none"
            stroke="var(--s3)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        )}
        {upPath && (
          <path
            d={upPath}
            fill="none"
            stroke="var(--s1)"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeOpacity="0.85"
          />
        )}

        {hovered && (
          <g>
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--crosshair)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={hovered.x}
              cy={hovered.yDown}
              r="4.5"
              fill="var(--s3)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
            <circle
              cx={hovered.x}
              cy={hovered.yUp}
              r="4"
              fill="var(--s1)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
          </g>
        )}

        {coords.length > 0 && (
          <>
            <text
              x={pad.left}
              y={height - 6}
              fill="var(--ink-3)"
              fontSize="10.5"
              fontFamily="var(--mono)"
            >
              {formatTimeShort(coords[0].p.ts)}
            </text>
            <text
              x={width - pad.right}
              y={height - 6}
              textAnchor="end"
              fill="var(--ink-3)"
              fontSize="10.5"
              fontFamily="var(--mono)"
            >
              {formatTimeShort(coords[coords.length - 1].p.ts)}
            </text>
          </>
        )}
      </svg>

      <div
        style={{
          display: 'flex',
          gap: 16,
          fontSize: 12,
          color: 'var(--ink-3)',
          marginTop: 8,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <i className="dot" style={{ background: 'var(--s3)' }} />
          Download
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <i className="dot" style={{ background: 'var(--s1)' }} />
          Upload
        </span>
        <span className="mono" style={{ marginLeft: 'auto', color: 'var(--ink-2)', fontSize: 12 }}>
          {hovered
            ? `${formatTimeShort(hovered.p.ts)} · ↓ ${formatRateBps(hovered.p.downloadRateBps)} · ↑ ${formatRateBps(hovered.p.uploadRateBps)} · ${hovered.p.activeConnections} conns`
            : `${points.length} samples · peak ${formatRateBps(maxY)}`}
        </span>
      </div>
    </div>
  );
}
