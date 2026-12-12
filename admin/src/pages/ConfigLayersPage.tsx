import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, Layers, Play, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';

interface ConfigLayerItem {
  _id: string;
  name: string;
  kind: 'base' | 'dns' | 'rules' | 'patch';
  description: string;
  content: string;
  rules: string[];
  position: 'prepend' | 'append';
  priority: number;
  builtIn?: boolean;
}

interface TemplateItem {
  _id: string;
  name: string;
  desc: string;
  type: string;
  content: string;
  baseGroupName: string;
  autoTestGroupName: string;
  mode?: 'raw' | 'layered';
  parentTemplateId?: string;
  layerIds?: string[];
  targetRemaps?: Record<string, string>;
  extraRulesPrepend?: string[];
  extraRulesAppend?: string[];
  overrideYaml?: string;
}

export function ConfigLayersPage() {
  const { push } = useToast();
  const [subTab, setSubTab] = useState<'templates' | 'layers' | 'simulator'>('templates');
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [layers, setLayers] = useState<ConfigLayerItem[]>([]);

  // Template editor modal
  const [tplModal, setTplModal] = useState<{
    id: string | null;
    name: string;
    desc: string;
    mode: 'raw' | 'layered';
    baseGroupName: string;
    autoTestGroupName: string;
    content: string;
    parentTemplateId: string;
    layerIds: string[];
    targetRemapsText: string;
    extraRulesPrependText: string;
    extraRulesAppendText: string;
    overrideYaml: string;
  } | null>(null);

  // Layer editor modal
  const [layerModal, setLayerModal] = useState<{
    id: string | null;
    name: string;
    kind: 'base' | 'dns' | 'rules' | 'patch';
    description: string;
    position: 'prepend' | 'append';
    priority: number;
    content: string;
    rulesText: string;
  } | null>(null);

  // Preview modal
  const [previewData, setPreviewData] = useState<{
    title: string;
    yamlString: string;
    singboxJson?: string;
    singboxOk?: boolean;
    singboxError?: string;
    appliedLayers: string[];
    warnings: string[];
    tab: 'clash' | 'singbox';
  } | null>(null);

  // Route simulator state
  const [simTplId, setSimTplId] = useState('');
  const [simUrls, setSimUrls] = useState(
    'https://claude.ai/\nhttps://chatgpt.com/\nhttps://www.baidu.com/\nhttps://v.qq.com/\nhttps://www.dbs.com.sg/\nhttp://100.64.0.8:41889',
  );
  const [simResults, setSimResults] = useState<
    Array<{
      input: string;
      host: string;
      port: number;
      matched: boolean;
      ruleIndex: number;
      matchedRule: string;
      target: string;
      note?: string;
    }>
  >([]);

  const load = useCallback(async () => {
    try {
      const [t, l] = await Promise.all([api.listTemplates(), api.listLayers()]);
      setTemplates(t || []);
      setLayers(l || []);
      if (!simTplId && t?.length) setSimTplId(t[0]._id);
    } catch (err) {
      push(`load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push, simTplId]);

  useEffect(() => {
    void load();
  }, [load]);

  const parseRemaps = (text: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of text.split('\n')) {
      const [k, v] = line.split('=').map((s) => s?.trim());
      if (k && v) out[k] = v;
    }
    return out;
  };

  const openEditTemplate = (t: TemplateItem) => {
    const remapsText = Object.entries(t.targetRemaps || {})
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    setTplModal({
      id: t._id,
      name: t.name,
      desc: t.desc || '',
      mode: t.mode || 'raw',
      baseGroupName: t.baseGroupName || 'PROXY',
      autoTestGroupName: t.autoTestGroupName || '♻️自动测速',
      content: t.content || '',
      parentTemplateId: t.parentTemplateId || '',
      layerIds: t.layerIds || [],
      targetRemapsText: remapsText,
      extraRulesPrependText: (t.extraRulesPrepend || []).join('\n'),
      extraRulesAppendText: (t.extraRulesAppend || []).join('\n'),
      overrideYaml: t.overrideYaml || '',
    });
  };

  const buildTplPayload = () => {
    if (!tplModal) return null;
    return {
      name: tplModal.name.trim(),
      desc: tplModal.desc.trim(),
      type: 'clash',
      mode: tplModal.mode,
      baseGroupName: tplModal.baseGroupName.trim() || 'PROXY',
      autoTestGroupName: tplModal.autoTestGroupName.trim() || '♻️自动测速',
      content: tplModal.content,
      parentTemplateId: tplModal.parentTemplateId || undefined,
      layerIds: tplModal.layerIds,
      targetRemaps: parseRemaps(tplModal.targetRemapsText),
      extraRulesPrepend: tplModal.extraRulesPrependText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      extraRulesAppend: tplModal.extraRulesAppendText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      overrideYaml: tplModal.overrideYaml,
    };
  };

  const handleSaveTemplate = async () => {
    const payload = buildTplPayload();
    if (!payload || !payload.name) return;
    try {
      if (tplModal?.id) {
        await api.updateTemplate(tplModal.id, payload);
        push(`updated template ${payload.name}`, 'good');
      } else {
        await api.createTemplate(payload);
        push(`created template ${payload.name}`, 'good');
      }
      setTplModal(null);
      await load();
    } catch (err) {
      push(`save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handlePreviewTemplate = async (dto: Record<string, unknown>, title: string) => {
    try {
      const res = await api.previewTemplate(dto);
      setPreviewData({
        title,
        yamlString: res.yamlString,
        singboxJson: res.singboxJson,
        singboxOk: res.singboxOk,
        singboxError: res.singboxError,
        appliedLayers: res.appliedLayers || [],
        warnings: res.warnings || [],
        tab: 'clash',
      });
    } catch (err) {
      push(`preview failed: ${(err as Error).message}`, 'critical');
    }
  };

  const handleValidateTemplate = async (t: TemplateItem) => {
    try {
      const res = await api.validateTemplate(t._id);
      push(
        res.valid
          ? `${t.name}: Clash + sing-box PASS (${(res.appliedLayers || []).join(' → ')})`
          : `${t.name}: FAIL — ${JSON.stringify(res.clash?.errors || res.singbox?.error)}`,
        res.valid ? 'good' : 'critical',
      );
    } catch (err) {
      push(`validate error: ${(err as Error).message}`, 'critical');
    }
  };

  const handleSaveLayer = async () => {
    if (!layerModal || !layerModal.name.trim()) return;
    const payload = {
      name: layerModal.name.trim(),
      kind: layerModal.kind,
      description: layerModal.description.trim(),
      position: layerModal.position,
      priority: Number(layerModal.priority) || 100,
      content: layerModal.kind === 'rules' ? '' : layerModal.content,
      rules:
        layerModal.kind === 'rules'
          ? layerModal.rulesText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
    };
    try {
      if (layerModal.id) {
        await api.updateLayer(layerModal.id, payload);
        push(`updated layer ${payload.name}`, 'good');
      } else {
        await api.createLayer(payload);
        push(`created layer ${payload.name}`, 'good');
      }
      setLayerModal(null);
      await load();
    } catch (err) {
      push(`save layer failed: ${(err as Error).message}`, 'critical');
    }
  };

  const runSimulation = async () => {
    const urls = simUrls
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!simTplId || urls.length === 0) return;
    try {
      const res = await api.routeTest({ templateId: simTplId, urls });
      setSimResults(res || []);
    } catch (err) {
      push(`route test failed: ${(err as Error).message}`, 'critical');
    }
  };

  return (
    <div>
      <section className="sec">
        <div className="sec-head">
          <h2>Layered Config & Route Workbench</h2>
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button
              className="btn sm"
              aria-pressed={subTab === 'templates'}
              onClick={() => setSubTab('templates')}
            >
              Templates ({templates.length})
            </button>
            <button
              className="btn sm"
              aria-pressed={subTab === 'layers'}
              onClick={() => setSubTab('layers')}
            >
              <Layers size={13} />
              Reusable Layers ({layers.length})
            </button>
            <button
              className="btn sm"
              aria-pressed={subTab === 'simulator'}
              onClick={() => setSubTab('simulator')}
            >
              <Play size={13} />
              Route Simulator
            </button>
          </div>
        </div>

        {/* Templates Tab */}
        {subTab === 'templates' && (
          <div className="card">
            <div className="card-head">
              <h3>Subscription Templates</h3>
              <span className="sub">Supports legacy raw YAML & v2 layered inheritance</span>
              <div className="tools">
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setTplModal({
                      id: null,
                      name: '',
                      desc: '',
                      mode: 'layered',
                      baseGroupName: 'PROXY',
                      autoTestGroupName: '♻️自动测速',
                      content: '',
                      parentTemplateId: '',
                      layerIds: [],
                      targetRemapsText: '',
                      extraRulesPrependText: '',
                      extraRulesAppendText: '',
                      overrideYaml: '',
                    })
                  }
                >
                  <Plus size={13} />
                  New Template
                </button>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Mode</th>
                    <th>Base / Auto Group</th>
                    <th>Layers / Description</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map((t) => (
                    <tr key={t._id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {t.name}
                      </td>
                      <td>
                        <span className={`tag ${t.mode === 'layered' ? 'accent' : ''}`}>
                          {t.mode || 'raw'}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {t.baseGroupName || 'PROXY'} · {t.autoTestGroupName || '♻️自动测速'}
                      </td>
                      <td style={{ fontSize: 11.5 }}>
                        {t.mode === 'layered'
                          ? `${t.layerIds?.length || 0} layers${t.parentTemplateId ? ' + parent' : ''}${t.desc ? ` — ${t.desc}` : ''}`
                          : t.desc || '·'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn sm"
                            onClick={() => void handlePreviewTemplate(t as any, t.name)}
                          >
                            <Eye size={11} />
                            preview
                          </button>
                          <button className="btn sm" onClick={() => void handleValidateTemplate(t)}>
                            <CheckCircle2 size={11} />
                            validate
                          </button>
                          <button className="btn sm" onClick={() => openEditTemplate(t)}>
                            edit
                          </button>
                          {t.name !== 'default' && (
                            <button
                              className="btn danger sm"
                              onClick={async () => {
                                if (!confirm(`Delete template "${t.name}"?`)) return;
                                await api.deleteTemplate(t._id);
                                await load();
                                push(`deleted ${t.name}`, 'good');
                              }}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Reusable Layers Tab */}
        {subTab === 'layers' && (
          <div className="card">
            <div className="card-head">
              <h3>composable config layers</h3>
              <span className="sub">base → dns → rules (prepend/append) → patch</span>
              <div className="tools">
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setLayerModal({
                      id: null,
                      name: '',
                      kind: 'rules',
                      description: '',
                      position: 'append',
                      priority: 40,
                      content: '',
                      rulesText: '',
                    })
                  }
                >
                  <Plus size={11} />
                  new layer
                </button>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>name</th>
                    <th>kind</th>
                    <th className="num">priority</th>
                    <th>position</th>
                    <th>description</th>
                    <th>actions</th>
                  </tr>
                </thead>
                <tbody>
                  {layers.map((l) => (
                    <tr key={l._id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {l.name}
                        {l.builtIn && (
                          <span className="tag" style={{ marginLeft: 6 }}>
                            starter
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="tag accent">{l.kind}</span>
                      </td>
                      <td className="num">{l.priority}</td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {l.kind === 'rules' || l.kind === 'patch' ? l.position : '·'}
                      </td>
                      <td style={{ fontSize: 11.5 }}>{l.description || '·'}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            className="btn sm"
                            onClick={() =>
                              setLayerModal({
                                id: l._id,
                                name: l.name,
                                kind: l.kind,
                                description: l.description || '',
                                position: l.position || 'append',
                                priority: l.priority ?? 100,
                                content: l.content || '',
                                rulesText: (l.rules || []).join('\n'),
                              })
                            }
                          >
                            edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete layer "${l.name}"?`)) return;
                              await api.deleteLayer(l._id);
                              await load();
                              push(`deleted layer ${l.name}`, 'good');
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

        {/* Interactive Route Simulator Tab */}
        {subTab === 'simulator' && (
          <div className="grid-12">
            <div className="card col-5">
              <div className="card-head">
                <h3>Route Test Input</h3>
              </div>
              <div className="field">
                <label>Target Template</label>
                <select
                  className="select"
                  value={simTplId}
                  onChange={(e) => setSimTplId(e.target.value)}
                >
                  {templates.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name} ({t.mode || 'raw'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>URLs, Domains or IPs (one per line)</label>
                <textarea
                  className="textarea"
                  rows={8}
                  value={simUrls}
                  onChange={(e) => setSimUrls(e.target.value)}
                />
              </div>
              <button className="btn primary" onClick={() => void runSimulation()}>
                <Play size={13} />
                Simulate Routing
              </button>
            </div>

            <div className="card col-7">
              <div className="card-head">
                <h3>Matched Rules</h3>
                <span className="sub">Instant dry-run rule evaluation</span>
              </div>
              {simResults.length === 0 ? (
                <div className="empty-box">Run simulation to inspect rule matches</div>
              ) : (
                <div className="tbl-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Input</th>
                        <th className="num">Line</th>
                        <th>Matched Rule</th>
                        <th>Target</th>
                      </tr>
                    </thead>
                    <tbody>
                      {simResults.map((r, idx) => (
                        <tr key={idx}>
                          <td className="mono" style={{ color: 'var(--ink)' }}>
                            {r.host}:{r.port}
                          </td>
                          <td className="num">#{r.ruleIndex}</td>
                          <td className="mono" style={{ fontSize: 10.5 }}>
                            {r.matchedRule}
                            {r.note && <span className="dim"> ({r.note})</span>}
                          </td>
                          <td>
                            <span
                              className={`tag ${
                                r.target === 'DIRECT'
                                  ? 'good'
                                  : r.target === 'REJECT'
                                    ? 'critical'
                                    : 'accent'
                              }`}
                            >
                              {r.target}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Template Modal */}
      {tplModal && (
        <div className="modal-backdrop" onClick={() => setTplModal(null)}>
          <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{tplModal.id ? `edit template · ${tplModal.name}` : 'create template'}</h3>
              <button className="btn sm" onClick={() => setTplModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-4">
                <label>template name</label>
                <input
                  className="input"
                  value={tplModal.name}
                  onChange={(e) => setTplModal({ ...tplModal, name: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>mode</label>
                <select
                  className="select"
                  value={tplModal.mode}
                  onChange={(e) => setTplModal({ ...tplModal, mode: e.target.value as any })}
                >
                  <option value="layered">layered (recommended)</option>
                  <option value="raw">raw yaml (legacy)</option>
                </select>
              </div>
              <div className="field col-5">
                <label>description</label>
                <input
                  className="input"
                  value={tplModal.desc}
                  onChange={(e) => setTplModal({ ...tplModal, desc: e.target.value })}
                />
              </div>

              {tplModal.mode === 'raw' ? (
                <div className="field col-12">
                  <label>raw clash yaml</label>
                  <textarea
                    className="textarea"
                    rows={16}
                    value={tplModal.content}
                    onChange={(e) => setTplModal({ ...tplModal, content: e.target.value })}
                  />
                </div>
              ) : (
                <>
                  <div className="field col-6">
                    <label>inherit parent template (optional)</label>
                    <select
                      className="select"
                      value={tplModal.parentTemplateId}
                      onChange={(e) =>
                        setTplModal({
                          ...tplModal,
                          parentTemplateId: e.target.value,
                        })
                      }
                    >
                      <option value="">(none — build purely from layers)</option>
                      {templates
                        .filter((t) => t._id !== tplModal.id)
                        .map((t) => (
                          <option key={t._id} value={t._id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="field col-6">
                    <label>target remaps (one per line: OldGroup=NewGroup)</label>
                    <textarea
                      className="textarea"
                      style={{ minHeight: 54 }}
                      placeholder="AI=TailscaleEgressSG"
                      value={tplModal.targetRemapsText}
                      onChange={(e) =>
                        setTplModal({
                          ...tplModal,
                          targetRemapsText: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="field col-12">
                    <label>compose layers ({tplModal.layerIds.length} selected)</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {layers.map((l) => {
                        const active = tplModal.layerIds.includes(l._id);
                        return (
                          <button
                            key={l._id}
                            type="button"
                            className="btn sm"
                            aria-pressed={active}
                            onClick={() =>
                              setTplModal({
                                ...tplModal,
                                layerIds: active
                                  ? tplModal.layerIds.filter((id) => id !== l._id)
                                  : [...tplModal.layerIds, l._id],
                              })
                            }
                          >
                            [{l.kind}] {l.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="field col-6">
                    <label>extra prepend rules (top priority, one per line)</label>
                    <textarea
                      className="textarea"
                      rows={4}
                      placeholder="DOMAIN-SUFFIX,corp.example.com,CorpEgress"
                      value={tplModal.extraRulesPrependText}
                      onChange={(e) =>
                        setTplModal({
                          ...tplModal,
                          extraRulesPrependText: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="field col-6">
                    <label>override yaml patch (extra proxies / proxy-groups / dns)</label>
                    <textarea
                      className="textarea"
                      rows={4}
                      placeholder="proxies: []"
                      value={tplModal.overrideYaml}
                      onChange={(e) =>
                        setTplModal({
                          ...tplModal,
                          overrideYaml: e.target.value,
                        })
                      }
                    />
                  </div>
                </>
              )}
            </div>
            <div className="modal-foot">
              <button
                className="btn"
                onClick={() => {
                  const p = buildTplPayload();
                  if (p) void handlePreviewTemplate(p, p.name || 'draft');
                }}
              >
                <Eye size={11} />
                compile & preview
              </button>
              <button className="btn" onClick={() => setTplModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void handleSaveTemplate()}>
                save template
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Layer Modal */}
      {layerModal && (
        <div className="modal-backdrop" onClick={() => setLayerModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{layerModal.id ? `edit layer · ${layerModal.name}` : 'new config layer'}</h3>
              <button className="btn sm" onClick={() => setLayerModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-5">
                <label>layer name</label>
                <input
                  className="input"
                  value={layerModal.name}
                  onChange={(e) => setLayerModal({ ...layerModal, name: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>kind</label>
                <select
                  className="select"
                  value={layerModal.kind}
                  onChange={(e) => setLayerModal({ ...layerModal, kind: e.target.value as any })}
                >
                  <option value="base">base</option>
                  <option value="dns">dns</option>
                  <option value="rules">rules</option>
                  <option value="patch">patch</option>
                </select>
              </div>
              <div className="field col-2">
                <label>priority</label>
                <input
                  className="input"
                  type="number"
                  value={layerModal.priority}
                  onChange={(e) =>
                    setLayerModal({
                      ...layerModal,
                      priority: Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field col-2">
                <label>position</label>
                <select
                  className="select"
                  value={layerModal.position}
                  onChange={(e) =>
                    setLayerModal({
                      ...layerModal,
                      position: e.target.value as any,
                    })
                  }
                >
                  <option value="prepend">prepend</option>
                  <option value="append">append</option>
                </select>
              </div>
              <div className="field col-12">
                <label>description</label>
                <input
                  className="input"
                  value={layerModal.description}
                  onChange={(e) => setLayerModal({ ...layerModal, description: e.target.value })}
                />
              </div>
              {layerModal.kind === 'rules' ? (
                <div className="field col-12">
                  <label>rules (one Clash rule per line)</label>
                  <textarea
                    className="textarea"
                    rows={12}
                    value={layerModal.rulesText}
                    onChange={(e) => setLayerModal({ ...layerModal, rulesText: e.target.value })}
                  />
                </div>
              ) : (
                <div className="field col-12">
                  <label>yaml fragment</label>
                  <textarea
                    className="textarea"
                    rows={12}
                    value={layerModal.content}
                    onChange={(e) => setLayerModal({ ...layerModal, content: e.target.value })}
                  />
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setLayerModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void handleSaveLayer()}>
                save layer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compiled YAML & sing-box Preview Modal */}
      {previewData && (
        <div className="modal-backdrop" onClick={() => setPreviewData(null)}>
          <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>compiled preview · {previewData.title}</h3>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="btn sm"
                  aria-pressed={previewData.tab === 'clash'}
                  onClick={() => setPreviewData({ ...previewData, tab: 'clash' })}
                >
                  clash yaml
                </button>
                <button
                  className="btn sm"
                  aria-pressed={previewData.tab === 'singbox'}
                  onClick={() => setPreviewData({ ...previewData, tab: 'singbox' })}
                >
                  sing-box json ({previewData.singboxOk ? 'ok' : 'err'})
                </button>
                <button className="btn sm" onClick={() => setPreviewData(null)}>
                  <X size={12} />
                </button>
              </div>
            </div>
            <div
              className="mono"
              style={{ fontSize: 10.5, color: 'var(--ink-3)', marginBottom: 8 }}
            >
              layers: {previewData.appliedLayers.join(' → ') || 'raw'}
              {previewData.warnings.length > 0 && (
                <span style={{ color: 'var(--warn)', marginLeft: 12 }}>
                  warnings: {previewData.warnings.join('; ')}
                </span>
              )}
            </div>
            <div className="code-box">
              {previewData.tab === 'clash'
                ? previewData.yamlString
                : previewData.singboxOk
                  ? previewData.singboxJson
                  : `sing-box conversion error:\n${previewData.singboxError}`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
