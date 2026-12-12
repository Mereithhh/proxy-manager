import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Copy,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';
import {
  copyText,
  formatBytes,
  formatRateBps,
  formatTimeShort,
  formatUptime,
} from '../utils/format';

interface HostItem {
  _id: string;
  name: string;
  region: string;
  address: string;
  sshPort: number;
  sshUser: string;
  role: 'egress' | 'relay' | 'router' | 'gateway';
  engine: 'sing-box' | 'mihomo';
  controllerUrl: string;
  hasControllerSecret?: boolean;
  tags: string[];
  enabled: boolean;
  note: string;
  setupConfig?: {
    protocol: 'vless-reality' | 'hysteria2' | 'shadowsocks';
    listenPort: number;
    decoyDomain: string;
    sni: string;
    clashApiPort: number;
    clashApiBind: string;
    v2rayApiPort: number;
    blockPrivateIp: boolean;
    enableBbr: boolean;
    publicKey?: string;
    shortId?: string;
  };
  lastStatus?: {
    online?: boolean;
    checkedAt?: string;
    engineVersion?: string;
    detectedEngine?: string;
    mode?: string;
    uptimeSec?: number;
    load1?: number;
    memUsedMb?: number;
    memTotalMb?: number;
    diskPercent?: number;
    activeConnections?: number;
    uploadRateBps?: number;
    downloadRateBps?: number;
    totalUploadBytes?: number;
    totalDownloadBytes?: number;
    proxyCount?: number;
    ruleCount?: number;
    error?: string;
  };
}

const EMPTY_FORM = {
  name: '',
  region: 'SG',
  address: '',
  sshPort: 22,
  sshUser: 'root',
  role: 'egress' as const,
  engine: 'sing-box' as const,
  controllerUrl: '',
  controllerSecret: '',
  tags: '',
  note: '',
  listenPort: 23973,
  decoyDomain: 'www.microsoft.com',
  sni: 'www.microsoft.com',
  clashApiPort: 9090,
  clashApiBind: '127.0.0.1',
  blockPrivateIp: true,
  enableBbr: true,
};

export function HostsPage({ isAdmin = true }: { isAdmin?: boolean }) {
  const { push } = useToast();
  const [hosts, setHosts] = useState<HostItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  // Setup modal state
  const [setupHost, setSetupHost] = useState<HostItem | null>(null);
  const [setupMode, setSetupMode] = useState<'agent-only' | 'full'>('agent-only');
  const [setupPkg, setSetupPkg] = useState<{
    oneLiner: string;
    scriptPreview: string;
    expiresAt: string;
  } | null>(null);
  const [sshLog, setSshLog] = useState<string>('');
  const [sshRunning, setSshRunning] = useState(false);

  // Direct Controller API Inspector state
  const [inspectHost, setInspectHost] = useState<HostItem | null>(null);
  const [inspectTab, setInspectTab] = useState<'proxies' | 'connections'>('proxies');
  const [proxiesData, setProxiesData] = useState<Record<string, any>>({});
  const [connsData, setConnsData] = useState<{
    downloadTotal: number;
    uploadTotal: number;
    connections: any[];
  }>({ downloadTotal: 0, uploadTotal: 0, connections: [] });
  const [delays, setDelays] = useState<Record<string, string>>({});
  const [inspectLoading, setInspectLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setHosts(await api.listHosts());
    } catch (err) {
      push(`failed to load hosts: ${(err as Error).message}`, 'critical');
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const openEdit = (h: HostItem) => {
    setEditId(h._id);
    setForm({
      name: h.name,
      region: h.region || '',
      address: h.address,
      sshPort: h.sshPort || 22,
      sshUser: h.sshUser || 'root',
      role: h.role as any,
      engine: h.engine as any,
      controllerUrl: h.controllerUrl || '',
      controllerSecret: '',
      tags: (h.tags || []).join(', '),
      note: h.note || '',
      listenPort: h.setupConfig?.listenPort || 23973,
      decoyDomain: h.setupConfig?.decoyDomain || 'www.microsoft.com',
      sni: h.setupConfig?.sni || 'www.microsoft.com',
      clashApiPort: h.setupConfig?.clashApiPort || 9090,
      clashApiBind: h.setupConfig?.clashApiBind || '127.0.0.1',
      blockPrivateIp: h.setupConfig?.blockPrivateIp ?? true,
      enableBbr: h.setupConfig?.enableBbr ?? true,
    });
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.address.trim()) {
      push('host name and address are required', 'critical');
      return;
    }
    const payload = {
      name: form.name.trim(),
      region: form.region.trim(),
      address: form.address.trim(),
      sshPort: Number(form.sshPort) || 22,
      sshUser: form.sshUser.trim() || 'root',
      role: form.role,
      engine: form.engine,
      controllerUrl: form.controllerUrl.trim(),
      controllerSecret: form.controllerSecret.trim() || undefined,
      tags: form.tags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      note: form.note,
      setupConfig: {
        protocol: 'vless-reality',
        listenPort: Number(form.listenPort) || 23973,
        decoyDomain: form.decoyDomain.trim() || 'www.microsoft.com',
        sni: form.sni.trim() || form.decoyDomain.trim() || 'www.microsoft.com',
        clashApiPort: Number(form.clashApiPort) || 9090,
        clashApiBind: form.clashApiBind.trim() || '127.0.0.1',
        v2rayApiPort: 10085,
        blockPrivateIp: form.blockPrivateIp,
        enableBbr: form.enableBbr,
      },
    };
    try {
      if (editId) {
        await api.updateHost(editId, payload);
        push(`updated host ${form.name}`, 'good');
      } else {
        await api.createHost(payload);
        push(`registered host ${form.name}`, 'good');
      }
      setShowForm(false);
      await load();
    } catch (err) {
      push(`save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleProbe = async (h: HostItem) => {
    try {
      const st = await api.probeHost(h._id);
      await load();
      push(
        st.online
          ? `${h.name}: online (${st.engineVersion || st.detectedEngine})`
          : `${h.name}: offline (${st.error || 'unreachable'})`,
        st.online ? 'good' : 'critical',
      );
    } catch (err) {
      push(`probe failed: ${(err as Error).message}`, 'critical');
    }
  };

  const openSetup = async (h: HostItem, mode: 'agent-only' | 'full' = 'agent-only') => {
    setSetupHost(h);
    setSetupMode(mode);
    setSetupPkg(null);
    setSshLog('');
    try {
      const pkg = await api.generateSetupPackage(h._id, window.location.origin, mode);
      setSetupPkg(pkg);
    } catch (err) {
      push(`setup script generation failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleRunSsh = async () => {
    if (!setupHost) return;
    setSshRunning(true);
    setSshLog(`connecting via SSH (${setupMode}) and running setup script...`);
    try {
      const res = await api.runSshSetup(setupHost._id, window.location.origin, setupMode);
      setSshLog(
        `exit: ${res.ok ? 'OK' : 'FAILED'}\n\n--- STDOUT ---\n${res.stdout}\n${res.stderr ? `\n--- STDERR ---\n${res.stderr}` : ''}`,
      );
      if (res.ok) {
        push(`SSH setup completed on ${setupHost.name}`, 'good');
        await load();
      } else {
        push('SSH setup returned error', 'critical');
      }
    } catch (err) {
      setSshLog(`SSH error: ${(err as Error).message}`);
    } finally {
      setSshRunning(false);
    }
  };

  const openInspector = async (h: HostItem) => {
    setInspectHost(h);
    setInspectTab('proxies');
    setDelays({});
    await loadInspectorData(h);
  };

  const loadInspectorData = async (h: HostItem) => {
    setInspectLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        api.getHostProxies(h._id),
        api.getHostConnections(h._id),
      ]);
      setProxiesData(pRes.proxies || {});
      setConnsData({
        downloadTotal: cRes.downloadTotal || 0,
        uploadTotal: cRes.uploadTotal || 0,
        connections: cRes.connections || [],
      });
    } catch (err) {
      push(`controller API error: ${(err as Error).message}`, 'critical');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleDelayTest = async (proxyName: string) => {
    if (!inspectHost) return;
    setDelays((prev) => ({ ...prev, [proxyName]: '...' }));
    try {
      const res = await api.testHostProxyDelay(inspectHost._id, proxyName);
      setDelays((prev) => ({
        ...prev,
        [proxyName]: res.delay ? `${res.delay} ms` : res.message || 'timeout',
      }));
    } catch {
      setDelays((prev) => ({ ...prev, [proxyName]: 'err' }));
    }
  };

  const handleSelectProxy = async (groupName: string, proxyName: string) => {
    if (!inspectHost) return;
    try {
      await api.selectHostProxy(inspectHost._id, groupName, proxyName);
      push(`${groupName} -> ${proxyName}`, 'good');
      await loadInspectorData(inspectHost);
    } catch (err) {
      push(`switch failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleCloseConn = async (connId: string) => {
    if (!inspectHost) return;
    try {
      await api.closeHostConnection(inspectHost._id, connId);
      await loadInspectorData(inspectHost);
    } catch (err) {
      push(`close failed: ${(err as Error).message}`, 'critical');
    }
  };

  const groupsOnly = Object.values(proxiesData).filter(
    (p: any) => Array.isArray(p?.all) && p.all.length > 0,
  );

  return (
    <div>
      <section className="sec">
        <div className="sec-head">
          <h2>Managed Hosts</h2>
          <span className="note">
            {hosts.length} hosts configured · direct sing-box & Clash API
          </span>
          <button
            className="btn sm"
            onClick={async () => {
              await api.probeAllHosts();
              await load();
              push('Probed all hosts', 'good');
            }}
          >
            <Radio size={13} />
            Probe All
          </button>
          {isAdmin && (
            <button className="btn primary sm" onClick={openCreate}>
              <Plus size={13} />
              Add Host
            </button>
          )}
        </div>

        {loading && hosts.length === 0 ? (
          <div className="empty-box">loading hosts...</div>
        ) : hosts.length === 0 ? (
          <div className="empty-box">
            no hosts yet — add your VPS or OpenWrt/mihomo router to connect its Clash/sing-box API
            or run one-click setup
          </div>
        ) : (
          <div className="grid-12">
            {hosts.map((h) => {
              const st = h.lastStatus || {};
              return (
                <div key={h._id} className="card col-6">
                  <div className="card-head">
                    <span className={`dot ${st.online ? 'good' : 'critical'}`} />
                    <h3 className="mono">{h.name}</h3>
                    <span className="tag">{h.region || '·'}</span>
                    <span className="tag accent">{h.engine}</span>
                    <span className="tag">{h.role}</span>
                    <div className="tools">
                      <button className="btn sm" onClick={() => void handleProbe(h)}>
                        <Activity size={12} />
                        Probe
                      </button>
                      {h.controllerUrl && (
                        <button className="btn sm" onClick={() => void openInspector(h)}>
                          <Server size={12} />
                          API
                        </button>
                      )}
                      {isAdmin && (
                        <>
                          <button className="btn primary sm" onClick={() => void openSetup(h)}>
                            <Terminal size={12} />
                            Setup
                          </button>
                          <button className="btn sm" onClick={() => openEdit(h)}>
                            Edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete host ${h.name}?`)) return;
                              await api.deleteHost(h._id);
                              await load();
                              push(`deleted ${h.name}`, 'good');
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div
                    className="mono"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: 8,
                      fontSize: 11,
                      padding: '8px 0',
                      borderTop: '1px solid var(--line)',
                      borderBottom: '1px solid var(--line)',
                    }}
                  >
                    <div>
                      <div className="lbl">address</div>
                      <div style={{ color: 'var(--ink)' }}>{h.address}</div>
                    </div>
                    <div>
                      <div className="lbl">version</div>
                      <div>{st.engineVersion || '·'}</div>
                    </div>
                    <div>
                      <div className="lbl">conns / proxies</div>
                      <div>
                        {st.activeConnections ?? '·'} / {st.proxyCount ?? '·'}
                      </div>
                    </div>
                    <div>
                      <div className="lbl">throughput</div>
                      <div>
                        ↓ {formatRateBps(st.downloadRateBps)} · ↑ {formatRateBps(st.uploadRateBps)}
                      </div>
                    </div>
                  </div>

                  <div
                    className="mono"
                    style={{
                      display: 'flex',
                      gap: 14,
                      fontSize: 10.5,
                      color: 'var(--ink-3)',
                      marginTop: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>mem: {st.memTotalMb ? `${st.memUsedMb}/${st.memTotalMb} MB` : '·'}</span>
                    <span>disk: {st.diskPercent != null ? `${st.diskPercent}%` : '·'}</span>
                    <span>load: {st.load1 ?? '·'}</span>
                    <span>up: {formatUptime(st.uptimeSec)}</span>
                    <span>
                      total:{' '}
                      {formatBytes((st.totalUploadBytes || 0) + (st.totalDownloadBytes || 0))}
                    </span>
                    <span style={{ marginLeft: 'auto' }}>
                      {st.error ? (
                        <span style={{ color: 'var(--critical)' }}>{st.error.slice(0, 48)}</span>
                      ) : (
                        `checked ${formatTimeShort(st.checkedAt)}`
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add / Edit Host Modal */}
      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{editId ? 'edit host' : 'register managed host'}</h3>
              <button className="btn sm" onClick={() => setShowForm(false)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>host name</label>
                <input
                  className="input"
                  value={form.name}
                  placeholder="e.g. sg-egress-01"
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>region</label>
                <input
                  className="input"
                  value={form.region}
                  onChange={(e) => setForm({ ...form, region: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>engine</label>
                <select
                  className="select"
                  value={form.engine}
                  onChange={(e) => setForm({ ...form, engine: e.target.value as any })}
                >
                  <option value="sing-box">sing-box</option>
                  <option value="mihomo">mihomo / clash</option>
                </select>
              </div>
              <div className="field col-6">
                <label>host address (ip / domain)</label>
                <input
                  className="input"
                  value={form.address}
                  placeholder="203.0.113.10 or node.example.com"
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>ssh port</label>
                <input
                  className="input"
                  type="number"
                  value={form.sshPort}
                  onChange={(e) => setForm({ ...form, sshPort: Number(e.target.value) })}
                />
              </div>
              <div className="field col-3">
                <label>role</label>
                <select
                  className="select"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as any })}
                >
                  <option value="egress">egress</option>
                  <option value="relay">relay</option>
                  <option value="router">router (openclash)</option>
                  <option value="gateway">gateway</option>
                </select>
              </div>
              <div className="field col-6">
                <label>clash / sing-box controller url</label>
                <input
                  className="input"
                  value={form.controllerUrl}
                  placeholder="http://100.64.0.1:9090"
                  onChange={(e) => setForm({ ...form, controllerUrl: e.target.value })}
                />
              </div>
              <div className="field col-6">
                <label>controller bearer secret (encrypted at rest)</label>
                <input
                  className="input"
                  type="password"
                  value={form.controllerSecret}
                  placeholder={editId ? '(leave blank to keep existing)' : 'secret'}
                  onChange={(e) => setForm({ ...form, controllerSecret: e.target.value })}
                />
              </div>
              <div className="field col-4">
                <label>setup listen port</label>
                <input
                  className="input"
                  type="number"
                  value={form.listenPort}
                  onChange={(e) => setForm({ ...form, listenPort: Number(e.target.value) })}
                />
              </div>
              <div className="field col-4">
                <label>reality decoy / sni</label>
                <input
                  className="input"
                  value={form.decoyDomain}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      decoyDomain: e.target.value,
                      sni: e.target.value,
                    })
                  }
                />
              </div>
              <div className="field col-4">
                <label>tags (comma separated)</label>
                <input
                  className="input"
                  value={form.tags}
                  placeholder="sg, ai, netflix"
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                />
              </div>
            </div>
            <div className="mono" style={{ display: 'flex', gap: 18, fontSize: 11, marginTop: 4 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.blockPrivateIp}
                  onChange={(e) => setForm({ ...form, blockPrivateIp: e.target.checked })}
                />
                block private / tailnet IPs on public inbound
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.enableBbr}
                  onChange={(e) => setForm({ ...form, enableBbr: e.target.checked })}
                />
                enable BBR + fq tuning
              </label>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setShowForm(false)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void handleSave()}>
                save host
              </button>
            </div>
          </div>
        </div>
      )}

      {/* One-Click Machine Setup Modal */}
      {setupHost && (
        <div className="modal-backdrop" onClick={() => setSetupHost(null)}>
          <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                Host Setup · {setupHost.name} ({setupHost.address})
              </h3>
              <button className="btn sm" onClick={() => setSetupHost(null)}>
                <X size={12} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              <button
                className="btn sm"
                aria-pressed={setupMode === 'agent-only'}
                onClick={() => void openSetup(setupHost, 'agent-only')}
              >
                Adopt Existing Host (Agent-Only, Zero Overwrite)
              </button>
              <button
                className="btn sm"
                aria-pressed={setupMode === 'full'}
                onClick={() => void openSetup(setupHost, 'full')}
              >
                Fresh VPS Provision (sing-box 1.14 + BBR + Reality)
              </button>
            </div>
            {!setupPkg ? (
              <div className="empty-box">generating signed setup script...</div>
            ) : (
              <div>
                <div className="field">
                  <label>
                    one-line install command (expires {formatTimeShort(setupPkg.expiresAt)})
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="input" readOnly value={setupPkg.oneLiner} />
                    <button
                      className="btn primary"
                      onClick={async () => {
                        await copyText(setupPkg.oneLiner);
                        push('copied setup command', 'good');
                      }}
                    >
                      <Copy size={11} />
                      copy
                    </button>
                    <button
                      className="btn"
                      disabled={sshRunning}
                      onClick={() => void handleRunSsh()}
                    >
                      <Play size={11} />
                      {sshRunning ? 'running ssh...' : 'run via ssh'}
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label>
                    idempotent bash script preview (BBR + sing-box 1.14 + Reality keygen + clash_api
                    + v2ray_api + 60s heartbeat + auto-node callback)
                  </label>
                  <div className="code-box">{setupPkg.scriptPreview}</div>
                </div>
                {sshLog && (
                  <div className="field">
                    <label>ssh execution output</label>
                    <div className="code-box" style={{ maxHeight: 200 }}>
                      {sshLog}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Direct sing-box / Clash API Inspector Modal */}
      {inspectHost && (
        <div className="modal-backdrop" onClick={() => setInspectHost(null)}>
          <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                controller api · {inspectHost.name} ({inspectHost.controllerUrl})
              </h3>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="btn sm"
                  aria-pressed={inspectTab === 'proxies'}
                  onClick={() => setInspectTab('proxies')}
                >
                  proxies ({groupsOnly.length} groups)
                </button>
                <button
                  className="btn sm"
                  aria-pressed={inspectTab === 'connections'}
                  onClick={() => setInspectTab('connections')}
                >
                  connections ({connsData.connections.length})
                </button>
                <button
                  className="btn sm"
                  onClick={async () => {
                    await api.reloadHostConfig(inspectHost._id);
                    push('triggered config reload', 'good');
                  }}
                >
                  reload config
                </button>
                <button className="btn sm" onClick={() => void loadInspectorData(inspectHost)}>
                  <RefreshCw size={11} />
                </button>
                <button className="btn sm" onClick={() => setInspectHost(null)}>
                  <X size={12} />
                </button>
              </div>
            </div>

            {inspectLoading ? (
              <div className="empty-box">querying remote controller API...</div>
            ) : inspectTab === 'proxies' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {groupsOnly.length === 0 ? (
                  <div className="empty-box">
                    no selector/url-test groups exposed on this controller
                  </div>
                ) : (
                  groupsOnly.map((g: any) => (
                    <div
                      key={g.name}
                      style={{
                        border: '1px solid var(--line)',
                        padding: 10,
                        background: 'var(--recessed)',
                      }}
                    >
                      <div
                        className="mono"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <strong style={{ color: 'var(--ink)' }}>{g.name}</strong>
                        <span className="tag">{g.type}</span>
                        <span className="tag accent">now: {g.now || '·'}</span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {(g.all || []).map((member: string) => {
                          const active = g.now === member;
                          return (
                            <div key={member} style={{ display: 'inline-flex', gap: 2 }}>
                              <button
                                className="btn sm"
                                aria-pressed={active}
                                onClick={() => void handleSelectProxy(g.name, member)}
                              >
                                {member}
                                {delays[member] ? ` (${delays[member]})` : ''}
                              </button>
                              <button
                                className="btn sm"
                                title="test delay"
                                onClick={() => void handleDelayTest(member)}
                              >
                                ms
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div>
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--ink-3)',
                    marginBottom: 8,
                  }}
                >
                  total ↓ {formatBytes(connsData.downloadTotal)} · ↑{' '}
                  {formatBytes(connsData.uploadTotal)} · {connsData.connections.length} active
                </div>
                <div className="tbl-wrap" style={{ maxHeight: 420 }}>
                  <table className="data">
                    <thead>
                      <tr>
                        <th>host / dst</th>
                        <th>rule</th>
                        <th>chain</th>
                        <th className="num">down / up</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {connsData.connections.slice(0, 80).map((c: any) => (
                        <tr key={c.id}>
                          <td className="mono" style={{ color: 'var(--ink)' }}>
                            {c.metadata?.host || c.metadata?.destinationIP}:
                            {c.metadata?.destinationPort}
                          </td>
                          <td className="mono" style={{ fontSize: 10.5 }}>
                            {c.rule}
                          </td>
                          <td className="mono" style={{ fontSize: 10.5 }}>
                            {(c.chains || []).join(' ← ')}
                          </td>
                          <td className="num">
                            {formatBytes(c.download)} / {formatBytes(c.upload)}
                          </td>
                          <td>
                            <button
                              className="btn danger sm"
                              onClick={() => void handleCloseConn(c.id)}
                            >
                              kill
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
