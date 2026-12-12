import { useCallback, useEffect, useState } from 'react';
import qrcode from 'qrcode';
import { Bell, Copy, Gift, KeyRound, LogOut, Moon, QrCode, RefreshCw, Sun, X } from 'lucide-react';
import { api } from '../api/client';
import { BrandMark } from '../components/BrandMark';
import { PixelUptimeBar, type UptimeSlot } from '../components/PixelUptimeBar';
import { useToast } from '../components/ToastContext';
import { copyText, formatBytes, formatTimeShort } from '../utils/format';

interface MySubItem {
  id: string;
  name: string;
  pathname: string;
  enabled: boolean;
  upload: number;
  download: number;
  used: number;
  limit: number;
  percent: number;
  overQuota: boolean;
  expired: boolean;
  expireAt: string | null;
  trafficResetDay: number;
  rateLimitMbps: number;
  lastAccessedAt: string | null;
  accessCount: number;
}

interface PortalSummary {
  subs: MySubItem[];
  announcements: Array<{
    _id: string;
    title: string;
    content: string;
    level: string;
    pinned: boolean;
    createdAt: string;
  }>;
  lines: Array<{
    _id: string;
    name: string;
    region: string;
    tier: string;
    protocol: string;
    multiplier: number;
    status: string;
    latencyMs: number;
    uptime24h: number;
    recentChecks: UptimeSlot[];
  }>;
  plans: Array<{
    _id: string;
    name: string;
    badge: string;
    description: string;
    priceCents: number;
    currency: string;
    durationDays: number;
    trafficLimitBytes: number;
    rateLimitMbps: number;
    featured: boolean;
  }>;
  overallUptime24h: number;
}

export function PortalPage({
  user,
  onSignOut,
}: {
  user: { username: string; displayName: string; role: string };
  onSignOut: () => void;
}) {
  const { push } = useToast();
  const [summary, setSummary] = useState<PortalSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [redeemInput, setRedeemInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [qr, setQr] = useState<{ title: string; img: string; link: string } | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.dataset.theme = next === 'dark' ? 'dark' : 'sunset';
    localStorage.setItem('pm_theme', next === 'dark' ? 'dark' : 'sunset');
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSummary(await api.getPortalSummary());
    } catch (err) {
      push(`Load failed: ${(err as Error).message}`, 'critical');
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const subLink = (pathname: string, singbox = false) =>
    `${window.location.origin}/api/sub/${pathname}${singbox ? '?format=singbox' : ''}`;

  const openQr = async (s: MySubItem, singbox = false) => {
    const link = subLink(s.pathname, singbox);
    const img = await qrcode.toDataURL(link, { width: 220, margin: 1 });
    setQr({
      title: `${s.name} · ${singbox ? 'sing-box JSON' : 'Clash YAML'}`,
      img,
      link,
    });
  };

  const handleRedeem = async () => {
    if (!redeemInput.trim()) return;
    setRedeeming(true);
    try {
      const res = await api.redeemCode(redeemInput.trim());
      push(
        `Redeemed ${res.planName}! +${formatBytes(res.addedTrafficBytes || 0)} · +${res.addedDays || 0}d`,
        'good',
      );
      setRedeemInput('');
      await load();
    } catch (err: any) {
      push(err?.response?.data?.message || 'Redeem failed', 'critical');
    } finally {
      setRedeeming(false);
    }
  };

  const handleChangePassword = async () => {
    if (!pwForm.current || pwForm.next.length < 6) {
      push('New password must be at least 6 characters', 'critical');
      return;
    }
    if (pwForm.next !== pwForm.confirm) {
      push('Passwords do not match', 'critical');
      return;
    }
    try {
      const res = await api.changePassword(pwForm.current, pwForm.next);
      if (res.token) localStorage.setItem('token', res.token);
      setPwOpen(false);
      setPwForm({ current: '', next: '', confirm: '' });
      push('Password updated', 'good');
    } catch (err: any) {
      push(err?.response?.data?.message || 'Password update failed', 'critical');
    }
  };

  const subs = summary?.subs || [];
  const announcements = summary?.announcements || [];
  const lines = summary?.lines || [];
  const plans = summary?.plans || [];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="topbar">
        <BrandMark size={28} />
        <span className="topbar-title">Proxy Manager</span>
        <span className="tag accent hide-mobile">My Space</span>
        <div className="topbar-meta">
          <span className="tag good hide-mobile">Uptime {summary?.overallUptime24h ?? 100}%</span>
          <button className="btn sm" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
          </button>
          <button className="btn sm" onClick={() => setPwOpen(true)}>
            <KeyRound size={13} />
            <span className="hide-mobile">Password</span>
          </button>
          <button className="btn sm" onClick={onSignOut}>
            <LogOut size={13} />
            <span className="hide-mobile">Sign out</span>
          </button>
        </div>
      </header>

      <main className="content-wrap" style={{ maxWidth: 1060, paddingBottom: 48 }}>
        {/* Welcome + Redeem Code Bar */}
        <section className="sec">
          <div className="grid-12">
            <div className="card col-7">
              <div className="card-head">
                <Bell size={14} />
                <h3>Notice Board</h3>
                <span className="sub">Latest announcements</span>
              </div>
              {announcements.length === 0 ? (
                <div className="empty-box" style={{ padding: 16 }}>
                  All systems nominal — no active notices.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {announcements.slice(0, 2).map((a) => (
                    <div
                      key={a._id}
                      className={`notice-item ${a.level === 'release' ? 'release' : a.level === 'warning' ? 'warn' : ''}`}
                    >
                      <div
                        style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
                      >
                        {a.pinned && <span className="tag vip">PIN</span>}
                        <strong style={{ fontSize: 13.5 }}>{a.title}</strong>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 4 }}>
                        {a.content}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card col-5 featured">
              <div className="card-head">
                <Gift size={14} />
                <h3>Redeem Code</h3>
                <span className="tag accent">INSTANT TOP-UP</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginBottom: 10 }}>
                Hi <strong>{user.displayName || user.username}</strong>! Enter a code to unlock or
                extend your quota &amp; validity.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  placeholder="PM-XXXX-XXXX-XXXX"
                  value={redeemInput}
                  onChange={(e) => setRedeemInput(e.target.value)}
                />
                <button
                  className="btn primary"
                  disabled={redeeming || !redeemInput.trim()}
                  onClick={() => void handleRedeem()}
                >
                  {redeeming ? '...' : 'Claim'}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* My Subscriptions */}
        <section className="sec">
          <div className="sec-head">
            <h2>My Subscriptions &amp; Quota</h2>
            <span className="note">{subs.length} active profile(s)</span>
            <button className="btn sm" onClick={() => void load()}>
              <RefreshCw size={12} />
              Refresh
            </button>
          </div>

          {loading ? (
            <div className="empty-box">Loading player data...</div>
          ) : subs.length === 0 ? (
            <div className="empty-box">
              No subscription bound yet — redeem a code above or ask admin to assign one.
            </div>
          ) : (
            <div className="grid-12">
              {subs.map((s) => {
                const fillColor =
                  s.overQuota || s.percent >= 95
                    ? 'var(--critical)'
                    : s.percent >= 80
                      ? 'var(--warn)'
                      : 'var(--good)';
                const barPct = s.limit > 0 ? Math.min(100, s.percent) : 100;
                return (
                  <div key={s.id} className="card col-12">
                    <div className="card-head">
                      <span
                        className={`dot ${
                          !s.enabled || s.expired || s.overQuota ? 'critical' : 'good'
                        }`}
                      />
                      <h3>{s.name}</h3>
                      {!s.enabled ? (
                        <span className="tag critical">DISABLED</span>
                      ) : s.expired ? (
                        <span className="tag critical">EXPIRED</span>
                      ) : s.overQuota ? (
                        <span className="tag critical">OVER QUOTA</span>
                      ) : (
                        <span className="tag good">ACTIVE</span>
                      )}
                      {s.rateLimitMbps > 0 && <span className="tag">{s.rateLimitMbps}M CAP</span>}
                      <div className="tools">
                        <button
                          className="btn primary sm"
                          onClick={async () => {
                            await copyText(subLink(s.pathname, false));
                            push('Copied Clash URL', 'good');
                          }}
                        >
                          <Copy size={11} />
                          Clash
                        </button>
                        <button
                          className="btn sm"
                          onClick={async () => {
                            await copyText(subLink(s.pathname, true));
                            push('Copied sing-box URL', 'good');
                          }}
                        >
                          <Copy size={11} />
                          sing-box
                        </button>
                        <button className="btn sm" onClick={() => void openQr(s, false)}>
                          <QrCode size={11} />
                          QR
                        </button>
                      </div>
                    </div>

                    <div style={{ margin: '10px 0 12px' }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12.5,
                          marginBottom: 6,
                          flexWrap: 'wrap',
                          gap: 6,
                        }}
                      >
                        <span>
                          <span className="lbl">USED </span>
                          <strong className="mono">{formatBytes(s.used)}</strong>{' '}
                          <span className="mono dim" style={{ fontSize: 11.5 }}>
                            (↑ {formatBytes(s.upload)} · ↓ {formatBytes(s.download)})
                          </span>
                        </span>
                        <span className="mono" style={{ fontSize: 12 }}>
                          {s.limit > 0 ? `${formatBytes(s.limit)} (${s.percent}%)` : 'UNLIMITED'}
                        </span>
                      </div>
                      <div className="pixel-bar">
                        <div
                          className="pixel-bar-fill"
                          style={{ width: `${barPct}%`, backgroundColor: fillColor }}
                        />
                      </div>
                    </div>

                    <div
                      className="mono"
                      style={{
                        display: 'flex',
                        gap: 16,
                        fontSize: 11.5,
                        color: 'var(--ink-3)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>Reset Day: {s.trafficResetDay}</span>
                      <span>
                        Expires:{' '}
                        {s.expireAt ? new Date(s.expireAt).toISOString().slice(0, 10) : 'Never'}
                      </span>
                      <span>Last Fetch: {formatTimeShort(s.lastAccessedAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Live Line Status & Uptime */}
        {lines.length > 0 && (
          <section className="sec">
            <div className="sec-head">
              <h2>Live Lines &amp; Uptime</h2>
              <span className="tag good">24H AVG {summary?.overallUptime24h ?? 100}%</span>
            </div>
            <div className="grid-12">
              {lines.map((l) => (
                <div key={l._id} className="card col-6">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span
                      className={`dot ${
                        l.status === 'online'
                          ? 'good'
                          : l.status === 'offline'
                            ? 'critical'
                            : 'warn'
                      }`}
                    />
                    <strong className="pixel" style={{ fontSize: 12 }}>
                      {l.name}
                    </strong>
                    <span className="tag">{l.region}</span>
                    <span className="tag accent">{l.multiplier}x</span>
                    <span className="mono" style={{ marginLeft: 'auto', fontSize: 11.5 }}>
                      {l.latencyMs > 0 ? `${l.latencyMs}ms` : l.status} · {l.uptime24h}%
                    </span>
                  </div>
                  <PixelUptimeBar
                    checks={l.recentChecks}
                    slots={30}
                    fallbackOnline={l.status === 'online'}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Plans Showcase */}
        {plans.length > 0 && (
          <section className="sec">
            <div className="sec-head">
              <h2>Available Plans</h2>
              <span className="note">Ask admin for a Redeem Code to activate</span>
            </div>
            <div className="grid-12">
              {plans.map((p) => (
                <div key={p._id} className={`card col-4 ${p.featured ? 'featured' : ''}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span className={`tag ${p.badge === 'vip' ? 'vip' : 'accent'}`}>
                      {p.badge.toUpperCase()}
                    </span>
                    <strong className="pixel" style={{ fontSize: 12.5 }}>
                      {p.name}
                    </strong>
                  </div>
                  <div className="pixel" style={{ fontSize: 18, marginBottom: 6 }}>
                    {p.currency === 'USD' ? '$' : '¥'}
                    {(p.priceCents / 100).toFixed(0)}
                    <span className="dim" style={{ fontSize: 10 }}>
                      {' '}
                      / {p.durationDays}d
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                    {formatBytes(p.trafficLimitBytes)} ·{' '}
                    {p.rateLimitMbps > 0 ? `${p.rateLimitMbps} Mbps` : 'Unlimited speed'}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {qr && (
        <div className="modal-backdrop" onClick={() => setQr(null)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 340, textAlign: 'center' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>{qr.title}</h3>
              <button className="btn sm" onClick={() => setQr(null)}>
                <X size={12} />
              </button>
            </div>
            <img
              src={qr.img}
              alt="QR"
              style={{
                width: 220,
                height: 220,
                border: '2px solid var(--border)',
                background: '#fff',
                padding: 8,
              }}
            />
            <div style={{ marginTop: 12 }}>
              <button
                className="btn primary"
                onClick={async () => {
                  await copyText(qr.link);
                  push('Copied subscription URL', 'good');
                }}
              >
                <Copy size={12} />
                Copy Link
              </button>
            </div>
          </div>
        </div>
      )}

      {pwOpen && (
        <div className="modal-backdrop" onClick={() => setPwOpen(false)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>Change Password</h3>
              <button className="btn sm" onClick={() => setPwOpen(false)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>Current Password</label>
              <input
                className="input"
                type="password"
                value={pwForm.current}
                onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
              />
            </div>
            <div className="field">
              <label>New Password (min 6 chars)</label>
              <input
                className="input"
                type="password"
                value={pwForm.next}
                onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Confirm Password</label>
              <input
                className="input"
                type="password"
                value={pwForm.confirm}
                onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setPwOpen(false)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void handleChangePassword()}>
                Update
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
