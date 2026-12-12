import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRateBps } from '../utils/format';
import { PixelUptimeBar, type UptimeSlot } from './PixelUptimeBar';

export interface TopologyNode {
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
  recentChecks: UptimeSlot[];
  hostId?: string;
}

export interface TopologyEdge {
  id: string;
  from: string;
  to: string;
  status: 'online' | 'degraded' | 'offline';
  rateBps: number;
  latencyMs: number;
}

interface PositionedNode extends TopologyNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function cubicPoint(
  t: number,
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number,
) {
  const mt = 1 - t;
  const x = mt * mt * mt * x0 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x1;
  const y = mt * mt * mt * y0 + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * y1;
  return { x, y };
}

function drawNodeGlyph(
  ctx: CanvasRenderingContext2D,
  kind: TopologyNode['kind'],
  cx: number,
  cy: number,
  color: string,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (kind === 'clients') {
    roundRect(ctx, cx - 7, cy - 5, 14, 9, 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy + 6.5);
    ctx.lineTo(cx + 9, cy + 6.5);
    ctx.stroke();
  } else if (kind === 'hub') {
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'relay') {
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 3);
    ctx.lineTo(cx + 7, cy - 3);
    ctx.moveTo(cx - 7, cy + 3);
    ctx.lineTo(cx + 7, cy + 3);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - 4, cy - 3, 2, 0, Math.PI * 2);
    ctx.arc(cx + 4, cy + 3, 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    roundRect(ctx, cx - 6.5, cy - 6.5, 13, 5.5, 1.8);
    ctx.stroke();
    roundRect(ctx, cx - 6.5, cy + 1, 13, 5.5, 1.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - 3.5, cy - 3.7, 1.1, 0, Math.PI * 2);
    ctx.arc(cx - 3.5, cy + 3.7, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function PixelTopologyCanvas({
  nodes,
  edges,
  onSelectHost,
}: {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  onSelectHost?: (hostId: string) => void;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageWidth, setStageWidth] = useState(1040);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const obs = new MutationObserver(() => setThemeTick((n) => n + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 120) setStageWidth(w);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => {
    // Compute cycle-safe topological column depth from clients(0) -> hub(1) -> hops(2..N)
    const depth = new Map<string, number>();
    for (const n of nodes) {
      if (n.kind === 'clients') depth.set(n.id, 0);
      else if (n.kind === 'hub') depth.set(n.id, 1);
      else depth.set(n.id, 2);
    }

    // Relax longest-path depth (capped at 5 hops to keep layout compact and cycle-safe)
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (let iter = 0; iter < 5; iter++) {
      let changed = false;
      for (const e of edges) {
        if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) continue;
        const fromD = depth.get(e.from) ?? 1;
        const toD = depth.get(e.to) ?? 2;
        if (e.to === 'clients' || e.to === 'hub') continue;
        const cand = Math.min(5, fromD + 1);
        if (cand > toD) {
          depth.set(e.to, cand);
          changed = true;
        }
      }
      if (!changed) break;
    }

    // Build outgoing/incoming adjacency maps for crossing-minimized barycenter ordering
    const outAdj = new Map<string, string[]>();
    const inAdj = new Map<string, string[]>();
    for (const e of edges) {
      if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) continue;
      if (e.from === 'clients' || e.from === 'hub') continue;
      const o = outAdj.get(e.from) || [];
      o.push(e.to);
      outAdj.set(e.from, o);
      const inc = inAdj.get(e.to) || [];
      inc.push(e.from);
      inAdj.set(e.to, inc);
    }

    const colBuckets = new Map<number, TopologyNode[]>();
    for (const n of nodes) {
      const d = depth.get(n.id) ?? 2;
      const arr = colBuckets.get(d) || [];
      arr.push(n);
      colBuckets.set(d, arr);
    }

    const colKeys = Array.from(colBuckets.keys()).sort((a, b) => a - b);
    const numCols = Math.max(1, colKeys.length);
    const maxColCount = Math.max(1, ...Array.from(colBuckets.values()).map((arr) => arr.length));

    const padX = numCols >= 6 ? 16 : 26;
    const padY = 26;
    const gap = numCols >= 6 ? 26 : 40;
    const availCardW = Math.floor(
      (stageWidth - padX * 2 - Math.max(0, numCols - 1) * gap) / numCols,
    );
    const cardW = Math.min(176, Math.max(138, availCardW));
    const cardH = 68;
    const rowStep = 86; // 68px card + 18px guaranteed breathing gap

    const minW = numCols * cardW + Math.max(0, numCols - 1) * gap + padX * 2;
    const W = Math.max(stageWidth, minW);
    const H = Math.max(360, maxColCount * rowStep + padY * 2);

    const positioned: PositionedNode[] = [];
    const yById = new Map<string, number>();
    const usableW = W - padX * 2 - cardW;
    colKeys.forEach((colKey, colIdx) => {
      const list = (colBuckets.get(colKey) || []).slice().sort((a, b) => {
        if (colKey === 2) {
          // Put relay/gateway hosts feeding downstream hops together at top (zero crossings),
          // then group pure direct egress leaves cleanly below by latency ascending
          const aDown = (outAdj.get(a.id) || []).length;
          const bDown = (outAdj.get(b.id) || []).length;
          if (aDown > 0 !== bDown > 0) return aDown > 0 ? -1 : 1;
          if (aDown !== bDown) return bDown - aDown;
          if ((a.latencyMs || 999) !== (b.latencyMs || 999)) {
            return (a.latencyMs || 999) - (b.latencyMs || 999);
          }
          return a.label.localeCompare(b.label);
        }
        // Downstream columns: barycenter ordering (average Y of upstream parents)
        const avgParentY = (id: string) => {
          const parents = (inAdj.get(id) || [])
            .map((pid) => yById.get(pid))
            .filter((v): v is number => v !== undefined);
          if (parents.length === 0) return H / 2;
          return parents.reduce((s, v) => s + v, 0) / parents.length;
        };
        const ya = avgParentY(a.id);
        const yb = avgParentY(b.id);
        if (Math.abs(ya - yb) > 1) return ya - yb;
        const aDown = (outAdj.get(a.id) || []).length;
        const bDown = (outAdj.get(b.id) || []).length;
        if (aDown !== bDown) return bDown - aDown;
        return a.label.localeCompare(b.label);
      });
      const x =
        numCols === 1
          ? Math.round(W / 2)
          : Math.round(padX + cardW / 2 + (usableW * colIdx) / (numCols - 1));
      const colTotalH = list.length * rowStep;
      const startY = Math.round((H - colTotalH) / 2 + rowStep / 2);
      list.forEach((n, rowIdx) => {
        const y = startY + rowIdx * rowStep;
        yById.set(n.id, y);
        positioned.push({
          ...n,
          x,
          y,
          w: n.kind === 'hub' ? Math.min(cardW + (numCols >= 6 ? 4 : 12), 186) : cardW,
          h: cardH,
        });
      });
    });

    return { W, H, positioned };
  }, [nodes, edges, stageWidth]);

  const posMap = useMemo(() => new Map(layout.positioned.map((n) => [n.id, n])), [layout]);
  const selectedNode = useMemo(
    () =>
      layout.positioned.find((n) => n.id === selectedId) ||
      layout.positioned.find((n) => n.kind === 'egress') ||
      layout.positioned[0] ||
      null,
    [layout, selectedId],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const isDark = document.documentElement.dataset.theme === 'dark';
    const cBg = styles.getPropertyValue('--recessed').trim() || '#faeae1';
    const cSurface = isDark ? 'rgba(34, 34, 44, 0.94)' : 'rgba(255, 255, 255, 0.96)';
    const cBorder = styles.getPropertyValue('--border').trim() || 'rgba(26,26,31,0.09)';
    const cInk = styles.getPropertyValue('--ink').trim() || '#1a1a1f';
    const cMuted = styles.getPropertyValue('--ink-3').trim() || '#8c8c93';
    const cGradA = styles.getPropertyValue('--grad-a').trim() || '#ff7e5f';
    const cGradB = styles.getPropertyValue('--grad-b').trim() || '#feb47b';
    const cAccent = styles.getPropertyValue('--accent').trim() || '#ff5f5f';
    const cGood = styles.getPropertyValue('--good').trim() || '#2f9e66';
    const cWarn = styles.getPropertyValue('--warn').trim() || '#d97706';
    const cCrit = styles.getPropertyValue('--critical').trim() || '#e5484d';

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const urlT = new URLSearchParams(window.location.search).get('t');
    const fixedTime = urlT ? Number(urlT) : null;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = layout.W * dpr;
    canvas.height = layout.H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;

    const statusColor = (st: string) =>
      st === 'offline' ? cCrit : st === 'degraded' || st === 'maintenance' ? cWarn : cGood;

    const render = (nowMs: number) => {
      const t = fixedTime !== null ? fixedTime : reducedMotion ? 1400 : nowMs;
      ctx.clearRect(0, 0, layout.W, layout.H);

      // Soft ambient canvas background with subtle theme tint
      ctx.fillStyle = cBg;
      ctx.fillRect(0, 0, layout.W, layout.H);

      const radial = ctx.createRadialGradient(
        layout.W * 0.35,
        layout.H * 0.5,
        20,
        layout.W * 0.35,
        layout.H * 0.5,
        layout.W * 0.55,
      );
      radial.addColorStop(0, isDark ? 'rgba(255, 126, 95, 0.08)' : 'rgba(255, 126, 95, 0.09)');
      radial.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, layout.W, layout.H);

      // Subtle architectural dot matrix
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(26,26,31,0.05)';
      for (let gx = 20; gx < layout.W; gx += 24) {
        for (let gy = 20; gy < layout.H; gy += 24) {
          ctx.beginPath();
          ctx.arc(gx, gy, 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Smooth cubic Bezier edges + luminous flowing light pulses
      const placedBadges: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        const a = posMap.get(e.from);
        const b = posMap.get(e.to);
        if (!a || !b) continue;

        const sameCol = Math.abs(a.x - b.x) < 12;
        const x1 = sameCol ? a.x : a.x < b.x ? a.x + a.w / 2 : a.x - a.w / 2;
        const y1 = sameCol ? (a.y < b.y ? a.y + a.h / 2 : a.y - a.h / 2) : a.y;
        const x2 = sameCol ? b.x : a.x < b.x ? b.x - b.w / 2 : b.x + b.w / 2;
        const y2 = sameCol ? (a.y < b.y ? b.y - b.h / 2 : b.y + b.h / 2) : b.y;
        const dx = sameCol ? 38 : (x2 - x1) * 0.48;
        const cx1 = x1 + dx;
        const cy1 = y1;
        const cx2 = sameCol ? x2 + dx : x2 - dx;
        const cy2 = y2;

        const isHighlighted =
          hoverId === e.from || hoverId === e.to || selectedId === e.from || selectedId === e.to;
        const edgeGrad = ctx.createLinearGradient(x1, y1, x2, y2);
        if (e.status === 'offline') {
          edgeGrad.addColorStop(0, cCrit);
          edgeGrad.addColorStop(1, cCrit);
        } else if (isHighlighted) {
          edgeGrad.addColorStop(0, cGradA);
          edgeGrad.addColorStop(1, cGradB);
        } else {
          edgeGrad.addColorStop(0, isDark ? 'rgba(255,255,255,0.22)' : 'rgba(26,26,31,0.18)');
          edgeGrad.addColorStop(1, statusColor(e.status));
        }

        ctx.save();
        ctx.strokeStyle = edgeGrad;
        ctx.lineWidth = isHighlighted ? 2.6 : 1.8;
        if (e.status === 'offline') ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x2, y2);
        ctx.stroke();
        ctx.restore();

        // Smooth luminous packets
        if (e.status !== 'offline') {
          const speed = e.rateBps > 5e6 ? 0.00038 : 0.00024;
          const count = e.rateBps > 15e6 ? 3 : 2;
          for (let p = 0; p < count; p++) {
            const prog = (((t * speed + ei * 0.21 + p / count) % 1) + 1) % 1;
            const pt = cubicPoint(prog, x1, y1, cx1, cy1, cx2, cy2, x2, y2);
            const halo = ctx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, 10);
            halo.addColorStop(0, p % 2 === 0 ? cGradA : statusColor(e.status));
            halo.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Clean non-overlapping pill latency badge on curve midpoint
        if (e.latencyMs > 0) {
          const midT = 0.46 + (ei % 3) * 0.08;
          const mid = cubicPoint(midT, x1, y1, cx1, cy1, cx2, cy2, x2, y2);
          const txt = `${e.latencyMs}ms`;
          ctx.font = '600 10.5px "JetBrains Mono", monospace';
          const tw = ctx.measureText(txt).width + 12;
          const bx1 = mid.x - tw / 2;
          const by1 = mid.y - 9.5;
          const bx2 = mid.x + tw / 2;
          const by2 = mid.y + 9.5;
          const collides =
            !isHighlighted &&
            placedBadges.some(
              (p) => !(bx2 + 4 < p.x1 || bx1 - 4 > p.x2 || by2 + 3 < p.y1 || by1 - 3 > p.y2),
            );
          if (!collides) {
            placedBadges.push({ x1: bx1, y1: by1, x2: bx2, y2: by2 });
            ctx.save();
            ctx.fillStyle = cSurface;
            ctx.shadowColor = 'rgba(0,0,0,0.08)';
            ctx.shadowBlur = 8;
            ctx.shadowOffsetY = 2;
            roundRect(ctx, bx1, by1, tw, 19, 9.5);
            ctx.fill();
            ctx.restore();

            ctx.strokeStyle = isHighlighted ? cAccent : cBorder;
            ctx.lineWidth = 1;
            roundRect(ctx, bx1, by1, tw, 19, 9.5);
            ctx.stroke();

            ctx.fillStyle = e.latencyMs > 250 ? cWarn : cInk;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(txt, mid.x, mid.y + 0.5);
          }
        }
      }

      // Draw squircle frosted node cards
      for (const n of layout.positioned) {
        const left = n.x - n.w / 2;
        const top = n.y - n.h / 2;
        const isActive = selectedId === n.id || hoverId === n.id;
        const stCol = statusColor(n.status);

        ctx.save();
        ctx.shadowColor = isActive
          ? 'rgba(255, 95, 95, 0.22)'
          : isDark
            ? 'rgba(0,0,0,0.35)'
            : 'rgba(26,26,31,0.08)';
        ctx.shadowBlur = isActive ? 22 : 16;
        ctx.shadowOffsetY = isActive ? 6 : 4;
        ctx.fillStyle = cSurface;
        roundRect(ctx, left, top, n.w, n.h, 14);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = isActive ? cAccent : cBorder;
        ctx.lineWidth = isActive ? 1.8 : 1;
        roundRect(ctx, left, top, n.w, n.h, 14);
        ctx.stroke();

        // Icon badge pill on left
        const compact = n.w < 162;
        const iconLeft = left + (compact ? 10 : 12);
        const iconSize = compact ? 28 : 30;
        const iconBg = ctx.createLinearGradient(
          iconLeft,
          top + 14,
          iconLeft + iconSize,
          top + 14 + iconSize,
        );
        if (n.kind === 'hub') {
          iconBg.addColorStop(0, cGradA);
          iconBg.addColorStop(1, cGradB);
        } else {
          iconBg.addColorStop(0, isDark ? 'rgba(255,255,255,0.09)' : 'rgba(255, 126, 95, 0.12)');
          iconBg.addColorStop(1, isDark ? 'rgba(255,255,255,0.04)' : 'rgba(254, 180, 123, 0.14)');
        }
        ctx.fillStyle = iconBg;
        roundRect(ctx, iconLeft, top + 14, iconSize, iconSize, 9);
        ctx.fill();
        drawNodeGlyph(
          ctx,
          n.kind,
          iconLeft + iconSize / 2,
          top + 14 + iconSize / 2,
          n.kind === 'hub' ? '#ffffff' : cAccent,
        );

        // Live pulsing status dot (top-right)
        const breath = 0.5 + 0.5 * Math.sin(t * 0.004);
        if (n.status === 'online') {
          ctx.fillStyle = stCol;
          ctx.globalAlpha = 0.18 + breath * 0.15;
          ctx.beginPath();
          ctx.arc(left + n.w - 13, top + 15, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = stCol;
        ctx.beginPath();
        ctx.arc(left + n.w - 13, top + 15, 3.2, 0, Math.PI * 2);
        ctx.fill();

        // Node Title & Subtitle (pixel-width safe truncation)
        const textX = iconLeft + iconSize + 8;
        const maxTitleW = left + n.w - 22 - textX;
        const maxSubW = left + n.w - 10 - textX;
        const fitText = (text: string, maxW: number) => {
          if (ctx.measureText(text).width <= maxW) return text;
          let s = text;
          while (s.length > 3 && ctx.measureText(`${s}…`).width > maxW) {
            s = s.slice(0, -1);
          }
          return `${s}…`;
        };
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = cInk;
        ctx.font = compact
          ? '600 12px "Inter", -apple-system, sans-serif'
          : '600 12.5px "Inter", -apple-system, sans-serif';
        ctx.fillText(fitText(n.label, maxTitleW), textX, top + 14);

        ctx.fillStyle = cMuted;
        ctx.font = compact
          ? '500 10px "JetBrains Mono", monospace'
          : '500 10.5px "JetBrains Mono", monospace';
        ctx.fillText(fitText(n.sublabel, maxSubW), textX, top + 32);

        // Smooth bottom progress pill
        const barX = left + 12;
        const barY = top + n.h - 14;
        const barW = n.w - 24;
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(26,26,31,0.06)';
        roundRect(ctx, barX, barY, barW, 5, 3);
        ctx.fill();

        const ratio =
          n.kind === 'egress' || n.kind === 'relay'
            ? Math.max(0.08, Math.min(1, (n.uptime24h || 0) / 100))
            : 1;
        ctx.fillStyle = stCol;
        roundRect(ctx, barX, barY, Math.max(8, barW * ratio), 5, 3);
        ctx.fill();
      }

      if (fixedTime === null && !reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    render(performance.now());
    return () => cancelAnimationFrame(rafId);
  }, [layout, edges, posMap, selectedId, hoverId, themeTick]);

  const hitTest = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * layout.W;
    const y = ((e.clientY - rect.top) / rect.height) * layout.H;
    for (const n of layout.positioned) {
      if (x >= n.x - n.w / 2 && x <= n.x + n.w / 2 && y >= n.y - n.h / 2 && y <= n.y + n.h / 2) {
        return n;
      }
    }
    return null;
  };

  return (
    <div>
      <div ref={stageRef} className="topo-stage" style={{ overflowX: 'auto' }}>
        <canvas
          ref={canvasRef}
          className="topo-canvas"
          style={{ width: layout.W, height: layout.H }}
          onMouseMove={(e) => setHoverId(hitTest(e)?.id || null)}
          onMouseLeave={() => setHoverId(null)}
          onClick={(e) => {
            const hit = hitTest(e);
            if (hit) setSelectedId(hit.id);
          }}
        />
      </div>

      {selectedNode && (
        <div
          style={{
            marginTop: 14,
            padding: '13px 16px',
            borderRadius: 14,
            border: '1px solid var(--border)',
            background: 'var(--surface-2)',
            display: 'flex',
            gap: 16,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ minWidth: 165 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                className={`dot ${
                  selectedNode.status === 'online'
                    ? 'good'
                    : selectedNode.status === 'offline'
                      ? 'critical'
                      : 'warn'
                }`}
              />
              <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>{selectedNode.label}</strong>
              <span className="tag accent">{selectedNode.region}</span>
            </div>
            <div className="mono dim" style={{ fontSize: 11.5, marginTop: 3 }}>
              {selectedNode.engine} · {selectedNode.latencyMs}ms · {selectedNode.uptime24h}% 24h
            </div>
          </div>

          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5 }}>
            <div>
              <span className="dim">Conns </span>
              <strong className="mono">{selectedNode.activeConnections}</strong>
            </div>
            <div>
              <span className="dim">Rate </span>
              <strong className="mono">
                ↓ {formatRateBps(selectedNode.downloadRateBps)} · ↑{' '}
                {formatRateBps(selectedNode.uploadRateBps)}
              </strong>
            </div>
            {selectedNode.cpuPercent > 0 && (
              <div>
                <span className="dim">CPU </span>
                <strong className="mono">{selectedNode.cpuPercent}%</strong>
                <span className="dim" style={{ marginLeft: 10 }}>
                  Mem{' '}
                </span>
                <strong className="mono">{selectedNode.memPercent}%</strong>
              </div>
            )}
          </div>

          <div style={{ flex: 1, minWidth: 180 }}>
            <PixelUptimeBar
              checks={selectedNode.recentChecks}
              slots={30}
              fallbackOnline={selectedNode.status === 'online'}
            />
          </div>

          {selectedNode.hostId && onSelectHost && (
            <button
              className="btn sm primary"
              onClick={() => onSelectHost(selectedNode.hostId || '')}
            >
              Manage Host
            </button>
          )}
        </div>
      )}
    </div>
  );
}
