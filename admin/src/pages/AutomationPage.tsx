import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Code2,
  Download,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';
import { formatTimeShort } from '../utils/format';

interface HostBrief {
  _id: string;
  name: string;
  region: string;
  address: string;
  engine: 'sing-box' | 'mihomo';
  autoHeal?: boolean;
  autoUpgrade?: boolean;
  lastStatus?: {
    online?: boolean;
    engineVersion?: string;
    decoyCertDaysLeft?: number;
    realmActive?: boolean;
  };
}

interface ForwardItem {
  _id: string;
  name: string;
  hostId: string;
  listenAddress: string;
  listenPort: number;
  targetHostId: string;
  remoteHost: string;
  remotePort: number;
  protocol: 'tcp+udp' | 'tcp' | 'udp';
  engine: 'realm' | 'sing-box';
  enabled: boolean;
  note: string;
  lastSyncedAt?: string | null;
}

interface AlertChannel {
  id: string;
  name: string;
  kind: 'ntfy' | 'telegram' | 'webhook';
  url: string;
  topic?: string;
  chatId?: string;
  token?: string;
  hasToken?: boolean;
  enabled: boolean;
}

interface AutoConfig {
  alertsEnabled: boolean;
  alertCooldownMinutes: number;
  alertChannels: AlertChannel[];
  autoHealEnabled: boolean;
  autoHealAfterFailures: number;
  autoHealCooldownMinutes: number;
  autoUpgradeEnabled: boolean;
  decoyCertWarnDays: number;
  cpuWarnPercent: number;
  diskWarnPercent: number;
  upstreamAutoSyncEnabled: boolean;
}

interface ReleaseInfo {
  checkedAt: string;
  singbox: { latest: string; pinned: string; url: string };
  mihomo: { latest: string; pinned: string; url: string };
}

interface PlaneItem {
  _id: string;
  name: string;
  link: string;
  interval: number;
  autoSync?: boolean;
  lastSyncedAt?: string | null;
  lastSyncStatus?: string;
  lastSyncCount?: number;
}

export function AutomationPage({ isAdmin }: { isAdmin: boolean }) {
  const { push } = useToast();
  const [hosts, setHosts] = useState<HostBrief[]>([]);
  const [forwards, setForwards] = useState<ForwardItem[]>([]);
  const [planes, setPlanes] = useState<PlaneItem[]>([]);
  const [cfg, setCfg] = useState<AutoConfig | null>(null);
  const [releases, setReleases] = useState<ReleaseInfo | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tomlModal, setTomlModal] = useState<{ host: string; path: string; toml: string } | null>(
    null,
  );
  const [fwdModal, setFwdModal] = useState<{
    name: string;
    hostId: string;
    listenAddress: string;
    listenPort: number;
    targetHostId: string;
    remoteHost: string;
    remotePort: number;
    protocol: 'tcp+udp' | 'tcp' | 'udp';
    note: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [hs, fwds, conf, pls, rels] = await Promise.all([
        api.listHosts(),
        api.listForwards(),
        api.getAutomationConfig(),
        api.listPlanes(),
        api.checkReleases(false).catch(() => null),
      ]);
      setHosts(hs || []);
      setForwards(fwds || []);
      setCfg(conf);
      setPlanes(pls || []);
      if (rels) setReleases(rels);
    } catch (err) {
      push(`Load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const hostById = new Map(hosts.map((h) => [h._id, h]));

  const saveConfig = async (next: AutoConfig) => {
    try {
      const saved = await api.updateAutomationConfig(next as unknown as Record<string, unknown>);
      setCfg(saved);
      push('Automation settings saved', 'good');
    } catch (err) {
      push(`Save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleAddForward = async () => {
    if (!fwdModal || !fwdModal.hostId || !fwdModal.remoteHost) return;
    try {
      await api.createForward({
        ...fwdModal,
        engine: 'realm',
        enabled: true,
      });
      push(`Added forward rule ${fwdModal.name || `:${fwdModal.listenPort}`}`, 'good');
      setFwdModal(null);
      await load();
    } catch (err) {
      push(`Create failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleUpgrade = async (h: HostBrief) => {
    const targetVer =
      h.engine === 'mihomo'
        ? releases?.mihomo.latest || '1.19.11'
        : releases?.singbox.latest || '1.14.0';
    if (!confirm(`Run safe atomic upgrade of ${h.engine} to v${targetVer} on ${h.name}?`)) return;
    setBusyId(`up-${h._id}`);
    try {
      const res = await api.upgradeHost(h._id, targetVer);
      push(
        res.ok
          ? `Upgraded ${h.name} to ${targetVer} cleanly`
          : `Upgrade rolled back on ${h.name}: ${res.stderr?.slice(0, 80)}`,
        res.ok ? 'good' : 'critical',
      );
      await load();
    } catch (err) {
      push(`Upgrade failed: ${(err as Error).message}`, 'critical');
    } finally {
      setBusyId(null);
    }
  };

  const handleHeal = async (h: HostBrief) => {
    setBusyId(`heal-${h._id}`);
    try {
      const res = await api.healHost(h._id);
      push(
        res.ok
          ? `Healed & restarted ${h.name}`
          : `Heal failed on ${h.name}: ${res.stderr?.slice(0, 80)}`,
        res.ok ? 'good' : 'critical',
      );
    } catch (err) {
      push(`Heal failed: ${(err as Error).message}`, 'critical');
    } finally {
      setBusyId(null);
    }
  };

  const handlePushRealm = async (hostId: string) => {
    const h = hostById.get(hostId);
    setBusyId(`fwd-${hostId}`);
    try {
      const res = await api.syncHostForwardsSsh(hostId);
      push(
        res.ok
          ? `Pushed ${res.count} realm forward(s) to ${h?.name || hostId}`
          : `SSH push failed: ${res.stderr?.slice(0, 80)}`,
        res.ok ? 'good' : 'critical',
      );
      await load();
    } catch (err) {
      push(`Push failed: ${(err as Error).message}`, 'critical');
    } finally {
      setBusyId(null);
    }
  };

  const uniqueForwardHostIds = Array.from(new Set(forwards.map((f) => f.hostId)));

  return (
    <div>
      {/* 1. Port Forwarding / Relay Manager (realm zero-copy TCP+UDP) */}
      <section className="sec">
        <div className="sec-head">
          <h2>Port Forwarding &amp; Relay Chains</h2>
          <span className="note">
            Zero-copy realm TCP+UDP forwarding · auto-wired into Live Topology
          </span>
          <button
            className="btn primary sm"
            onClick={() =>
              setFwdModal({
                name: '',
                hostId: hosts[0]?._id || '',
                listenAddress: '0.0.0.0',
                listenPort: 30017,
                targetHostId: hosts[1]?._id || '',
                remoteHost: hosts[1]?.address || '',
                remotePort: 23973,
                protocol: 'tcp+udp',
                note: '',
              })
            }
          >
            <Plus size={12} />
            Add Forward
          </button>
        </div>

        <div className="card">
          {uniqueForwardHostIds.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: 8,
                marginBottom: 14,
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              <span className="lbl">Relay hosts:</span>
              {uniqueForwardHostIds.map((hid) => {
                const h = hostById.get(hid);
                return (
                  <div key={hid} style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}>
                    <button
                      className="btn sm"
                      onClick={async () => {
                        const pkg = await api.previewHostToml(hid);
                        setTomlModal({ host: pkg.host, path: pkg.configPath, toml: pkg.toml });
                      }}
                    >
                      <Code2 size={12} />
                      {h?.name || hid} TOML
                    </button>
                    {isAdmin && (
                      <button
                        className="btn primary sm"
                        disabled={busyId === `fwd-${hid}`}
                        onClick={() => void handlePushRealm(hid)}
                      >
                        <Send size={11} />
                        {busyId === `fwd-${hid}` ? 'Pushing...' : 'Push SSH'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {forwards.length === 0 ? (
            <div className="empty-box">
              No port forward rules yet — add a relay rule (e.g. SG:30017 → BJ:56013) to manage
              realm TOML &amp; visualize multi-hop chains.
            </div>
          ) : (
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Relay Chain</th>
                    <th>Protocol</th>
                    <th>Last Synced</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {forwards.map((f) => {
                    const src = hostById.get(f.hostId);
                    const dst = f.targetHostId ? hostById.get(f.targetHostId) : null;
                    return (
                      <tr key={f._id}>
                        <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{f.name}</td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          <span className="tag accent">
                            {src?.name || f.hostId}:{f.listenPort}
                          </span>{' '}
                          <ArrowRight size={12} style={{ verticalAlign: 'middle' }} />{' '}
                          <span className="tag good">
                            {dst ? `${dst.name} (${f.remoteHost})` : f.remoteHost}:{f.remotePort}
                          </span>
                        </td>
                        <td>
                          <span className="tag">{f.protocol}</span>{' '}
                          <span className="tag">{f.engine}</span>
                        </td>
                        <td className="mono" style={{ fontSize: 11.5 }}>
                          {formatTimeShort(f.lastSyncedAt)}
                        </td>
                        <td>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              await api.deleteForward(f._id);
                              await load();
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 2. Engine Versions, Safe Atomic Upgrade & SSH Auto-Heal */}
      <section className="sec">
        <div className="sec-head">
          <h2>Safe Engine Upgrade &amp; Self-Healing</h2>
          {releases && (
            <span className="tag accent">
              sing-box latest v{releases.singbox.latest} · mihomo latest v{releases.mihomo.latest}
            </span>
          )}
          <button
            className="btn sm"
            onClick={async () => {
              const r = await api.checkReleases(true);
              setReleases(r);
              push(`Checked GitHub Releases: sing-box ${r.singbox.latest}`, 'good');
            }}
          >
            <RefreshCw size={12} />
            Check Releases
          </button>
        </div>

        <div className="card">
          {hosts.length === 0 ? (
            <div className="empty-box">No managed hosts registered yet.</div>
          ) : (
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Host</th>
                    <th>Running Engine</th>
                    <th>Decoy TLS Cert</th>
                    <th>Realm</th>
                    <th>Auto-Heal</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {hosts.map((h) => {
                    const certDays = h.lastStatus?.decoyCertDaysLeft;
                    return (
                      <tr key={h._id}>
                        <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                          <span
                            className={`dot ${h.lastStatus?.online ? 'good' : 'critical'}`}
                            style={{ marginRight: 8 }}
                          />
                          {h.name}
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {h.lastStatus?.engineVersion || h.engine}
                        </td>
                        <td>
                          {typeof certDays === 'number' && certDays >= 0 ? (
                            <span
                              className={`tag ${
                                certDays <= 7 ? 'critical' : certDays <= 14 ? 'warn' : 'good'
                              }`}
                            >
                              {certDays}d left
                            </span>
                          ) : (
                            <span className="dim">·</span>
                          )}
                        </td>
                        <td>
                          {h.lastStatus?.realmActive ? (
                            <span className="tag good">active</span>
                          ) : (
                            <span className="dim">idle</span>
                          )}
                        </td>
                        <td>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(h.autoHeal)}
                              disabled={!isAdmin}
                              onChange={async (e) => {
                                await api.updateHost(h._id, { autoHeal: e.target.checked });
                                await load();
                              }}
                            />
                            <span style={{ fontSize: 12 }}>{h.autoHeal ? 'On' : 'Off'}</span>
                          </label>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {isAdmin && (
                              <>
                                <button
                                  className="btn sm"
                                  disabled={busyId === `heal-${h._id}`}
                                  onClick={() => void handleHeal(h)}
                                >
                                  <Wrench size={11} />
                                  {busyId === `heal-${h._id}` ? '...' : 'Heal'}
                                </button>
                                <button
                                  className="btn primary sm"
                                  disabled={busyId === `up-${h._id}`}
                                  onClick={() => void handleUpgrade(h)}
                                >
                                  <Download size={11} />
                                  {busyId === `up-${h._id}` ? 'Upgrading...' : 'Safe Upgrade'}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 3. Alert Channels (ntfy / Telegram / Webhook) & Global Automation Policies */}
      {cfg && (
        <section className="sec">
          <div className="sec-head">
            <h2>Alerts &amp; Auto-Ops Policy</h2>
            <span className="note">Supports ntfy, Telegram Bot &amp; generic JSON Webhooks</span>
            {isAdmin && (
              <>
                <button
                  className="btn sm"
                  onClick={async () => {
                    const res = await api.testAlert();
                    push(
                      res.sent > 0
                        ? `Test alert sent to ${res.sent} channel(s)`
                        : `No alert delivered (${res.skipped || 'check config'})`,
                      res.sent > 0 ? 'good' : 'critical',
                    );
                  }}
                >
                  <Bell size={12} />
                  Test Alert
                </button>
                <button className="btn primary sm" onClick={() => void saveConfig(cfg)}>
                  <ShieldCheck size={12} />
                  Save Policy
                </button>
              </>
            )}
          </div>

          <div className="grid-12">
            <div className="card col-5">
              <div className="card-head">
                <h3>Thresholds &amp; Toggles</h3>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={cfg.alertsEnabled}
                    onChange={(e) => setCfg({ ...cfg, alertsEnabled: e.target.checked })}
                  />
                  Enable proactive alerting (offline, cert expiry, high disk)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={cfg.autoHealEnabled}
                    onChange={(e) => setCfg({ ...cfg, autoHealEnabled: e.target.checked })}
                  />
                  Enable automatic SSH self-healing for opted-in hosts
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={cfg.upstreamAutoSyncEnabled}
                    onChange={(e) => setCfg({ ...cfg, upstreamAutoSyncEnabled: e.target.checked })}
                  />
                  Enable scheduled upstream subscription auto-sync
                </label>
              </div>
              <div className="grid-12">
                <div className="field col-6">
                  <label>Alert Cooldown (min)</label>
                  <input
                    className="input"
                    type="number"
                    value={cfg.alertCooldownMinutes}
                    onChange={(e) =>
                      setCfg({ ...cfg, alertCooldownMinutes: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="field col-6">
                  <label>Heal After N Fails</label>
                  <input
                    className="input"
                    type="number"
                    value={cfg.autoHealAfterFailures}
                    onChange={(e) =>
                      setCfg({ ...cfg, autoHealAfterFailures: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="field col-6">
                  <label>Decoy Cert Warn (days)</label>
                  <input
                    className="input"
                    type="number"
                    value={cfg.decoyCertWarnDays}
                    onChange={(e) => setCfg({ ...cfg, decoyCertWarnDays: Number(e.target.value) })}
                  />
                </div>
                <div className="field col-6">
                  <label>Disk Warn (%)</label>
                  <input
                    className="input"
                    type="number"
                    value={cfg.diskWarnPercent}
                    onChange={(e) => setCfg({ ...cfg, diskWarnPercent: Number(e.target.value) })}
                  />
                </div>
              </div>
            </div>

            <div className="card col-7">
              <div className="card-head">
                <h3>Notification Channels</h3>
                <div className="tools">
                  {isAdmin && (
                    <button
                      className="btn sm"
                      onClick={() =>
                        setCfg({
                          ...cfg,
                          alertChannels: [
                            ...cfg.alertChannels,
                            {
                              id: `ch-${Date.now()}`,
                              name: 'My ntfy',
                              kind: 'ntfy',
                              url: 'https://ntfy.sh',
                              topic: 'proxy-alerts',
                              token: '',
                              enabled: true,
                            },
                          ],
                        })
                      }
                    >
                      <Plus size={12} />
                      Add Channel
                    </button>
                  )}
                </div>
              </div>
              {cfg.alertChannels.length === 0 ? (
                <div className="empty-box">
                  No notification channels configured — add ntfy, Telegram, or Webhook to receive
                  instant phone alerts.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {cfg.alertChannels.map((ch, idx) => (
                    <div
                      key={ch.id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        border: '1px solid var(--border)',
                        background: 'var(--surface-2)',
                      }}
                    >
                      <div className="grid-12">
                        <div className="field col-4" style={{ marginBottom: 6 }}>
                          <label>Name</label>
                          <input
                            className="input"
                            value={ch.name}
                            onChange={(e) => {
                              const next = [...cfg.alertChannels];
                              next[idx] = { ...ch, name: e.target.value };
                              setCfg({ ...cfg, alertChannels: next });
                            }}
                          />
                        </div>
                        <div className="field col-3" style={{ marginBottom: 6 }}>
                          <label>Type</label>
                          <select
                            className="select"
                            value={ch.kind}
                            onChange={(e) => {
                              const next = [...cfg.alertChannels];
                              next[idx] = { ...ch, kind: e.target.value as AlertChannel['kind'] };
                              setCfg({ ...cfg, alertChannels: next });
                            }}
                          >
                            <option value="ntfy">ntfy</option>
                            <option value="telegram">Telegram</option>
                            <option value="webhook">Webhook</option>
                          </select>
                        </div>
                        <div className="field col-5" style={{ marginBottom: 6 }}>
                          <label>Endpoint URL</label>
                          <input
                            className="input"
                            value={ch.url}
                            placeholder="https://ntfy.example.com"
                            onChange={(e) => {
                              const next = [...cfg.alertChannels];
                              next[idx] = { ...ch, url: e.target.value };
                              setCfg({ ...cfg, alertChannels: next });
                            }}
                          />
                        </div>
                        <div className="field col-5" style={{ marginBottom: 0 }}>
                          <label>{ch.kind === 'telegram' ? 'Chat ID' : 'Topic'}</label>
                          <input
                            className="input"
                            value={ch.kind === 'telegram' ? ch.chatId || '' : ch.topic || ''}
                            onChange={(e) => {
                              const next = [...cfg.alertChannels];
                              next[idx] =
                                ch.kind === 'telegram'
                                  ? { ...ch, chatId: e.target.value }
                                  : { ...ch, topic: e.target.value };
                              setCfg({ ...cfg, alertChannels: next });
                            }}
                          />
                        </div>
                        <div className="field col-5" style={{ marginBottom: 0 }}>
                          <label>Token (encrypted)</label>
                          <input
                            className="input"
                            type="password"
                            value={ch.token || ''}
                            placeholder={ch.hasToken ? '(saved — leave blank to keep)' : 'optional'}
                            onChange={(e) => {
                              const next = [...cfg.alertChannels];
                              next[idx] = { ...ch, token: e.target.value };
                              setCfg({ ...cfg, alertChannels: next });
                            }}
                          />
                        </div>
                        <div
                          className="col-2"
                          style={{
                            display: 'flex',
                            alignItems: 'flex-end',
                            justifyContent: 'flex-end',
                          }}
                        >
                          <button
                            className="btn danger sm"
                            onClick={() =>
                              setCfg({
                                ...cfg,
                                alertChannels: cfg.alertChannels.filter((_, i) => i !== idx),
                              })
                            }
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 4. Upstream Planes Auto-Sync */}
      {planes.length > 0 && (
        <section className="sec">
          <div className="sec-head">
            <h2>Upstream Subscription Auto-Sync</h2>
            <span className="note">Scheduled pull &amp; upsert from external providers</span>
          </div>
          <div className="card">
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Interval</th>
                    <th>Last Sync</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {planes.map((p) => (
                    <tr key={p._id}>
                      <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{p.name}</td>
                      <td className="mono">{p.interval || 360} min</td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        {formatTimeShort(p.lastSyncedAt)}
                      </td>
                      <td>
                        <span className="tag">{p.lastSyncStatus || 'never synced'}</span>
                      </td>
                      <td>
                        <button
                          className="btn sm primary"
                          disabled={busyId === `pl-${p._id}`}
                          onClick={async () => {
                            setBusyId(`pl-${p._id}`);
                            try {
                              const res = await api.syncPlaneNow(p._id);
                              push(
                                res.ok
                                  ? `Synced ${res.synced} nodes from ${p.name}`
                                  : `Sync error: ${res.error}`,
                                res.ok ? 'good' : 'critical',
                              );
                              await load();
                            } finally {
                              setBusyId(null);
                            }
                          }}
                        >
                          <Zap size={11} />
                          {busyId === `pl-${p._id}` ? 'Syncing...' : 'Sync Now'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Add Port Forward Modal */}
      {fwdModal && (
        <div className="modal-backdrop" onClick={() => setFwdModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Add Port Forward Rule (realm)</h3>
              <button className="btn sm" onClick={() => setFwdModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>Rule Name</label>
                <input
                  className="input"
                  value={fwdModal.name}
                  onChange={(e) => setFwdModal({ ...fwdModal, name: e.target.value })}
                  placeholder="SG -> BJ Return"
                />
              </div>
              <div className="field col-6">
                <label>Source Relay Host</label>
                <select
                  className="select"
                  value={fwdModal.hostId}
                  onChange={(e) => setFwdModal({ ...fwdModal, hostId: e.target.value })}
                >
                  {hosts.map((h) => (
                    <option key={h._id} value={h._id}>
                      {h.name} ({h.address})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field col-6">
                <label>Listen Address</label>
                <input
                  className="input"
                  value={fwdModal.listenAddress}
                  onChange={(e) => setFwdModal({ ...fwdModal, listenAddress: e.target.value })}
                />
              </div>
              <div className="field col-6">
                <label>Listen Port</label>
                <input
                  className="input"
                  type="number"
                  value={fwdModal.listenPort}
                  onChange={(e) => setFwdModal({ ...fwdModal, listenPort: Number(e.target.value) })}
                />
              </div>
              <div className="field col-12">
                <label>Target Managed Host (optional — auto-links Topology!)</label>
                <select
                  className="select"
                  value={fwdModal.targetHostId}
                  onChange={(e) => {
                    const dst = hosts.find((h) => h._id === e.target.value);
                    setFwdModal({
                      ...fwdModal,
                      targetHostId: e.target.value,
                      remoteHost: dst ? dst.address : fwdModal.remoteHost,
                    });
                  }}
                >
                  <option value="">-- Custom External Remote Host --</option>
                  {hosts.map((h) => (
                    <option key={h._id} value={h._id}>
                      {h.name} ({h.address})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field col-6">
                <label>Remote Host / IP</label>
                <input
                  className="input"
                  value={fwdModal.remoteHost}
                  onChange={(e) => setFwdModal({ ...fwdModal, remoteHost: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>Remote Port</label>
                <input
                  className="input"
                  type="number"
                  value={fwdModal.remotePort}
                  onChange={(e) => setFwdModal({ ...fwdModal, remotePort: Number(e.target.value) })}
                />
              </div>
              <div className="field col-3">
                <label>Protocol</label>
                <select
                  className="select"
                  value={fwdModal.protocol}
                  onChange={(e) =>
                    setFwdModal({
                      ...fwdModal,
                      protocol: e.target.value as 'tcp+udp' | 'tcp' | 'udp',
                    })
                  }
                >
                  <option value="tcp+udp">TCP + UDP</option>
                  <option value="tcp">TCP only</option>
                  <option value="udp">UDP only</option>
                </select>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setFwdModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void handleAddForward()}>
                Save Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOML Preview Modal */}
      {tomlModal && (
        <div className="modal-backdrop" onClick={() => setTomlModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                {tomlModal.host} · {tomlModal.path}
              </h3>
              <button className="btn sm" onClick={() => setTomlModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="code-box">{tomlModal.toml}</div>
            <div className="modal-foot">
              <button className="btn primary" onClick={() => setTomlModal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
