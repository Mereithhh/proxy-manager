import { useCallback, useEffect, useState } from 'react';
import { Bell, Plus, Radio, RefreshCw, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { PixelUptimeBar, type UptimeSlot } from '../components/PixelUptimeBar';
import { useToast } from '../components/ToastContext';
import { formatTimeShort } from '../utils/format';

interface LineItem {
  _id: string;
  name: string;
  region: string;
  tier: 'standard' | 'pro' | 'iepl' | 'ai' | 'home';
  protocol: string;
  multiplier: number;
  endpointHost: string;
  endpointPort: number;
  status: 'online' | 'degraded' | 'offline' | 'maintenance';
  latencyMs: number;
  uptime24h: number;
  uptime7d: number;
  uptime30d: number;
  recentChecks: UptimeSlot[];
  lastCheckedAt: string | null;
  description: string;
  visibleToUsers: boolean;
}

interface AnnouncementItem {
  _id: string;
  title: string;
  content: string;
  level: 'info' | 'maintenance' | 'warning' | 'release';
  pinned: boolean;
  published: boolean;
  author: string;
  createdAt: string;
}

export function LinesStatusPage({ isAdmin }: { isAdmin: boolean }) {
  const { push } = useToast();
  const [lines, setLines] = useState<LineItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const [lineModal, setLineModal] = useState<{
    id: string | null;
    name: string;
    region: string;
    tier: LineItem['tier'];
    protocol: string;
    multiplier: number;
    endpointHost: string;
    endpointPort: number;
    description: string;
    visibleToUsers: boolean;
  } | null>(null);

  const [noticeModal, setNoticeModal] = useState<{
    id: string | null;
    title: string;
    content: string;
    level: AnnouncementItem['level'];
    pinned: boolean;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [ls, anns] = await Promise.all([api.listLines(), api.listAnnouncements()]);
      setLines(ls || []);
      setAnnouncements(anns || []);
    } catch (err) {
      push(`Load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncTopology(true);
      await load();
      push(
        `Auto-Ops synced: ${res.onlineCount ?? 0} online · ${res.offlineCount ?? 0} offline`,
        (res.offlineCount || 0) > 0 ? 'critical' : 'good',
      );
    } catch (err) {
      push(`Sync failed: ${(err as Error).message}`, 'critical');
    } finally {
      setSyncing(false);
    }
  };

  const saveLine = async () => {
    if (!lineModal || !lineModal.name.trim()) return;
    try {
      const payload = {
        name: lineModal.name.trim(),
        region: lineModal.region.trim() || 'SG',
        tier: lineModal.tier,
        protocol: lineModal.protocol,
        multiplier: Number(lineModal.multiplier || 1),
        endpointHost: lineModal.endpointHost.trim(),
        endpointPort: Number(lineModal.endpointPort || 443),
        description: lineModal.description,
        visibleToUsers: lineModal.visibleToUsers,
      };
      if (lineModal.id) {
        await api.updateLine(lineModal.id, payload);
        push(`Updated line ${payload.name}`, 'good');
      } else {
        await api.createLine(payload);
        push(`Added line ${payload.name}`, 'good');
      }
      setLineModal(null);
      await load();
    } catch (err) {
      push(`Save line failed: ${(err as Error).message}`, 'critical');
    }
  };

  const saveNotice = async () => {
    if (!noticeModal || !noticeModal.title.trim()) return;
    try {
      const payload = {
        title: noticeModal.title.trim(),
        content: noticeModal.content,
        level: noticeModal.level,
        pinned: noticeModal.pinned,
        published: true,
      };
      if (noticeModal.id) {
        await api.updateAnnouncement(noticeModal.id, payload);
        push('Announcement updated', 'good');
      } else {
        await api.createAnnouncement(payload);
        push('Announcement published', 'good');
      }
      setNoticeModal(null);
      await load();
    } catch (err) {
      push(`Save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const onlineLines = lines.filter((l) => l.status === 'online').length;
  const avgUptime =
    lines.length > 0
      ? (lines.reduce((a, l) => a + (l.uptime24h ?? 100), 0) / lines.length).toFixed(2)
      : '100.00';

  return (
    <div>
      {/* Notice Board / Announcements */}
      <section className="sec">
        <div className="sec-head">
          <h2>Notice Board</h2>
          <span className="note">{announcements.length} active notices visible in user portal</span>
          <button
            className="btn primary sm"
            onClick={() =>
              setNoticeModal({
                id: null,
                title: '',
                content: '',
                level: 'info',
                pinned: false,
              })
            }
          >
            <Bell size={12} />
            New Notice
          </button>
        </div>

        <div className="grid-12">
          {announcements.length === 0 ? (
            <div className="col-12 empty-box">No announcements published yet</div>
          ) : (
            announcements.map((a) => (
              <div key={a._id} className="col-6">
                <div
                  className={`notice-item ${
                    a.level === 'warning' || a.level === 'maintenance'
                      ? 'warn'
                      : a.level === 'release'
                        ? 'release'
                        : ''
                  }`}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {a.pinned && <span className="tag vip">PIN</span>}
                    <span
                      className={`tag ${
                        a.level === 'warning' || a.level === 'maintenance'
                          ? 'warn'
                          : a.level === 'release'
                            ? 'accent'
                            : ''
                      }`}
                    >
                      {a.level.toUpperCase()}
                    </span>
                    <strong style={{ fontSize: 14, color: 'var(--ink)' }}>{a.title}</strong>
                    <span className="mono dim" style={{ marginLeft: 'auto', fontSize: 11 }}>
                      {formatTimeShort(a.createdAt)}
                    </span>
                    {isAdmin && (
                      <button
                        className="btn danger sm"
                        onClick={async () => {
                          if (!confirm(`Delete notice "${a.title}"?`)) return;
                          await api.deleteAnnouncement(a._id);
                          await load();
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                  {a.content && (
                    <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 8 }}>
                      {a.content}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Lines & Uptime Board */}
      <section className="sec">
        <div className="sec-head">
          <h2>Lines & Live Uptime</h2>
          <span className="tag good">
            {onlineLines}/{lines.length} ONLINE · {avgUptime}% 24H
          </span>
          <button className="btn sm" onClick={handleSync} disabled={syncing}>
            <Radio size={12} />
            {syncing ? 'Auto-Probing...' : 'Auto-Ops Probe'}
          </button>
          <button className="btn sm" onClick={() => void load()}>
            <RefreshCw size={12} />
            Refresh
          </button>
          <button
            className="btn primary sm"
            onClick={() =>
              setLineModal({
                id: null,
                name: '',
                region: 'SG',
                tier: 'pro',
                protocol: 'vless-reality',
                multiplier: 1.0,
                endpointHost: '',
                endpointPort: 443,
                description: '',
                visibleToUsers: true,
              })
            }
          >
            <Plus size={12} />
            Add Line
          </button>
        </div>

        {lines.length === 0 ? (
          <div className="empty-box">
            No lines yet — click <strong>Auto-Ops Probe</strong> to auto-discover linked hosts, or
            add a line manually.
          </div>
        ) : (
          <div className="grid-12">
            {lines.map((l) => (
              <div key={l._id} className="card col-6">
                <div className="card-head">
                  <span
                    className={`dot ${
                      l.status === 'online' ? 'good' : l.status === 'offline' ? 'critical' : 'warn'
                    }`}
                  />
                  <h3>{l.name}</h3>
                  <span className="tag">{l.region}</span>
                  <span
                    className={`tag ${l.tier === 'iepl' || l.tier === 'ai' ? 'vip' : 'accent'}`}
                  >
                    {l.tier.toUpperCase()}
                  </span>
                  <span className="tag">{l.multiplier}x</span>
                  <div className="tools">
                    <span
                      className={`tag ${
                        l.status === 'online'
                          ? 'good'
                          : l.status === 'offline'
                            ? 'critical'
                            : 'warn'
                      }`}
                    >
                      {l.latencyMs > 0 ? `${l.latencyMs}ms` : l.status.toUpperCase()}
                    </span>
                    {isAdmin && (
                      <button
                        className="btn danger sm"
                        onClick={async () => {
                          if (!confirm(`Delete line "${l.name}"?`)) return;
                          await api.deleteLine(l._id);
                          await load();
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>

                <PixelUptimeBar
                  checks={l.recentChecks}
                  slots={30}
                  fallbackOnline={l.status === 'online'}
                />

                <div
                  className="mono"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    fontSize: 11.5,
                    color: 'var(--ink-3)',
                    marginTop: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    24h <strong style={{ color: 'var(--ink)' }}>{l.uptime24h ?? 100}%</strong> · 7d{' '}
                    <strong style={{ color: 'var(--ink)' }}>{l.uptime7d ?? 100}%</strong> · 30d{' '}
                    <strong style={{ color: 'var(--ink)' }}>{l.uptime30d ?? 100}%</strong>
                  </span>
                  <span>
                    {l.protocol} · {l.endpointHost || 'auto'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add/Edit Line Modal */}
      {lineModal && (
        <div className="modal-backdrop" onClick={() => setLineModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{lineModal.id ? 'Edit Line' : 'Add Airport Line'}</h3>
              <button className="btn sm" onClick={() => setLineModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>Line Name</label>
                <input
                  className="input"
                  value={lineModal.name}
                  onChange={(e) => setLineModal({ ...lineModal, name: e.target.value })}
                  placeholder="SG-01 · IEPL AI"
                />
              </div>
              <div className="field col-6">
                <label>Region</label>
                <input
                  className="input"
                  value={lineModal.region}
                  onChange={(e) => setLineModal({ ...lineModal, region: e.target.value })}
                  placeholder="SG / JP / HK / US"
                />
              </div>
              <div className="field col-4">
                <label>Tier</label>
                <select
                  className="select"
                  value={lineModal.tier}
                  onChange={(e) =>
                    setLineModal({ ...lineModal, tier: e.target.value as LineItem['tier'] })
                  }
                >
                  <option value="standard">standard</option>
                  <option value="pro">pro</option>
                  <option value="iepl">iepl</option>
                  <option value="ai">ai</option>
                  <option value="home">home</option>
                </select>
              </div>
              <div className="field col-4">
                <label>Protocol</label>
                <input
                  className="input"
                  value={lineModal.protocol}
                  onChange={(e) => setLineModal({ ...lineModal, protocol: e.target.value })}
                />
              </div>
              <div className="field col-4">
                <label>Traffic Multiplier</label>
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  value={lineModal.multiplier}
                  onChange={(e) =>
                    setLineModal({ ...lineModal, multiplier: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-8">
                <label>Probe Host / IP</label>
                <input
                  className="input"
                  value={lineModal.endpointHost}
                  onChange={(e) => setLineModal({ ...lineModal, endpointHost: e.target.value })}
                  placeholder="203.0.113.11"
                />
              </div>
              <div className="field col-4">
                <label>Port</label>
                <input
                  className="input"
                  type="number"
                  value={lineModal.endpointPort}
                  onChange={(e) =>
                    setLineModal({ ...lineModal, endpointPort: Number(e.target.value) })
                  }
                />
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setLineModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void saveLine()}>
                Save Line
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Announcement Modal */}
      {noticeModal && (
        <div className="modal-backdrop" onClick={() => setNoticeModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Publish Announcement</h3>
              <button className="btn sm" onClick={() => setNoticeModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>Title</label>
              <input
                className="input"
                value={noticeModal.title}
                onChange={(e) => setNoticeModal({ ...noticeModal, title: e.target.value })}
                placeholder="SG-01 Maintenance Window / New JP IEPL Online"
              />
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>Level</label>
                <select
                  className="select"
                  value={noticeModal.level}
                  onChange={(e) =>
                    setNoticeModal({
                      ...noticeModal,
                      level: e.target.value as AnnouncementItem['level'],
                    })
                  }
                >
                  <option value="info">info</option>
                  <option value="release">release</option>
                  <option value="maintenance">maintenance</option>
                  <option value="warning">warning</option>
                </select>
              </div>
              <div className="field col-6">
                <label>Pinned</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={noticeModal.pinned}
                    onChange={(e) => setNoticeModal({ ...noticeModal, pinned: e.target.checked })}
                  />
                  Pin to top of Portal
                </label>
              </div>
            </div>
            <div className="field">
              <label>Content</label>
              <textarea
                className="textarea"
                rows={4}
                value={noticeModal.content}
                onChange={(e) => setNoticeModal({ ...noticeModal, content: e.target.value })}
                placeholder="Write clear update details for your users..."
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setNoticeModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void saveNotice()}>
                Publish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
