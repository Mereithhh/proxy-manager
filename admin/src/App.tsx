import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Gift,
  Layers,
  LogOut,
  Menu,
  Network,
  Radio,
  Server,
  Shield,
  Users,
  Zap,
} from 'lucide-react';
import { api } from './api/client';
import { BrandMark } from './components/BrandMark';
import { ToastProvider } from './components/ToastContext';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { LinesStatusPage } from './pages/LinesStatusPage';
import { PlansQuotasPage } from './pages/PlansQuotasPage';
import { HostsPage } from './pages/HostsPage';
import { AutomationPage } from './pages/AutomationPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { ConfigLayersPage } from './pages/ConfigLayersPage';
import { NodesPage } from './pages/NodesPage';
import { UsersAccessPage } from './pages/UsersAccessPage';
import { PortalPage } from './pages/PortalPage';

const NAV = [
  { key: 'overview', label: 'Overview', short: 'Home', icon: Activity },
  { key: 'analytics', label: 'Analytics & Charts', short: 'Charts', icon: BarChart3 },
  { key: 'lines', label: 'Lines & Uptime', short: 'Lines', icon: Radio },
  { key: 'plans', label: 'Plans & Codes', short: 'Plans', icon: Gift },
  { key: 'subscriptions', label: 'Subscriptions', short: 'Subs', icon: Users },
  { key: 'hosts', label: 'Hosts & API', short: 'Hosts', icon: Server },
  { key: 'automation', label: 'Auto-Ops & Relay', short: 'Auto', icon: Zap },
  { key: 'config', label: 'Config Layers', short: 'Rules', icon: Layers },
  { key: 'nodes', label: 'Nodes & Groups', short: 'Nodes', icon: Network },
  { key: 'access', label: 'Users & Access', short: 'Access', icon: Shield },
] as const;

const THEMES = [
  { id: 'sunset', label: 'Sunset', swatch: 'linear-gradient(135deg, #ff7e5f, #feb47b)' },
  { id: 'aurora', label: 'Aurora', swatch: 'linear-gradient(135deg, #10b981, #0ea5e9)' },
  { id: 'twilight', label: 'Twilight', swatch: 'linear-gradient(135deg, #7f5af0, #e84393)' },
  { id: 'dark', label: 'Midnight', swatch: 'linear-gradient(135deg, #272738, #121218)' },
] as const;

type ThemeId = (typeof THEMES)[number]['id'];

interface CurrentUser {
  userId: string;
  username: string;
  displayName: string;
  role: 'admin' | 'operator' | 'user' | 'readonly';
}

function Shell() {
  const [hasToken, setHasToken] = useState(() => Boolean(localStorage.getItem('token')));
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [authLoading, setAuthLoading] = useState(hasToken);
  const [tab, setTab] = useState<string>(() => localStorage.getItem('pm_tab') || 'overview');
  const [railOpen, setRailOpen] = useState(false);
  const [sseState, setSseState] = useState<'connected' | 'reconnecting'>('reconnecting');
  const [liveTick, setLiveTick] = useState(0);
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('pm_theme');
    return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : 'sunset';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('pm_theme', theme);
  }, [theme]);

  const fetchMe = useCallback(async () => {
    if (!localStorage.getItem('token')) {
      setUser(null);
      setHasToken(false);
      setAuthLoading(false);
      return;
    }
    setAuthLoading(true);
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      localStorage.removeItem('token');
      setUser(null);
      setHasToken(false);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMe();
  }, [fetchMe, hasToken]);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setHasToken(false);
    };
    window.addEventListener('pm-auth-expired', onExpired);
    return () => window.removeEventListener('pm-auth-expired', onExpired);
  }, []);

  useEffect(() => {
    if (!user || user.role === 'user') return;
    const token = localStorage.getItem('token');
    if (!token) return;
    const es = new EventSource(`/api/telemetry/stream?token=${encodeURIComponent(token)}`);
    es.onopen = () => setSseState('connected');
    es.onerror = () => setSseState('reconnecting');
    const bump = () => setLiveTick((t) => t + 1);
    es.addEventListener('fleet_tick', bump);
    es.addEventListener('host_report', bump);
    es.addEventListener('sub_access', bump);
    es.addEventListener('topology_tick', bump);
    return () => es.close();
  }, [user]);

  const signOut = () => {
    localStorage.removeItem('token');
    setUser(null);
    setHasToken(false);
  };

  if (!hasToken) {
    return (
      <LoginPage
        onSuccess={() => {
          setHasToken(true);
        }}
      />
    );
  }

  if (authLoading || !user) {
    return (
      <div className="login-shell">
        <div className="empty-box" style={{ minWidth: 260 }}>
          Verifying session...
        </div>
      </div>
    );
  }

  if (user.role === 'user') {
    return <PortalPage user={user} onSignOut={signOut} />;
  }

  const navigate = (next: string) => {
    setTab(next);
    localStorage.setItem('pm_tab', next);
    setRailOpen(false);
  };

  const currentNav = NAV.find((n) => n.key === tab) || NAV[0];
  const initial = (user.displayName || user.username || 'U').slice(0, 1);

  return (
    <div className="shell">
      <div
        className={`rail-backdrop ${railOpen ? 'open' : ''}`}
        onClick={() => setRailOpen(false)}
      />
      <aside className={`rail ${railOpen ? 'open' : ''}`}>
        <div className="brand">
          <BrandMark size={30} />
          <span className="brand-name">Proxy Manager</span>
          <span className="brand-ver">v2</span>
        </div>

        <nav className="nav-list" aria-label="Primary">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className="nav-item"
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => navigate(item.key)}
              >
                <Icon size={16} strokeWidth={1.8} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="rail-foot">
          <div className="theme-bar" aria-label="Space theme">
            <span className="lbl">Theme</span>
            <div className="theme-dots">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  className="theme-dot"
                  style={{ background: t.swatch }}
                  title={t.label}
                  aria-label={`${t.label} theme`}
                  aria-pressed={theme === t.id}
                  onClick={() => setTheme(t.id)}
                />
              ))}
            </div>
          </div>

          <div className="user-chip">
            <span className="user-avatar">{initial}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: 'var(--ink)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {user.displayName || user.username}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', textTransform: 'capitalize' }}>
                {user.role}
              </div>
            </div>
            <button
              className="btn sm"
              style={{ padding: '5px 8px' }}
              onClick={signOut}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <button
            className="btn sm mobile-toggle"
            onClick={() => setRailOpen((v) => !v)}
            aria-label="Toggle navigation"
          >
            <Menu size={15} />
          </button>
          <span className="topbar-title">{currentNav.label}</span>
          <div className="topbar-meta">
            <span className="tag hide-mobile">Clash / mihomo · sing-box 1.14</span>
            <span className="sse-pill">
              <span className={`dot ${sseState === 'connected' ? 'good' : 'warn'}`} />
              <span>{sseState === 'connected' ? 'Live' : 'Syncing'}</span>
            </span>
          </div>
        </header>

        <main className="content-wrap">
          {tab === 'overview' && <OverviewPage liveTick={liveTick} onNavigate={navigate} />}
          {tab === 'analytics' && <AnalyticsPage liveTick={liveTick} />}
          {tab === 'lines' && <LinesStatusPage isAdmin={user.role === 'admin'} />}
          {tab === 'plans' && <PlansQuotasPage isAdmin={user.role === 'admin'} />}
          {tab === 'hosts' && <HostsPage isAdmin={user.role === 'admin'} />}
          {tab === 'automation' && <AutomationPage isAdmin={user.role === 'admin'} />}
          {tab === 'subscriptions' && <SubscriptionsPage isAdmin={user.role === 'admin'} />}
          {tab === 'config' && <ConfigLayersPage />}
          {tab === 'nodes' && <NodesPage />}
          {tab === 'access' && <UsersAccessPage currentUser={user} />}
        </main>
      </div>

      {/* Floating Frosted Mobile Dock */}
      <nav className="mobile-dock" aria-label="Mobile navigation">
        {NAV.slice(0, 4).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              className="dock-btn"
              aria-current={tab === item.key ? 'page' : undefined}
              onClick={() => navigate(item.key)}
            >
              <Icon size={17} strokeWidth={1.9} />
              <span>{item.short}</span>
            </button>
          );
        })}
        <button
          className="dock-btn"
          aria-current={railOpen ? 'page' : undefined}
          onClick={() => setRailOpen((v) => !v)}
        >
          <Menu size={17} strokeWidth={1.9} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
