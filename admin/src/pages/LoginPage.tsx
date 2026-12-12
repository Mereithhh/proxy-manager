import type React from 'react';
import { useState } from 'react';
import { api } from '../api/client';
import { BrandMark } from '../components/BrandMark';

export function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username.trim(), password);
      if (res.status === 'success' && res.data) {
        localStorage.setItem('token', res.data);
        onSuccess();
      } else {
        setError(res.data || 'Invalid username or password');
      }
    } catch (err: unknown) {
      setError((err as Error).message || 'Connection failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="card" style={{ width: '100%', maxWidth: 400, padding: '32px 28px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginBottom: 8,
          }}
        >
          <BrandMark size={40} />
          <div>
            <div
              style={{
                fontWeight: 700,
                fontSize: 18,
                letterSpacing: '-0.02em',
                color: 'var(--ink)',
                lineHeight: 1.2,
              }}
            >
              Proxy Manager
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 3 }}>
              Personal Clash &amp; sing-box control center
            </div>
          </div>
        </div>

        <div
          style={{
            height: 1,
            background: 'var(--line)',
            margin: '18px 0 20px',
          }}
        />

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="pm-user">Username</label>
            <input
              id="pm-user"
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              placeholder="Enter username"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="pm-pass">Password</label>
            <input
              id="pm-pass"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Enter password"
              required
            />
          </div>
          {error && (
            <div
              style={{
                color: 'var(--critical)',
                background: 'var(--critical-bg)',
                border: '1px solid var(--critical-border)',
                borderRadius: 'var(--r-sm)',
                padding: '8px 10px',
                fontSize: 12.5,
                marginBottom: 14,
              }}
            >
              {error}
            </div>
          )}
          <button
            type="submit"
            className="btn primary"
            disabled={loading}
            style={{ width: '100%', justifyContent: 'center', padding: '10px 16px', marginTop: 4 }}
          >
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
