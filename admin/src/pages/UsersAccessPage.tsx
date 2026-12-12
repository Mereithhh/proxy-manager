import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, KeyRound, LogOut, Plus, Shield, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/ToastContext';
import { copyText, formatTimeShort } from '../utils/format';

interface UserItem {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'operator' | 'user';
  enabled: boolean;
  boundSubIds: string[];
  tokenVersion: number;
  lastLoginAt: string | null;
  lastLoginIp: string;
  note: string;
}

interface ApiTokenItem {
  id: string;
  name: string;
  ownerUsername: string;
  prefix: string;
  role: 'admin' | 'operator' | 'readonly';
  expiresAt: string | null;
  lastUsedAt: string | null;
  revoked: boolean;
}

export function UsersAccessPage({
  currentUser,
}: {
  currentUser: { userId: string; username: string; role: string };
}) {
  const { push } = useToast();
  const isAdmin = currentUser.role === 'admin';
  const [subTab, setSubTab] = useState<'users' | 'tokens' | 'password'>(
    isAdmin ? 'users' : 'tokens',
  );
  const [users, setUsers] = useState<UserItem[]>([]);
  const [subs, setSubs] = useState<Array<{ _id: string; name: string }>>([]);
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);

  // User modal
  const [userModal, setUserModal] = useState<{
    id: string | null;
    username: string;
    displayName: string;
    password: string;
    role: 'admin' | 'operator' | 'user';
    enabled: boolean;
    boundSubIds: string[];
    note: string;
  } | null>(null);

  // Reset password modal
  const [resetModal, setResetModal] = useState<{
    user: UserItem;
    newPassword: string;
  } | null>(null);

  // New API token modal + minted result
  const [tokenModal, setTokenModal] = useState<{
    name: string;
    role: 'admin' | 'operator' | 'readonly';
    expireDays: number;
  } | null>(null);
  const [mintedToken, setMintedToken] = useState<string | null>(null);

  // Own password form
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });

  const load = useCallback(async () => {
    try {
      const promises: Promise<any>[] = [api.listApiTokens()];
      if (isAdmin) {
        promises.push(api.listUsers(), api.listSubs());
      }
      const res = await Promise.all(promises);
      setTokens(res[0] || []);
      if (isAdmin) {
        setUsers(res[1] || []);
        setSubs(res[2] || []);
      }
    } catch (err: any) {
      push(err?.response?.data?.message || `load failed: ${(err as Error).message}`, 'critical');
    }
  }, [isAdmin, push]);

  useEffect(() => {
    void load();
  }, [load]);

  const subNameById = useMemo(() => new Map(subs.map((s) => [s._id, s.name])), [subs]);

  const handleSaveUser = async () => {
    if (!userModal) return;
    try {
      if (userModal.id) {
        await api.updateUser(userModal.id, {
          displayName: userModal.displayName,
          role: userModal.role,
          enabled: userModal.enabled,
          boundSubIds: userModal.boundSubIds,
          note: userModal.note,
        });
        push(`updated user ${userModal.username}`, 'good');
      } else {
        await api.createUser({
          username: userModal.username,
          displayName: userModal.displayName,
          password: userModal.password,
          role: userModal.role,
          boundSubIds: userModal.boundSubIds,
          note: userModal.note,
        });
        push(`created user ${userModal.username}`, 'good');
      }
      setUserModal(null);
      await load();
    } catch (err: any) {
      push(err?.response?.data?.message || 'save user failed', 'critical');
    }
  };

  const handleCreateToken = async () => {
    if (!tokenModal || !tokenModal.name.trim()) return;
    try {
      const res = await api.createApiToken({
        name: tokenModal.name.trim(),
        role: tokenModal.role,
        expireDays: Number(tokenModal.expireDays) || 0,
      });
      setTokenModal(null);
      setMintedToken(res.token);
      await load();
      push(`issued API token ${res.prefix}…`, 'good');
    } catch (err: any) {
      push(err?.response?.data?.message || 'mint token failed', 'critical');
    }
  };

  const handleChangeOwnPassword = async () => {
    if (!pwForm.current || pwForm.next.length < 6) {
      push('new password must be at least 6 characters', 'critical');
      return;
    }
    if (pwForm.next !== pwForm.confirm) {
      push('passwords do not match', 'critical');
      return;
    }
    try {
      const res = await api.changePassword(pwForm.current, pwForm.next);
      if (res.token) localStorage.setItem('token', res.token);
      setPwForm({ current: '', next: '', confirm: '' });
      push('password updated and session refreshed', 'good');
    } catch (err: any) {
      push(err?.response?.data?.message || 'update failed', 'critical');
    }
  };

  return (
    <div>
      <section className="sec">
        <div className="sec-head">
          <h2>Users, Permissions & API Tokens</h2>
          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            {isAdmin && (
              <button
                className="btn sm"
                aria-pressed={subTab === 'users'}
                onClick={() => setSubTab('users')}
              >
                <Shield size={13} />
                Users ({users.length})
              </button>
            )}
            <button
              className="btn sm"
              aria-pressed={subTab === 'tokens'}
              onClick={() => setSubTab('tokens')}
            >
              <KeyRound size={13} />
              API Tokens ({tokens.filter((t) => !t.revoked).length})
            </button>
            <button
              className="btn sm"
              aria-pressed={subTab === 'password'}
              onClick={() => setSubTab('password')}
            >
              My Password
            </button>
          </div>
        </div>

        {/* Users & RBAC (Admin Only) */}
        {subTab === 'users' && isAdmin && (
          <div className="card">
            <div className="card-head">
              <h3>Dashboard Accounts</h3>
              <span className="sub">
                Admin: full control · Operator: ops & configs · User: self-service portal
              </span>
              <div className="tools">
                <button
                  className="btn sm"
                  onClick={async () => {
                    try {
                      const snap = await api.exportSystemSnapshot();
                      const blob = new Blob([JSON.stringify(snap, null, 2)], {
                        type: 'application/json',
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `proxy-manager-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                      push('Exported config snapshot JSON', 'good');
                    } catch (err) {
                      push(`Export failed: ${(err as Error).message}`, 'critical');
                    }
                  }}
                >
                  Export Backup
                </button>
                <button
                  className="btn primary sm"
                  onClick={() =>
                    setUserModal({
                      id: null,
                      username: '',
                      displayName: '',
                      password: '',
                      role: 'user',
                      enabled: true,
                      boundSubIds: [],
                      note: '',
                    })
                  }
                >
                  <Plus size={13} />
                  Create User
                </button>
              </div>
            </div>

            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Bound Subscriptions</th>
                    <th>Last Login</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        {u.username}
                        {u.displayName && u.displayName !== u.username && (
                          <span className="dim"> ({u.displayName})</span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`tag ${
                            u.role === 'admin' ? 'accent' : u.role === 'operator' ? 'warn' : ''
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>
                      <td>
                        <span className={`tag ${u.enabled ? 'good' : 'critical'}`}>
                          {u.enabled ? 'active' : 'disabled'}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 10.5 }}>
                        {u.role === 'admin' ? (
                          <span className="dim">all (admin)</span>
                        ) : u.boundSubIds.length === 0 ? (
                          <span className="dim">·</span>
                        ) : (
                          u.boundSubIds
                            .map((id) => subNameById.get(id) || id.slice(0, 6))
                            .join(', ')
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: 10.5 }}>
                        <div>{formatTimeShort(u.lastLoginAt)}</div>
                        {u.lastLoginIp && <div className="dim">{u.lastLoginIp}</div>}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <button
                            className="btn sm"
                            onClick={() =>
                              setUserModal({
                                id: u.id,
                                username: u.username,
                                displayName: u.displayName,
                                password: '',
                                role: u.role,
                                enabled: u.enabled,
                                boundSubIds: u.boundSubIds || [],
                                note: u.note || '',
                              })
                            }
                          >
                            edit
                          </button>
                          <button
                            className="btn sm"
                            onClick={() => setResetModal({ user: u, newPassword: '' })}
                          >
                            reset pw
                          </button>
                          <button
                            className="btn sm"
                            title="Invalidate all active sessions"
                            onClick={async () => {
                              await api.revokeUserSessions(u.id);
                              await load();
                              push(`revoked sessions for ${u.username}`, 'good');
                            }}
                          >
                            <LogOut size={10} />
                            kick
                          </button>
                          {u.id !== currentUser.userId && (
                            <button
                              className="btn danger sm"
                              onClick={async () => {
                                if (!confirm(`Delete user "${u.username}"?`)) return;
                                try {
                                  await api.deleteUser(u.id);
                                  await load();
                                  push(`deleted ${u.username}`, 'good');
                                } catch (err: any) {
                                  push(err?.response?.data?.message || 'delete failed', 'critical');
                                }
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

        {/* Scoped API Tokens */}
        {subTab === 'tokens' && (
          <div className="card">
            <div className="card-head">
              <h3>scoped api tokens</h3>
              <span className="sub">
                for CI / proxy-check.py / scripts · pass via Authorization: Bearer pm_...
              </span>
              <div className="tools">
                <button
                  className="btn sm"
                  onClick={async () => {
                    try {
                      const snap = await api.exportSystemSnapshot();
                      const blob = new Blob([JSON.stringify(snap, null, 2)], {
                        type: 'application/json',
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `proxy-manager-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                      push('exported config snapshot JSON', 'good');
                    } catch (err) {
                      push(`export failed: ${(err as Error).message}`, 'critical');
                    }
                  }}
                >
                  export backup
                </button>
                <button
                  className="btn primary sm"
                  onClick={() => setTokenModal({ name: '', role: 'readonly', expireDays: 90 })}
                >
                  <Plus size={11} />
                  issue token
                </button>
              </div>
            </div>

            {mintedToken && (
              <div
                style={{
                  border: '1px solid var(--accent)',
                  background: 'var(--recessed)',
                  padding: 12,
                  marginBottom: 12,
                }}
              >
                <div className="lbl" style={{ color: 'var(--accent)', marginBottom: 6 }}>
                  copy now — this raw api token will never be shown again
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input" readOnly value={mintedToken} />
                  <button
                    className="btn primary"
                    onClick={async () => {
                      await copyText(mintedToken);
                      push('copied API token', 'good');
                    }}
                  >
                    <Copy size={11} />
                    copy
                  </button>
                  <button className="btn" onClick={() => setMintedToken(null)}>
                    dismiss
                  </button>
                </div>
              </div>
            )}

            <div className="tbl-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>name</th>
                    <th>prefix</th>
                    <th>role</th>
                    <th>owner</th>
                    <th>last used</th>
                    <th>expires</th>
                    <th>status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => (
                    <tr key={t.id}>
                      <td className="mono" style={{ color: 'var(--ink)' }}>
                        {t.name}
                      </td>
                      <td className="mono">{t.prefix}…</td>
                      <td>
                        <span
                          className={`tag ${
                            t.role === 'admin' ? 'accent' : t.role === 'operator' ? 'warn' : ''
                          }`}
                        >
                          {t.role}
                        </span>
                      </td>
                      <td className="mono">{t.ownerUsername}</td>
                      <td className="mono">{formatTimeShort(t.lastUsedAt)}</td>
                      <td className="mono">
                        {t.expiresAt ? new Date(t.expiresAt).toISOString().slice(0, 10) : 'never'}
                      </td>
                      <td>
                        <span className={`tag ${t.revoked ? 'critical' : 'good'}`}>
                          {t.revoked ? 'revoked' : 'active'}
                        </span>
                      </td>
                      <td>
                        {!t.revoked && (
                          <button
                            className="btn danger sm"
                            onClick={async () => {
                              await api.revokeApiToken(t.id);
                              await load();
                              push(`revoked token ${t.name}`, 'good');
                            }}
                          >
                            revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Own Password */}
        {subTab === 'password' && (
          <div className="card" style={{ maxWidth: 440 }}>
            <div className="card-head">
              <h3>change my password ({currentUser.username})</h3>
            </div>
            <div className="field">
              <label>current password</label>
              <input
                className="input"
                type="password"
                value={pwForm.current}
                onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
              />
            </div>
            <div className="field">
              <label>new password (min 6 chars)</label>
              <input
                className="input"
                type="password"
                value={pwForm.next}
                onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
              />
            </div>
            <div className="field">
              <label>confirm new password</label>
              <input
                className="input"
                type="password"
                value={pwForm.confirm}
                onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
              />
            </div>
            <button className="btn primary" onClick={() => void handleChangeOwnPassword()}>
              update password
            </button>
          </div>
        )}
      </section>

      {/* Create / Edit User Modal */}
      {userModal && (
        <div className="modal-backdrop" onClick={() => setUserModal(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{userModal.id ? `edit user · ${userModal.username}` : 'create account'}</h3>
              <button className="btn sm" onClick={() => setUserModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="grid-12">
              <div className="field col-6">
                <label>username</label>
                <input
                  className="input"
                  disabled={Boolean(userModal.id)}
                  value={userModal.username}
                  placeholder="alice"
                  onChange={(e) => setUserModal({ ...userModal, username: e.target.value })}
                />
              </div>
              <div className="field col-6">
                <label>display name</label>
                <input
                  className="input"
                  value={userModal.displayName}
                  placeholder="Alice"
                  onChange={(e) => setUserModal({ ...userModal, displayName: e.target.value })}
                />
              </div>
              {!userModal.id && (
                <div className="field col-6">
                  <label>initial password (min 6 chars)</label>
                  <input
                    className="input"
                    type="password"
                    value={userModal.password}
                    onChange={(e) => setUserModal({ ...userModal, password: e.target.value })}
                  />
                </div>
              )}
              <div className="field col-3">
                <label>role</label>
                <select
                  className="select"
                  value={userModal.role}
                  onChange={(e) => setUserModal({ ...userModal, role: e.target.value as any })}
                >
                  <option value="user">user (self portal)</option>
                  <option value="operator">operator (ops)</option>
                  <option value="admin">admin (full)</option>
                </select>
              </div>
              {userModal.id && (
                <div className="field col-3">
                  <label>status</label>
                  <select
                    className="select"
                    value={userModal.enabled ? 'true' : 'false'}
                    onChange={(e) =>
                      setUserModal({
                        ...userModal,
                        enabled: e.target.value === 'true',
                      })
                    }
                  >
                    <option value="true">active</option>
                    <option value="false">disabled</option>
                  </select>
                </div>
              )}
              {userModal.role === 'user' && (
                <div className="field col-12">
                  <label>
                    bind subscriptions ({userModal.boundSubIds.length} selected — user will only see
                    these)
                  </label>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 4,
                      maxHeight: 140,
                      overflowY: 'auto',
                    }}
                  >
                    {subs.map((s) => {
                      const active = userModal.boundSubIds.includes(s._id);
                      return (
                        <button
                          key={s._id}
                          type="button"
                          className="btn sm"
                          aria-pressed={active}
                          onClick={() =>
                            setUserModal({
                              ...userModal,
                              boundSubIds: active
                                ? userModal.boundSubIds.filter((id) => id !== s._id)
                                : [...userModal.boundSubIds, s._id],
                            })
                          }
                        >
                          {s.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setUserModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void handleSaveUser()}>
                save user
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset User Password Modal */}
      {resetModal && (
        <div className="modal-backdrop" onClick={() => setResetModal(null)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>reset password · {resetModal.user.username}</h3>
              <button className="btn sm" onClick={() => setResetModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>new password (revokes active sessions)</label>
              <input
                className="input"
                type="password"
                value={resetModal.newPassword}
                onChange={(e) => setResetModal({ ...resetModal, newPassword: e.target.value })}
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setResetModal(null)}>
                cancel
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  try {
                    await api.resetUserPassword(resetModal.user.id, resetModal.newPassword);
                    setResetModal(null);
                    push(`reset password for ${resetModal.user.username}`, 'good');
                  } catch (err: any) {
                    push(err?.response?.data?.message || 'reset failed', 'critical');
                  }
                }}
              >
                confirm reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Issue API Token Modal */}
      {tokenModal && (
        <div className="modal-backdrop" onClick={() => setTokenModal(null)}>
          <div
            className="modal-panel"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>issue scoped api token</h3>
              <button className="btn sm" onClick={() => setTokenModal(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="field">
              <label>token label</label>
              <input
                className="input"
                placeholder="e.g. proxy-check-ci"
                value={tokenModal.name}
                onChange={(e) => setTokenModal({ ...tokenModal, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>permission scope</label>
              <select
                className="select"
                value={tokenModal.role}
                onChange={(e) => setTokenModal({ ...tokenModal, role: e.target.value as any })}
              >
                <option value="readonly">readonly (GET endpoints only)</option>
                <option value="operator">operator (read + ops/config writes)</option>
                {isAdmin && <option value="admin">admin (full access)</option>}
              </select>
            </div>
            <div className="field">
              <label>expires in days (0 = never)</label>
              <input
                className="input"
                type="number"
                value={tokenModal.expireDays}
                onChange={(e) =>
                  setTokenModal({
                    ...tokenModal,
                    expireDays: Number(e.target.value),
                  })
                }
              />
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setTokenModal(null)}>
                cancel
              </button>
              <button className="btn primary" onClick={() => void handleCreateToken()}>
                issue token
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
