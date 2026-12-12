import { useCallback, useEffect, useState } from 'react';
import { Copy, Gift, Plus, Sparkles, Ticket, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';
import { copyText, formatBytes, formatTimeShort } from '../utils/format';

interface PlanItem {
  _id: string;
  name: string;
  slug: string;
  badge: 'starter' | 'standard' | 'pro' | 'vip' | 'custom';
  description: string;
  priceCents: number;
  currency: string;
  durationDays: number;
  trafficLimitBytes: number;
  rateLimitMbps: number;
  maxConnections: number;
  allowedLineTags: string[];
  featured: boolean;
  enabled: boolean;
}

interface CodeItem {
  _id: string;
  code: string;
  planId: string;
  planName: string;
  trafficBonusBytes: number;
  extendDays: number;
  maxUses: number;
  usedCount: number;
  expireAt: string | null;
  note: string;
  createdAt: string;
}

interface SubSummary {
  _id: string;
  name: string;
}

function formatPrice(cents: number, currency = 'CNY') {
  const sym = currency === 'USD' ? '$' : '¥';
  return `${sym}${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

export function PlansQuotasPage({ isAdmin }: { isAdmin: boolean }) {
  const { push } = useToast();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [codes, setCodes] = useState<CodeItem[]>([]);
  const [subs, setSubs] = useState<SubSummary[]>([]);

  const [planModal, setPlanModal] = useState<{
    id: string | null;
    name: string;
    badge: PlanItem['badge'];
    description: string;
    priceYuan: number;
    durationDays: number;
    trafficGb: number;
    rateLimitMbps: number;
    maxConnections: number;
    allowedTagsText: string;
    featured: boolean;
  } | null>(null);

  const [codeModal, setCodeModal] = useState<{
    count: number;
    prefix: string;
    planId: string;
    trafficBonusGb: number;
    extendDays: number;
    maxUses: number;
    note: string;
  } | null>(null);

  const [applyModal, setApplyModal] = useState<{
    plan: PlanItem;
    subId: string;
    mode: 'extend' | 'replace';
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [ps, cs, ss] = await Promise.all([
        api.listPlans(),
        api.listRedeemCodes(),
        api.listSubs(),
      ]);
      setPlans(ps || []);
      setCodes(cs || []);
      setSubs(ss || []);
    } catch (err) {
      push(`Load failed: ${(err as Error).message}`, 'critical');
    }
  }, [push]);

  useEffect(() => {
    void load();
  }, [load]);

  const savePlan = async () => {
    if (!planModal || !planModal.name.trim()) return;
    try {
      const payload = {
        name: planModal.name.trim(),
        badge: planModal.badge,
        description: planModal.description,
        priceCents: Math.round(Number(planModal.priceYuan || 0) * 100),
        currency: 'CNY',
        durationDays: Number(planModal.durationDays || 30),
        trafficLimitBytes: Math.round(Number(planModal.trafficGb || 0) * 1024 ** 3),
        rateLimitMbps: Number(planModal.rateLimitMbps || 0),
        maxConnections: Number(planModal.maxConnections || 0),
        allowedLineTags: planModal.allowedTagsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        featured: planModal.featured,
        enabled: true,
      };
      if (planModal.id) {
        await api.updatePlan(planModal.id, payload);
        push(`Updated plan ${payload.name}`, 'good');
      } else {
        await api.createPlan(payload);
        push(`Created plan ${payload.name}`, 'good');
      }
      setPlanModal(null);
      await load();
    } catch (err) {
      push(`Plan save failed: ${(err as Error).message}`, 'critical');
    }
  };

  const generateCodes = async () => {
    if (!codeModal) return;
    try {
      const res = await api.createRedeemCodes({
        count: codeModal.count,
        prefix: codeModal.prefix,
        planId: codeModal.planId || undefined,
        trafficBonusBytes: Math.round(Number(codeModal.trafficBonusGb || 0) * 1024 ** 3),
        extendDays: Number(codeModal.extendDays || 0),
        maxUses: codeModal.maxUses,
        note: codeModal.note,
      });
      push(`Generated ${Array.isArray(res) ? res.length : 1} redeem code(s)`, 'good');
      setCodeModal(null);
      await load();
    } catch (err) {
      push(`Generate failed: ${(err as Error).message}`, 'critical');
    }
  };

  const applyPlan = async () => {
    if (!applyModal || !applyModal.subId) return;
    try {
      await api.applyPlanToSub(applyModal.plan._id, applyModal.subId, applyModal.mode);
      push(`Applied ${applyModal.plan.name} to subscription`, 'good');
      setApplyModal(null);
    } catch (err) {
      push(`Apply failed: ${(err as Error).message}`, 'critical');
    }
  };

  return (
    <div>
      {/* Commercial / Friends-and-Family Plans */}
      <section className="sec">
        <div className="sec-head">
          <h2>Plans & Quota Tiers</h2>
          <span className="note">Allocate quotas directly or sell via Redeem Codes</span>
          {isAdmin && (
            <button
              className="btn primary sm"
              onClick={() =>
                setPlanModal({
                  id: null,
                  name: '',
                  badge: 'pro',
                  description: '',
                  priceYuan: 25,
                  durationDays: 30,
                  trafficGb: 200,
                  rateLimitMbps: 300,
                  maxConnections: 200,
                  allowedTagsText: 'standard, pro',
                  featured: false,
                })
              }
            >
              <Plus size={12} />
              New Plan
            </button>
          )}
        </div>

        <div className="grid-12">
          {plans.map((p) => (
            <div key={p._id} className={`card col-4 ${p.featured ? 'featured' : ''}`}>
              <div className="card-head">
                <span
                  className={`tag ${
                    p.badge === 'vip' ? 'vip' : p.badge === 'pro' ? 'accent' : 'good'
                  }`}
                >
                  {p.badge.toUpperCase()}
                </span>
                <h3>{p.name}</h3>
                {p.featured && (
                  <span className="tag warn" style={{ marginLeft: 'auto' }}>
                    <Sparkles size={10} /> HOT
                  </span>
                )}
              </div>

              <div className="pixel" style={{ fontSize: 22, color: 'var(--ink)', marginBottom: 6 }}>
                {formatPrice(p.priceCents, p.currency)}
                <span className="dim" style={{ fontSize: 11 }}>
                  {' '}
                  / {p.durationDays}d
                </span>
              </div>

              <div
                style={{ fontSize: 12.5, color: 'var(--ink-2)', minHeight: 38, marginBottom: 12 }}
              >
                {p.description || 'Custom traffic & speed tier.'}
              </div>

              <div
                className="mono"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 6,
                  padding: '10px 0',
                  borderTop: '2px dashed var(--line)',
                  borderBottom: '2px dashed var(--line)',
                  fontSize: 12,
                  marginBottom: 12,
                }}
              >
                <div>
                  <div className="lbl">QUOTA</div>
                  <strong>
                    {p.trafficLimitBytes > 0 ? formatBytes(p.trafficLimitBytes) : '∞'}
                  </strong>
                </div>
                <div>
                  <div className="lbl">SPEED CAP</div>
                  <strong>{p.rateLimitMbps > 0 ? `${p.rateLimitMbps} Mbps` : 'Unlimited'}</strong>
                </div>
                <div>
                  <div className="lbl">MAX CONNS</div>
                  <strong>{p.maxConnections || '∞'}</strong>
                </div>
                <div>
                  <div className="lbl">LINES</div>
                  <strong>{(p.allowedLineTags || []).join(', ') || 'all'}</strong>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setApplyModal({
                      plan: p,
                      subId: subs[0]?._id || '',
                      mode: 'extend',
                    })
                  }
                >
                  <Gift size={11} />
                  Assign to User
                </button>
                {isAdmin && (
                  <>
                    <button
                      className="btn sm"
                      onClick={() =>
                        setCodeModal({
                          count: 5,
                          prefix: p.badge.slice(0, 3).toUpperCase(),
                          planId: p._id,
                          trafficBonusGb: 0,
                          extendDays: 0,
                          maxUses: 1,
                          note: p.name,
                        })
                      }
                    >
                      <Ticket size={11} />
                      Mint Codes
                    </button>
                    <button
                      className="btn danger sm"
                      style={{ marginLeft: 'auto' }}
                      onClick={async () => {
                        if (!confirm(`Delete plan "${p.name}"?`)) return;
                        await api.deletePlan(p._id);
                        await load();
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Redeem Codes Vault */}
      <section className="sec">
        <div className="sec-head">
          <h2>Redeem Codes Vault</h2>
          <span className="note">
            {codes.filter((c) => c.usedCount < c.maxUses).length} available / {codes.length} total
          </span>
          {codes.some((c) => c.usedCount < c.maxUses) && (
            <button
              className="btn sm"
              onClick={async () => {
                const unused = codes
                  .filter((c) => c.usedCount < c.maxUses)
                  .map((c) => c.code)
                  .join('\n');
                await copyText(unused);
                push('Copied all unused redeem codes', 'good');
              }}
            >
              <Copy size={12} />
              Copy Unused
            </button>
          )}
          {isAdmin && (
            <button
              className="btn primary sm"
              onClick={() =>
                setCodeModal({
                  count: 5,
                  prefix: 'PM',
                  planId: plans[0]?._id || '',
                  trafficBonusGb: 0,
                  extendDays: 0,
                  maxUses: 1,
                  note: '',
                })
              }
            >
              <Ticket size={12} />
              Generate Codes
            </button>
          )}
        </div>

        <div className="card">
          {codes.length === 0 ? (
            <div className="empty-box">
              No redeem codes minted yet — generate codes to gift or sell quota in self-service
              portal.
            </div>
          ) : (
            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Reward</th>
                    <th>Uses</th>
                    <th>Note</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.map((c) => {
                    const spent = c.usedCount >= c.maxUses;
                    return (
                      <tr key={c._id}>
                        <td className="mono" style={{ fontWeight: 700, color: 'var(--ink)' }}>
                          {c.code}
                        </td>
                        <td>
                          {c.planName && <span className="tag accent">{c.planName}</span>}{' '}
                          {c.trafficBonusBytes > 0 && (
                            <span className="tag good">+{formatBytes(c.trafficBonusBytes)}</span>
                          )}{' '}
                          {c.extendDays > 0 && <span className="tag warn">+{c.extendDays}d</span>}
                        </td>
                        <td>
                          <span className={`tag ${spent ? 'critical' : 'good'}`}>
                            {c.usedCount} / {c.maxUses}
                          </span>
                        </td>
                        <td style={{ fontSize: 12 }}>{c.note || '·'}</td>
                        <td className="mono" style={{ fontSize: 11.5 }}>
                          {formatTimeShort(c.createdAt)}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn sm"
                              onClick={async () => {
                                await copyText(c.code);
                                push(`Copied ${c.code}`, 'good');
                              }}
                            >
                              <Copy size={11} />
                              Copy
                            </button>
                            {isAdmin && (
                              <button
                                className="btn danger sm"
                                onClick={async () => {
                                  await api.deleteRedeemCode(c._id);
                                  await load();
                                }}
                              >
                                <Trash2 size={11} />
                              </button>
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

      {/* Plan Create Modal */}
      {planModal && (
        <div className="modal-backdrop" onClick={() => setPlanModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Create Plan</h3>
              <button className="btn sm" onClick={() => setPlanModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>Plan Name</label>
                <input
                  className="input"
                  value={planModal.name}
                  onChange={(e) => setPlanModal({ ...planModal, name: e.target.value })}
                />
              </div>
              <div className="field col-6">
                <label>Badge</label>
                <select
                  className="select"
                  value={planModal.badge}
                  onChange={(e) =>
                    setPlanModal({ ...planModal, badge: e.target.value as PlanItem['badge'] })
                  }
                >
                  <option value="starter">starter</option>
                  <option value="standard">standard</option>
                  <option value="pro">pro</option>
                  <option value="vip">vip</option>
                </select>
              </div>
              <div className="field col-4">
                <label>Price (CNY)</label>
                <input
                  className="input"
                  type="number"
                  value={planModal.priceYuan}
                  onChange={(e) =>
                    setPlanModal({ ...planModal, priceYuan: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-4">
                <label>Duration (Days)</label>
                <input
                  className="input"
                  type="number"
                  value={planModal.durationDays}
                  onChange={(e) =>
                    setPlanModal({ ...planModal, durationDays: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-4">
                <label>Traffic Quota (GB)</label>
                <input
                  className="input"
                  type="number"
                  value={planModal.trafficGb}
                  onChange={(e) =>
                    setPlanModal({ ...planModal, trafficGb: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-6">
                <label>Speed Cap (Mbps)</label>
                <input
                  className="input"
                  type="number"
                  value={planModal.rateLimitMbps}
                  onChange={(e) =>
                    setPlanModal({ ...planModal, rateLimitMbps: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-6">
                <label>Allowed Line Tags</label>
                <input
                  className="input"
                  value={planModal.allowedTagsText}
                  onChange={(e) => setPlanModal({ ...planModal, allowedTagsText: e.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label>Description</label>
              <input
                className="input"
                value={planModal.description}
                onChange={(e) => setPlanModal({ ...planModal, description: e.target.value })}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setPlanModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void savePlan()}>
                Save Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mint Redeem Codes Modal */}
      {codeModal && (
        <div className="modal-backdrop" onClick={() => setCodeModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Generate Redeem Codes</h3>
              <button className="btn sm" onClick={() => setCodeModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-4">
                <label>Quantity (1-50)</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={50}
                  value={codeModal.count}
                  onChange={(e) => setCodeModal({ ...codeModal, count: Number(e.target.value) })}
                />
              </div>
              <div className="field col-4">
                <label>Prefix</label>
                <input
                  className="input"
                  value={codeModal.prefix}
                  onChange={(e) => setCodeModal({ ...codeModal, prefix: e.target.value })}
                />
              </div>
              <div className="field col-4">
                <label>Max Uses / Code</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={codeModal.maxUses}
                  onChange={(e) => setCodeModal({ ...codeModal, maxUses: Number(e.target.value) })}
                />
              </div>
              <div className="field col-12">
                <label>Bind Plan</label>
                <select
                  className="select"
                  value={codeModal.planId}
                  onChange={(e) => setCodeModal({ ...codeModal, planId: e.target.value })}
                >
                  <option value="">-- Direct Quota Top-up Only --</option>
                  {plans.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} ({formatBytes(p.trafficLimitBytes)} / {p.durationDays}d)
                    </option>
                  ))}
                </select>
              </div>
              <div className="field col-6">
                <label>Extra Traffic Bonus (GB)</label>
                <input
                  className="input"
                  type="number"
                  value={codeModal.trafficBonusGb}
                  onChange={(e) =>
                    setCodeModal({ ...codeModal, trafficBonusGb: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field col-6">
                <label>Extra Days</label>
                <input
                  className="input"
                  type="number"
                  value={codeModal.extendDays}
                  onChange={(e) =>
                    setCodeModal({ ...codeModal, extendDays: Number(e.target.value) })
                  }
                />
              </div>
            </div>
            <div className="field">
              <label>Note</label>
              <input
                className="input"
                value={codeModal.note}
                onChange={(e) => setCodeModal({ ...codeModal, note: e.target.value })}
                placeholder="Batch label (e.g. Friends Dec 2026)"
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setCodeModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void generateCodes()}>
                Generate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign Plan Modal */}
      {applyModal && (
        <div className="modal-backdrop" onClick={() => setApplyModal(null)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>Assign {applyModal.plan.name}</h3>
              <button className="btn sm" onClick={() => setApplyModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>Target Subscription</label>
              <select
                className="select"
                value={applyModal.subId}
                onChange={(e) => setApplyModal({ ...applyModal, subId: e.target.value })}
              >
                {subs.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Allocation Mode</label>
              <select
                className="select"
                value={applyModal.mode}
                onChange={(e) =>
                  setApplyModal({ ...applyModal, mode: e.target.value as 'extend' | 'replace' })
                }
              >
                <option value="extend">Extend / Stack Quota & Days</option>
                <option value="replace">Replace Quota & Reset Expiry</option>
              </select>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setApplyModal(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => void applyPlan()}>
                Apply Plan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
