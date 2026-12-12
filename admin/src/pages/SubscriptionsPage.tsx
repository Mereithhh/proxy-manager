import { useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  Gauge,
  Plus,
  QrCode,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';
import { copyText, formatBytes, formatTimeShort, generateUuidV4 } from '../utils/format';

interface SubItem {
  _id: string;
  name: string;
  subType: 'all' | 'custom';
  pathname: string;
  templateId: string;
  proxyIds: string[];
  proxyTags: string[];
  excludeTags: string[];
  planeIds: string[];
  overWriteSpeed: boolean;
  upload?: number;
  download?: number;
  delay?: number;
  enabled?: boolean;
  trafficLimitBytes?: number;
  trafficUsedUpload?: number;
  trafficUsedDownload?: number;
  trafficResetDay?: number;
  expireAt?: string | null;
  rateLimitMbps?: number;
  maxConnections?: number;
  userUuid?: string;
  note?: string;
  lastAccessedAt?: string;
  accessCount?: number;
  lastClientUa?: string;
}

export function SubscriptionsPage({ isAdmin = true }: { isAdmin?: boolean }) {
  const { push } = useToast();
  const [subs, setSubs] = useState<SubItem[]>([]);
  const [templates, setTemplates] = useState<Array<{ _id: string; name: string }>>([]);
  const [nodes, setNodes] = useState<Array<{ _id: string; name: string; tags: string[] }>>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive' | 'limited'>('all');
  const [search, setSearch] = useState('');
  const [validating, setValidating] = useState<Record<string, boolean>>({});
  const [batchValidating, setBatchValidating] = useState(false);
  const [batchResults, setBatchResults] = useState<
    Record<string, { valid: boolean; errors: string[] }>
  >({});
  const [qrUrl, setQrUrl] = useState<{
    sub: SubItem;
    profile: 'clash' | 'sb-desktop' | 'sb-mobile';
    title: string;
    img: string;
    link: string;
  } | null>(null);

  // Edit/Create modal
  const [editModal, setEditModal] = useState<{
    id: string | null;
    name: string;
    subType: 'all' | 'custom';
    templateId: string;
    proxyIds: string[];
    proxyTags: string[];
    excludeTags: string[];
    note: string;
  } | null>(null);

  // Quota modal
  const [quotaModal, setQuotaModal] = useState<{
    sub: SubItem;
    enabled: boolean;
    limitGb: string;
    resetDay: number;
    expireDate: string;
    rateLimitMbps: number;
    maxConnections: number;
    userUuid: string;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, t, n, tg] = await Promise.all([
        api.listSubs(),
        api.listTemplates(),
        api.listNodes(),
        api.listTags(),
      ]);
      setSubs(s || []);
      setTemplates(t || []);
      setNodes(n || []);
      setTags(tg || []);
    } catch (err) {
      push(`load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const tplNameById = useMemo(() => new Map(templates.map((t) => [t._id, t.name])), [templates]);

  const filteredSubs = useMemo(() => {
    const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;
    return subs.filter((s) => {
      if (search && !s.name?.toLowerCase().includes(search.toLowerCase())) {
        return false;
      }
      const active30d = Boolean(
        s.lastAccessedAt && new Date(s.lastAccessedAt).getTime() >= thirtyDaysAgo,
      );
      if (filter === 'active') return active30d;
      if (filter === 'inactive') return !active30d;
      if (filter === 'limited') return s.enabled === false || (s.trafficLimitBytes || 0) > 0;
      return true;
    });
  }, [subs, filter, search]);

  const subLink = (pathname: string, singbox: boolean | 'desktop' | 'mobile' = false) => {
    const base = `${window.location.origin}/api/sub/${pathname}`;
    if (singbox === 'mobile') return `${base}?format=singbox&mode=tun`;
    if (singbox === true || singbox === 'desktop') return `${base}?format=singbox`;
    return base;
  };

  const handleValidate = async (s: SubItem) => {
    setValidating((p) => ({ ...p, [s._id]: true }));
    try {
      const res = await api.validateSub(s.pathname);
      push(
        res.valid
          ? `${s.name}: Clash + sing-box dual-core PASS`
          : `${s.name}: FAIL — ${(res.errors || []).join('; ')}`,
        res.valid ? 'good' : 'critical',
      );
    } catch (err) {
      push(`validate error: ${(err as Error).message}`, 'critical');
    } finally {
      setValidating((p) => ({ ...p, [s._id]: false }));
    }
  };

  const openQr = async (
    s: SubItem,
    profile: 'clash' | 'sb-desktop' | 'sb-mobile' = 'sb-desktop',
  ) => {
    const link =
      profile === 'clash'
        ? subLink(s.pathname, false)
        : profile === 'sb-mobile'
          ? subLink(s.pathname, 'mobile')
          : subLink(s.pathname, 'desktop');
    const label =
      profile === 'clash'
        ? 'Clash YAML'
        : profile === 'sb-mobile'
          ? 'sing-box 1.14 · Mobile TUN'
          : 'sing-box 1.14 · Desktop';
    const img = await qrcode.toDataURL(link, { width: 220, margin: 1 });
    setQrUrl({
      sub: s,
      profile,
      title: `${s.name} · ${label}`,
      img,
      link,
    });
  };

  const openQuota = (s: SubItem) => {
    setQuotaModal({
      sub: s,
      enabled: s.enabled !== false,
      limitGb:
        s.trafficLimitBytes && s.trafficLimitBytes > 0
          ? String(Math.round((s.trafficLimitBytes / 1024 ** 3) * 100) / 100)
          : '0',
      resetDay: s.trafficResetDay || 1,
      expireDate: s.expireAt ? new Date(s.expireAt).toISOString().slice(0, 10) : '',
      rateLimitMbps: s.rateLimitMbps || 0,
      maxConnections: s.maxConnections || 0,
      userUuid: s.userUuid || '',
    });
  };

  const saveQuota = async () => {
    if (!quotaModal) return;
    const limitBytes = Math.round((Number(quotaModal.limitGb) || 0) * 1024 ** 3);
    try {
      await api.updateSubQuota(quotaModal.sub._id, {
        enabled: quotaModal.enabled,
        trafficLimitBytes: limitBytes,
        trafficResetDay: quotaModal.resetDay,
        expireAt: quotaModal.expireDate
          ? new Date(`${quotaModal.expireDate}T23:59:59Z`).toISOString()
          : null,
        rateLimitMbps: quotaModal.rateLimitMbps,
        maxConnections: quotaModal.maxConnections,
        userUuid: quotaModal.userUuid,
      });
      push(`saved traffic policy for ${quotaModal.sub.name}`, 'good');
      setQuotaModal(null);
      await load();
    } catch (err) {
      push(`quota save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const saveSub = async () => {
    if (!editModal || !editModal.name.trim()) return;
    const payload = {
      name: editModal.name.trim(),
      subType: editModal.subType,
      templateId: editModal.templateId,
      proxyIds: editModal.proxyIds,
      proxyTags: editModal.proxyTags,
      excludeTags: editModal.excludeTags,
      note: editModal.note,
    };
    try {
      if (editModal.id) {
        await api.updateSub(editModal.id, payload);
        push(`updated subscription ${editModal.name}`, 'good');
      } else {
        await api.createSub(payload);
        push(`created subscription ${editModal.name}`, 'good');
      }
      setEditModal(null);
      await load();
    } catch (err) {
      push(`save failed: ${(err as Error).message}`, 'critical');
    }
  };

  return (
    <div>
      <section className="sec">
        <div className="sec-head">
          <h2>Subscriptions & Traffic Quotas</h2>
          <span className="note">
            {filteredSubs.length} of {subs.length} shown · Subscription-Userinfo header enabled
          </span>
          <button
            className="btn sm"
            disabled={batchValidating}
            onClick={async () => {
              setBatchValidating(true);
              try {
                const res = await api.validateAllSubs();
                const map: Record<string, { valid: boolean; errors: string[] }> = {};
                for (const r of res.results || []) {
                  map[r.id] = { valid: r.valid, errors: r.errors || [] };
                }
                setBatchResults(map);
                push(
                  `Dual-core batch check: ${res.passed}/${res.total} passed`,
                  res.failed === 0 ? 'good' : 'critical',
                );
              } catch (err) {
                push(`Batch validate failed: ${(err as Error).message}`, 'critical');
              } finally {
                setBatchValidating(false);
              }
            }}
          >
            <CheckCircle2 size={13} />
            {batchValidating ? 'Validating All...' : 'Validate All'}
          </button>
          <button
            className="btn primary sm"
            onClick={() =>
              setEditModal({
                id: null,
                name: '',
                subType: 'custom',
                templateId: templates[0]?._id || '',
                proxyIds: [],
                proxyTags: [],
                excludeTags: [],
                note: '',
              })
            }
          >
            <Plus size={13} />
            New Subscription
          </button>
        </div>

        <div
          className="card"
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            marginBottom: 14,
            padding: '12px 16px',
            flexWrap: 'wrap',
          }}
        >
          <input
            className="input"
            style={{ maxWidth: 260 }}
            placeholder="Search by user name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(['all', 'active', 'inactive', 'limited'] as const).map((k) => (
            <button
              key={k}
              className="btn sm"
              style={{ textTransform: 'capitalize' }}
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
            >
              {k}
            </button>
          ))}
        </div>

        <div className="card">
          <div className="tbl-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Status</th>
                  <th>Template</th>
                  <th>Traffic Quota</th>
                  <th>Last Fetch</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSubs.map((s) => {
                  const used = (s.trafficUsedUpload || 0) + (s.trafficUsedDownload || 0);
                  const limit = s.trafficLimitBytes || 0;
                  const over = limit > 0 && used >= limit;
                  const expired = Boolean(
                    s.expireAt && new Date(s.expireAt).getTime() < Date.now(),
                  );
                  return (
                    <tr key={s._id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {s.name}
                        {s.userUuid && (
                          <span className="tag accent" style={{ marginLeft: 6 }}>
                            uuid
                          </span>
                        )}
                        {batchResults[s._id] && (
                          <span
                            className={`tag ${batchResults[s._id].valid ? 'good' : 'critical'}`}
                            style={{ marginLeft: 6 }}
                            title={batchResults[s._id].errors.join('; ')}
                          >
                            {batchResults[s._id].valid ? '2x ok' : '2x fail'}
                          </span>
                        )}
                      </td>
                      <td>
                        {s.enabled === false ? (
                          <span className="tag critical">disabled</span>
                        ) : expired ? (
                          <span className="tag critical">expired</span>
                        ) : over ? (
                          <span className="tag critical">over-quota</span>
                        ) : (
                          <span className="tag good">active</span>
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {tplNameById.get(s.templateId) || '·'}
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        <span style={{ color: 'var(--ink)' }}>{formatBytes(used)}</span> /{' '}
                        {limit > 0 ? formatBytes(limit) : '∞'}
                        {s.rateLimitMbps ? (
                          <span className="dim"> · {s.rateLimitMbps}M</span>
                        ) : null}
                      </td>
                      <td className="mono" style={{ fontSize: 10.5 }}>
                        <div>{formatTimeShort(s.lastAccessedAt)}</div>
                        {s.lastClientUa && (
                          <div
                            className="dim"
                            style={{
                              maxWidth: 130,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {s.lastClientUa}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 3, flexWrap: 'nowrap' }}>
                          <button
                            className="btn sm"
                            onClick={async () => {
                              await copyText(subLink(s.pathname, false));
                              push(`copied Clash URL for ${s.name}`, 'good');
                            }}
                          >
                            <Copy size={10} />
                            clash
                          </button>
                          <button
                            className="btn sm"
                            onClick={async () => {
                              await copyText(subLink(s.pathname, true));
                              push(`copied sing-box URL for ${s.name}`, 'good');
                            }}
                          >
                            <Copy size={10} />
                            sb
                          </button>
                          <button
                            className="btn sm"
                            title="QR Code & Subscription Links"
                            onClick={() => void openQr(s, 'sb-desktop')}
                          >
                            <QrCode size={11} />
                          </button>
                          <button
                            className="btn sm"
                            disabled={validating[s._id]}
                            onClick={() => void handleValidate(s)}
                          >
                            <CheckCircle2 size={11} />
                            {validating[s._id] ? '...' : 'verify'}
                          </button>
                          <button className="btn primary sm" onClick={() => openQuota(s)}>
                            <Gauge size={11} />
                            quota
                          </button>
                          <button
                            className="btn sm"
                            onClick={() =>
                              setEditModal({
                                id: s._id,
                                name: s.name || '',
                                subType: s.subType || 'custom',
                                templateId: s.templateId || '',
                                proxyIds: s.proxyIds || [],
                                proxyTags: s.proxyTags || [],
                                excludeTags: s.excludeTags || [],
                                note: s.note || '',
                              })
                            }
                          >
                            edit
                          </button>
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete subscription "${s.name}"?`)) return;
                              await api.deleteSub(s._id);
                              await load();
                              push(`deleted ${s.name}`, 'good');
                            }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Quota & Traffic Control Modal */}
      {quotaModal && (
        <div className="modal-backdrop" onClick={() => setQuotaModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>traffic control & quota · {quotaModal.sub.name}</h3>
              <button className="btn sm" onClick={() => setQuotaModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-4">
                <label>status</label>
                <select
                  className="select"
                  value={quotaModal.enabled ? 'true' : 'false'}
                  onChange={(e) =>
                    setQuotaModal({ ...quotaModal, enabled: e.target.value === 'true' })
                  }
                >
                  <option value="true">enabled</option>
                  <option value="false">suspended (HTTP 403)</option>
                </select>
              </div>
              <div className="field col-4">
                <label>monthly quota (GB, 0 = ∞)</label>
                <input
                  className="input"
                  type="number"
                  step="1"
                  value={quotaModal.limitGb}
                  onChange={(e) => setQuotaModal({ ...quotaModal, limitGb: e.target.value })}
                />
              </div>
              <div className="field col-4">
                <label>monthly reset day (1-28)</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={28}
                  value={quotaModal.resetDay}
                  onChange={(e) =>
                    setQuotaModal({ ...quotaModal, resetDay: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-4">
                <label>rate limit (Mbps, 0 = ∞)</label>
                <input
                  className="input"
                  type="number"
                  value={quotaModal.rateLimitMbps}
                  onChange={(e) =>
                    setQuotaModal({
                      ...quotaModal,
                      rateLimitMbps: Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field col-4">
                <label>max connections (0 = ∞)</label>
                <input
                  className="input"
                  type="number"
                  value={quotaModal.maxConnections}
                  onChange={(e) =>
                    setQuotaModal({
                      ...quotaModal,
                      maxConnections: Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field col-4">
                <label>expire date (optional)</label>
                <input
                  className="input"
                  type="date"
                  value={quotaModal.expireDate}
                  onChange={(e) => setQuotaModal({ ...quotaModal, expireDate: e.target.value })}
                />
              </div>
              <div className="field col-12">
                <label>dedicated per-user VLESS/VMess UUID (optional isolation)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    value={quotaModal.userUuid}
                    placeholder="leave empty to use shared node UUID"
                    onChange={(e) => setQuotaModal({ ...quotaModal, userUuid: e.target.value })}
                  />
                  <button
                    className="btn"
                    onClick={() => setQuotaModal({ ...quotaModal, userUuid: generateUuidV4() })}
                  >
                    generate
                  </button>
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                gap: 8,
                paddingTop: 10,
                borderTop: '1px solid var(--line)',
                marginTop: 6,
              }}
            >
              <button
                className="btn sm"
                onClick={async () => {
                  await api.resetSubTraffic(quotaModal.sub._id);
                  push('reset monthly traffic to 0', 'good');
                  setQuotaModal(null);
                  await load();
                }}
              >
                <RotateCcw size={11} />
                reset traffic usage
              </button>
              {isAdmin && (
                <button
                  className="btn danger sm"
                  onClick={async () => {
                    if (
                      !confirm(
                        'Rotate subscription pathname? Old subscription link will immediately stop working.',
                      )
                    )
                      return;
                    await api.rotateSubPath(quotaModal.sub._id);
                    push('rotated subscription pathname', 'good');
                    setQuotaModal(null);
                    await load();
                  }}
                >
                  <ShieldAlert size={11} />
                  revoke & rotate link
                </button>
              )}
            </div>

            <div className="modal-foot">
              <button className="btn" onClick={() => setQuotaModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void saveQuota()}>
                save policy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Sub Modal */}
      {editModal && (
        <div className="modal-backdrop" onClick={() => setEditModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{editModal.id ? 'edit subscription' : 'new subscription'}</h3>
              <button className="btn sm" onClick={() => setEditModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>name</label>
                <input
                  className="input"
                  value={editModal.name}
                  onChange={(e) => setEditModal({ ...editModal, name: e.target.value })}
                />
              </div>
              <div className="field col-3">
                <label>scope</label>
                <select
                  className="select"
                  value={editModal.subType}
                  onChange={(e) => setEditModal({ ...editModal, subType: e.target.value as any })}
                >
                  <option value="custom">custom</option>
                  <option value="all">all nodes</option>
                </select>
              </div>
              <div className="field col-3">
                <label>template</label>
                <select
                  className="select"
                  value={editModal.templateId}
                  onChange={(e) => setEditModal({ ...editModal, templateId: e.target.value })}
                >
                  {templates.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field col-6">
                <label>include tags</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {tags.map((tg) => {
                    const active = editModal.proxyTags.includes(tg);
                    return (
                      <button
                        key={tg}
                        type="button"
                        className="btn sm"
                        aria-pressed={active}
                        onClick={() =>
                          setEditModal({
                            ...editModal,
                            proxyTags: active
                              ? editModal.proxyTags.filter((x) => x !== tg)
                              : [...editModal.proxyTags, tg],
                          })
                        }
                      >
                        {tg}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="field col-6">
                <label>exclude tags</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {tags.map((tg) => {
                    const active = editModal.excludeTags.includes(tg);
                    return (
                      <button
                        key={tg}
                        type="button"
                        className="btn sm"
                        aria-pressed={active}
                        onClick={() =>
                          setEditModal({
                            ...editModal,
                            excludeTags: active
                              ? editModal.excludeTags.filter((x) => x !== tg)
                              : [...editModal.excludeTags, tg],
                          })
                        }
                      >
                        {tg}
                      </button>
                    );
                  })}
                </div>
              </div>
              {editModal.subType === 'custom' && (
                <div className="field col-12">
                  <label>explicit nodes ({editModal.proxyIds.length} selected)</label>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 4,
                      maxHeight: 140,
                      overflowY: 'auto',
                    }}
                  >
                    {nodes.map((n) => {
                      const active = editModal.proxyIds.includes(n._id);
                      return (
                        <button
                          key={n._id}
                          type="button"
                          className="btn sm"
                          aria-pressed={active}
                          onClick={() =>
                            setEditModal({
                              ...editModal,
                              proxyIds: active
                                ? editModal.proxyIds.filter((x) => x !== n._id)
                                : [...editModal.proxyIds, n._id],
                            })
                          }
                        >
                          {n.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setEditModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void saveSub()}>
                save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Modal */}
      {qrUrl && (
        <div className="modal-backdrop" onClick={() => setQrUrl(null)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 380, textAlign: 'center' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>{qrUrl.title}</h3>
              <button className="btn sm" onClick={() => setQrUrl(null)}>
                <X size={12} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginBottom: 12 }}>
              {(
                [
                  ['sb-desktop', 'sing-box 1.14'],
                  ['sb-mobile', 'Mobile TUN'],
                  ['clash', 'Clash YAML'],
                ] as const
              ).map(([prof, lbl]) => (
                <button
                  key={prof}
                  className={`btn sm ${qrUrl.profile === prof ? 'primary' : ''}`}
                  onClick={() => void openQr(qrUrl.sub, prof)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <img
              src={qrUrl.img}
              alt="QR"
              style={{
                width: 220,
                height: 220,
                border: '1px solid var(--hairline)',
                background: '#fff',
                padding: 8,
                borderRadius: 10,
              }}
            />
            <div
              className="mono dim"
              style={{
                fontSize: 11,
                marginTop: 8,
                wordBreak: 'break-all',
                padding: '6px 8px',
                borderRadius: 8,
                background: 'var(--recessed)',
              }}
            >
              {qrUrl.link}
            </div>
            <div style={{ marginTop: 10 }}>
              <button
                className="btn primary sm"
                onClick={async () => {
                  await copyText(qrUrl.link);
                  push('copied link', 'good');
                }}
              >
                <Copy size={11} />
                copy url
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
