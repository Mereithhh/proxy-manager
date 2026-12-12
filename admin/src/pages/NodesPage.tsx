import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';

export function NodesPage() {
  const { push } = useToast();
  const [subTab, setSubTab] = useState<'nodes' | 'groups' | 'planes' | 'settings'>('nodes');
  const [nodes, setNodes] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [planes, setPlanes] = useState<any[]>([]);
  const [urlTest, setUrlTest] = useState({ interval: 180, tolerance: 20 });

  const [importOpen, setImportOpen] = useState(false);
  const [importYaml, setImportYaml] = useState('');
  const [nodeModal, setNodeModal] = useState<any | null>(null);
  const [groupModal, setGroupModal] = useState<any | null>(null);
  const [planeModal, setPlaneModal] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const [n, g, p, c] = await Promise.all([
        api.listNodes(),
        api.listGroups(),
        api.listPlanes(),
        api.getUrlTestConfig(),
      ]);
      setNodes(n || []);
      setGroups(g || []);
      setPlanes(p || []);
      if (c) setUrlTest({ interval: c.interval || 180, tolerance: c.tolerance || 20 });
    } catch (err) {
      push(`load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleNodeEnabled = async (n: any) => {
    await api.updateNode(n._id, { enabled: n.enabled === false });
    await load();
    push(`${n.name}: ${n.enabled === false ? 'enabled' : 'disabled'}`, 'good');
  };

  return (
    <div>
      <section className="sec">
        <div className="sec-head">
          <h2>Nodes, Groups & Upstream Providers</h2>
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            {(['nodes', 'groups', 'planes', 'settings'] as const).map((k) => (
              <button
                key={k}
                className="btn sm"
                style={{ textTransform: 'capitalize' }}
                aria-pressed={subTab === k}
                onClick={() => setSubTab(k)}
              >
                {k}
                {k === 'nodes'
                  ? ` (${nodes.length})`
                  : k === 'groups'
                    ? ` (${groups.length})`
                    : k === 'planes'
                      ? ` (${planes.length})`
                      : ''}
              </button>
            ))}
          </div>
        </div>

        {subTab === 'nodes' && (
          <div className="card">
            <div className="card-head">
              <h3>Proxy Nodes</h3>
              <span className="sub">
                {nodes.filter((n) => n.enabled !== false).length} active / {nodes.length} total
              </span>
              <div className="tools">
                <button className="btn sm" onClick={() => setImportOpen(true)}>
                  <Upload size={11} />
                  import yaml
                </button>
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setNodeModal({
                      _id: null,
                      name: '',
                      type: 'vless',
                      tags: '',
                      clashRule: '',
                      note: '',
                      enabled: true,
                    })
                  }
                >
                  <Plus size={11} />
                  add node
                </button>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>name</th>
                    <th>type</th>
                    <th>status</th>
                    <th>tags</th>
                    <th>actions</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((n) => (
                    <tr key={n._id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {n.name}
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {n.type || '·'}
                      </td>
                      <td>
                        <button className="btn sm" onClick={() => void toggleNodeEnabled(n)}>
                          <span className={`dot ${n.enabled !== false ? 'good' : 'muted'}`} />
                          {n.enabled !== false ? 'on' : 'off'}
                        </button>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                          {(n.tags || []).map((tg: string) => (
                            <span key={tg} className="tag">
                              {tg}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn sm"
                            onClick={() =>
                              setNodeModal({
                                ...n,
                                tags: (n.tags || []).join(', '),
                              })
                            }
                          >
                            edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete node "${n.name}"?`)) return;
                              await api.deleteNode(n._id);
                              await load();
                              push(`deleted ${n.name}`, 'good');
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'groups' && (
          <div className="card">
            <div className="card-head">
              <h3>proxy groups</h3>
              <div className="tools">
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setGroupModal({
                      _id: null,
                      name: '',
                      type: 'select',
                      tags: '',
                      sort: 0,
                      proxies: [],
                      use: [],
                    })
                  }
                >
                  <Plus size={11} />
                  add group
                </button>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>name</th>
                    <th>type</th>
                    <th className="num">sort</th>
                    <th>auto tags</th>
                    <th>actions</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g._id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {g.name}
                      </td>
                      <td>
                        <span className="tag accent">{g.type}</span>
                      </td>
                      <td className="num">{g.sort ?? 0}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                          {(g.tags || []).map((tg: string) => (
                            <span key={tg} className="tag">
                              {tg}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn sm"
                            onClick={() =>
                              setGroupModal({
                                ...g,
                                tags: (g.tags || []).join(', '),
                              })
                            }
                          >
                            edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete group "${g.name}"?`)) return;
                              await api.deleteGroup(g._id);
                              await load();
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'planes' && (
          <div className="card">
            <div className="card-head">
              <h3>upstream proxy providers (planes)</h3>
              <div className="tools">
                <button
                  className="btn primary sm"
                  onClick={() => setPlaneModal({ _id: null, name: '', link: '', interval: 1800 })}
                >
                  <Plus size={11} />
                  add provider
                </button>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>name</th>
                    <th className="num">interval (s)</th>
                    <th>actions</th>
                  </tr>
                </thead>
                <tbody>
                  {planes.map((p) => (
                    <tr key={p._id}>
                      <td className="mono" style={{ color: 'var(--ink)' }}>
                        {p.name}
                      </td>
                      <td className="num">{p.interval || 1800}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button className="btn sm" onClick={() => setPlaneModal(p)}>
                            edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete provider "${p.name}"?`)) return;
                              await api.deletePlane(p._id);
                              await load();
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'settings' && (
          <div className="card" style={{ maxWidth: 460 }}>
            <div className="card-head">
              <h3>global url-test parameters</h3>
            </div>
            <div className="field">
              <label>url-test interval (seconds)</label>
              <input
                className="input"
                type="number"
                value={urlTest.interval}
                onChange={(e) => setUrlTest({ ...urlTest, interval: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>url-test tolerance (ms)</label>
              <input
                className="input"
                type="number"
                value={urlTest.tolerance}
                onChange={(e) => setUrlTest({ ...urlTest, tolerance: Number(e.target.value) })}
              />
            </div>
            <button
              className="btn primary"
              onClick={async () => {
                await api.updateUrlTestConfig(urlTest);
                push('saved url-test config', 'good');
              }}
            >
              save settings
            </button>
          </div>
        )}
      </section>

      {/* Import YAML Modal */}
      {importOpen && (
        <div className="modal-backdrop" onClick={() => setImportOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>import nodes from clash yaml</h3>
              <button className="btn sm" onClick={() => setImportOpen(false)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>paste clash yaml (proxies: [...])</label>
              <textarea
                className="textarea"
                rows={10}
                value={importYaml}
                onChange={(e) => setImportYaml(e.target.value)}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setImportOpen(false)}>
                cancel
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  await api.importNodes(importYaml);
                  setImportOpen(false);
                  setImportYaml('');
                  await load();
                  push('imported nodes', 'good');
                }}
              >
                import
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Node Modal */}
      {nodeModal && (
        <div className="modal-backdrop" onClick={() => setNodeModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{nodeModal._id ? `edit node · ${nodeModal.name}` : 'new node'}</h3>
              <button className="btn sm" onClick={() => setNodeModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>name</label>
                <input
                  className="input"
                  value={nodeModal.name}
                  onChange={(e) => setNodeModal({ ...nodeModal, name: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>type</label>
                <input
                  className="input"
                  value={nodeModal.type || ''}
                  onChange={(e) => setNodeModal({ ...nodeModal, type: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>tags (comma)</label>
                <input
                  className="input"
                  value={nodeModal.tags}
                  onChange={(e) => setNodeModal({ ...nodeModal, tags: e.target.value })}
                />
              </div>
              <div className="field col-12">
                <label>clash proxy yaml</label>
                <textarea
                  className="textarea"
                  rows={10}
                  value={nodeModal.clashRule || ''}
                  onChange={(e) => setNodeModal({ ...nodeModal, clashRule: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setNodeModal(null)}>
                cancel
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  const payload = {
                    name: nodeModal.name,
                    type: nodeModal.type,
                    clashRule: nodeModal.clashRule,
                    enabled: nodeModal.enabled !== false,
                    tags: String(nodeModal.tags || '')
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  };
                  if (nodeModal._id) {
                    await api.updateNode(nodeModal._id, payload);
                  } else {
                    await api.createNode(payload);
                  }
                  setNodeModal(null);
                  await load();
                  push(`saved node ${payload.name}`, 'good');
                }}
              >
                save node
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Group Modal */}
      {groupModal && (
        <div className="modal-backdrop" onClick={() => setGroupModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{groupModal._id ? `edit group · ${groupModal.name}` : 'new group'}</h3>
              <button className="btn sm" onClick={() => setGroupModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-5">
                <label>name</label>
                <input
                  className="input"
                  value={groupModal.name}
                  onChange={(e) => setGroupModal({ ...groupModal, name: e.target.value })}
                />
              </div>
              <div className="field col-4">
                <label>type</label>
                <select
                  className="select"
                  value={groupModal.type}
                  onChange={(e) => setGroupModal({ ...groupModal, type: e.target.value })}
                >
                  <option value="select">select</option>
                  <option value="url-test">url-test</option>
                  <option value="fallback">fallback</option>
                  <option value="load-balance">load-balance</option>
                  <option value="relay">relay</option>
                </select>
              </div>
              <div className="field col-3">
                <label>sort</label>
                <input
                  className="input"
                  type="number"
                  value={groupModal.sort ?? 0}
                  onChange={(e) => setGroupModal({ ...groupModal, sort: Number(e.target.value) })}
                />
              </div>
              <div className="field col-12">
                <label>match node tags (comma separated)</label>
                <input
                  className="input"
                  value={groupModal.tags}
                  onChange={(e) => setGroupModal({ ...groupModal, tags: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setGroupModal(null)}>
                cancel
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  const payload = {
                    name: groupModal.name,
                    type: groupModal.type,
                    sort: Number(groupModal.sort) || 0,
                    proxies: groupModal.proxies || [],
                    use: groupModal.use || [],
                    tags: String(groupModal.tags || '')
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  };
                  if (groupModal._id) {
                    await api.updateGroup(groupModal._id, payload);
                  } else {
                    await api.createGroup(payload);
                  }
                  setGroupModal(null);
                  await load();
                  push(`saved group ${payload.name}`, 'good');
                }}
              >
                save group
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Plane Modal */}
      {planeModal && (
        <div className="modal-backdrop" onClick={() => setPlaneModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{planeModal._id ? `edit provider · ${planeModal.name}` : 'new provider'}</h3>
              <button className="btn sm" onClick={() => setPlaneModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>name</label>
              <input
                className="input"
                value={planeModal.name}
                onChange={(e) => setPlaneModal({ ...planeModal, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>subscription url</label>
              <input
                className="input"
                value={planeModal.link}
                onChange={(e) => setPlaneModal({ ...planeModal, link: e.target.value })}
              />
            </div>
            <div className="field">
              <label>update interval (s)</label>
              <input
                className="input"
                type="number"
                value={planeModal.interval || 1800}
                onChange={(e) => setPlaneModal({ ...planeModal, interval: Number(e.target.value) })}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setPlaneModal(null)}>
                cancel
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  if (planeModal._id) {
                    await api.updatePlane(planeModal._id, planeModal);
                  } else {
                    await api.createPlane(planeModal);
                  }
                  setPlaneModal(null);
                  await load();
                  push(`saved provider ${planeModal.name}`, 'good');
                }}
              >
                save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
