export interface UptimeSlot {
  ts: string;
  ok: boolean;
  latencyMs: number;
}

export function PixelUptimeBar({
  checks = [],
  slots = 30,
  fallbackOnline = true,
}: {
  checks?: UptimeSlot[];
  slots?: number;
  fallbackOnline?: boolean;
}) {
  const padded: Array<UptimeSlot | null> = [];
  const slice = checks.slice(-slots);
  const missing = Math.max(0, slots - slice.length);
  for (let i = 0; i < missing; i++) padded.push(null);
  for (const c of slice) padded.push(c);

  return (
    <div className="uptime-strip" role="img" aria-label="Uptime history">
      {padded.map((c, idx) => {
        if (!c) {
          return (
            <span
              key={`empty-${idx}`}
              className={`uptime-cell ${fallbackOnline && slice.length === 0 ? 'idle' : 'empty'}`}
              title="No probe sample"
            />
          );
        }
        const cls = !c.ok ? 'down' : c.latencyMs > 300 ? 'warn' : 'up';
        const timeStr = c.ts ? c.ts.slice(5, 16).replace('T', ' ') : '';
        return (
          <span
            key={`${c.ts}-${idx}`}
            className={`uptime-cell ${cls}`}
            title={`${timeStr} · ${c.ok ? `${c.latencyMs}ms OK` : 'OFFLINE'}`}
          />
        );
      })}
    </div>
  );
}
