import axios from 'axios';

const http = axios.create({ baseURL: '/api', timeout: 30000 });

http.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.token = token;
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

http.interceptors.response.use(
  (res) => res,
  (err) => {
    // Only clear session on 401 Unauthorized (403 means valid login but insufficient RBAC role)
    if (err.response?.status === 401) {
      localStorage.removeItem('token');
      window.dispatchEvent(new Event('pm-auth-expired'));
    }
    return Promise.reject(err);
  },
);

export const api = {
  // Auth, Users, RBAC, API Tokens & Self-Service Portal
  login: (username: string, password: string) =>
    http.post('/login', { username, password }).then((r) => r.data),
  me: () => http.get('/auth/me').then((r) => r.data.data),
  changePassword: (currentPassword: string, newPassword: string) =>
    http.post('/auth/change-password', { currentPassword, newPassword }).then((r) => r.data.data),
  getMySubs: () => http.get('/portal/my-subs').then((r) => r.data.data),
  listUsers: () => http.get('/users').then((r) => r.data.data),
  createUser: (dto: Record<string, unknown>) => http.post('/users', dto).then((r) => r.data.data),
  updateUser: (id: string, dto: Record<string, unknown>) =>
    http.put(`/users/${id}`, dto).then((r) => r.data.data),
  resetUserPassword: (id: string, newPassword: string) =>
    http.post(`/users/${id}/reset-password`, { newPassword }).then((r) => r.data.data),
  revokeUserSessions: (id: string) =>
    http.post(`/users/${id}/revoke-sessions`).then((r) => r.data.data),
  deleteUser: (id: string) => http.delete(`/users/${id}`).then((r) => r.data.data),
  listApiTokens: () => http.get('/api-tokens').then((r) => r.data.data),
  createApiToken: (dto: { name: string; role: string; expireDays?: number }) =>
    http.post('/api-tokens', dto).then((r) => r.data.data),
  revokeApiToken: (id: string) => http.delete(`/api-tokens/${id}`).then((r) => r.data.data),

  // Telemetry, Analytics & SSE
  getOverview: () => http.get('/telemetry/overview').then((r) => r.data.data),
  getAnalytics: (hours = 24) =>
    http.get('/telemetry/analytics', { params: { hours } }).then((r) => r.data.data),
  getTraffic: (hours = 24) =>
    http.get('/telemetry/traffic', { params: { hours } }).then((r) => r.data.data),
  getAccessLogs: (subId?: string, limit = 100) =>
    http.get('/telemetry/access-logs', { params: { subId, limit } }).then((r) => r.data.data),

  // Hosts & Direct sing-box / Clash API
  listHosts: () => http.get('/hosts').then((r) => r.data.data),
  createHost: (dto: Record<string, unknown>) => http.post('/hosts', dto).then((r) => r.data.data),
  updateHost: (id: string, dto: Record<string, unknown>) =>
    http.put(`/hosts/${id}`, dto).then((r) => r.data.data),
  deleteHost: (id: string) => http.delete(`/hosts/${id}`).then((r) => r.data.data),
  probeHost: (id: string) => http.post(`/hosts/${id}/probe`).then((r) => r.data.data),
  probeAllHosts: () => http.post('/hosts/probe-all').then((r) => r.data.data),
  getHostProxies: (id: string) => http.get(`/hosts/${id}/proxies`).then((r) => r.data.data),
  testHostProxyDelay: (id: string, proxyName: string, url?: string) =>
    http
      .get(`/hosts/${id}/proxies/${encodeURIComponent(proxyName)}/delay`, {
        params: { url },
      })
      .then((r) => r.data.data),
  selectHostProxy: (id: string, groupName: string, name: string) =>
    http
      .put(`/hosts/${id}/proxies/${encodeURIComponent(groupName)}`, { name })
      .then((r) => r.data.data),
  getHostConnections: (id: string) => http.get(`/hosts/${id}/connections`).then((r) => r.data.data),
  closeHostConnection: (id: string, connId: string) =>
    http.delete(`/hosts/${id}/connections/${encodeURIComponent(connId)}`).then((r) => r.data.data),
  reloadHostConfig: (id: string) => http.post(`/hosts/${id}/reload`, {}).then((r) => r.data.data),
  generateSetupPackage: (id: string, panelBaseUrl?: string, mode?: 'full' | 'agent-only') =>
    http.post(`/hosts/${id}/setup-package`, { panelBaseUrl, mode }).then((r) => r.data.data),
  runSshSetup: (id: string, panelBaseUrl?: string, mode?: 'full' | 'agent-only') =>
    http
      .post(`/hosts/${id}/ssh-setup`, { panelBaseUrl, mode }, { timeout: 130000 })
      .then((r) => r.data.data),
  upgradeHost: (id: string, targetVersion?: string) =>
    http
      .post(`/hosts/${id}/upgrade`, { targetVersion }, { timeout: 160000 })
      .then((r) => r.data.data),
  healHost: (id: string) =>
    http.post(`/hosts/${id}/heal`, {}, { timeout: 60000 }).then((r) => r.data.data),

  // Subscriptions & User Traffic Quotas
  listSubs: () => http.get('/sub/custom').then((r) => r.data.data),
  createSub: (dto: Record<string, unknown>) =>
    http.post('/sub/custom', dto).then((r) => r.data.data),
  updateSub: (id: string, dto: Record<string, unknown>) =>
    http.put(`/sub/custom/${id}`, dto).then((r) => r.data.data),
  deleteSub: (id: string) => http.delete(`/sub/custom/${id}`).then((r) => r.data.data),
  updateSubQuota: (id: string, dto: Record<string, unknown>) =>
    http.put(`/sub/custom/${id}/quota`, dto).then((r) => r.data.data),
  resetSubTraffic: (id: string) =>
    http.post(`/sub/custom/${id}/reset-traffic`).then((r) => r.data.data),
  rotateSubPath: (id: string) =>
    http.post(`/sub/custom/${id}/rotate-path`).then((r) => r.data.data),
  validateSub: (pathname: string) =>
    http.post(`/sub/validate/${pathname}`).then((r) => r.data.data),
  validateAllSubs: () =>
    http.post('/sub/validate-all', {}, { timeout: 120000 }).then((r) => r.data.data),
  exportSystemSnapshot: () => http.get('/system/export').then((r) => r.data.data),

  // Config Layers & Templates
  listLayers: () => http.get('/layers').then((r) => r.data.data),
  createLayer: (dto: Record<string, unknown>) => http.post('/layers', dto).then((r) => r.data.data),
  updateLayer: (id: string, dto: Record<string, unknown>) =>
    http.put(`/layers/${id}`, dto).then((r) => r.data.data),
  deleteLayer: (id: string) => http.delete(`/layers/${id}`).then((r) => r.data.data),
  listTemplates: () => http.get('/template/all').then((r) => r.data.data),
  createTemplate: (dto: Record<string, unknown>) =>
    http.post('/template', dto).then((r) => r.data.data),
  updateTemplate: (id: string, dto: Record<string, unknown>) =>
    http.put(`/template/${id}`, dto).then((r) => r.data.data),
  deleteTemplate: (id: string) => http.delete(`/template/${id}`).then((r) => r.data.data),
  previewTemplate: (dto: Record<string, unknown>) =>
    http.post('/template/preview', dto).then((r) => r.data.data),
  validateTemplate: (id: string) => http.post(`/template/${id}/validate`).then((r) => r.data.data),
  routeTest: (body: { templateId?: string; yamlString?: string; urls: string[] }) =>
    http.post('/template/route-test', body).then((r) => r.data.data),

  // Nodes, Groups, Planes, Settings
  listNodes: () => http.get('/node').then((r) => r.data.data),
  listTags: () => http.get('/node/tag').then((r) => r.data.data),
  createNode: (dto: Record<string, unknown>) => http.post('/node', dto).then((r) => r.data.data),
  updateNode: (id: string, dto: Record<string, unknown>) =>
    http.put(`/node/${id}`, dto).then((r) => r.data.data),
  deleteNode: (id: string) => http.delete(`/node/${id}`).then((r) => r.data.data),
  importNodes: (content: string) => http.post('/node/import', { content }).then((r) => r.data.data),
  batchNodeTags: (body: { ids: string[]; type: 'add' | 'delete'; name: string }) =>
    http.post('/node/tag/batch', body).then((r) => r.data.data),
  listGroups: () => http.get('/group').then((r) => r.data.data),
  createGroup: (dto: Record<string, unknown>) => http.post('/group', dto).then((r) => r.data.data),
  updateGroup: (id: string, dto: Record<string, unknown>) =>
    http.put(`/group/${id}`, dto).then((r) => r.data.data),
  deleteGroup: (id: string) => http.delete(`/group/${id}`).then((r) => r.data.data),
  listPlanes: () => http.get('/plane').then((r) => r.data.data),
  createPlane: (dto: Record<string, unknown>) => http.post('/plane', dto).then((r) => r.data.data),
  updatePlane: (id: string, dto: Record<string, unknown>) =>
    http.put(`/plane/${id}`, dto).then((r) => r.data.data),
  deletePlane: (id: string) => http.delete(`/plane/${id}`).then((r) => r.data.data),
  getUrlTestConfig: () => http.get('/config/urlTestConfig').then((r) => r.data.data),
  updateUrlTestConfig: (dto: { interval: number; tolerance: number }) =>
    http.put('/config/urlTestConfig', dto).then((r) => r.data.data),

  // Commercial Plans, Quotas & Redeem Codes
  listPlans: () => http.get('/plans').then((r) => r.data.data),
  createPlan: (dto: Record<string, unknown>) => http.post('/plans', dto).then((r) => r.data.data),
  updatePlan: (id: string, dto: Record<string, unknown>) =>
    http.put(`/plans/${id}`, dto).then((r) => r.data.data),
  deletePlan: (id: string) => http.delete(`/plans/${id}`).then((r) => r.data.data),
  applyPlanToSub: (planId: string, subId: string, mode: 'replace' | 'extend' = 'extend') =>
    http.post(`/plans/${planId}/apply/${subId}`, { mode }).then((r) => r.data.data),
  listRedeemCodes: () => http.get('/redeem-codes').then((r) => r.data.data),
  createRedeemCodes: (dto: Record<string, unknown>) =>
    http.post('/redeem-codes', dto).then((r) => r.data.data),
  deleteRedeemCode: (id: string) => http.delete(`/redeem-codes/${id}`).then((r) => r.data.data),
  redeemCode: (code: string, subId?: string) =>
    http.post('/portal/redeem', { code, subId }).then((r) => r.data.data),

  // Airport Lines, Announcements, Uptime & Auto-Ops Topology
  listAnnouncements: () => http.get('/announcements').then((r) => r.data.data),
  createAnnouncement: (dto: Record<string, unknown>) =>
    http.post('/announcements', dto).then((r) => r.data.data),
  updateAnnouncement: (id: string, dto: Record<string, unknown>) =>
    http.put(`/announcements/${id}`, dto).then((r) => r.data.data),
  deleteAnnouncement: (id: string) => http.delete(`/announcements/${id}`).then((r) => r.data.data),
  listLines: () => http.get('/lines').then((r) => r.data.data),
  createLine: (dto: Record<string, unknown>) => http.post('/lines', dto).then((r) => r.data.data),
  updateLine: (id: string, dto: Record<string, unknown>) =>
    http.put(`/lines/${id}`, dto).then((r) => r.data.data),
  deleteLine: (id: string) => http.delete(`/lines/${id}`).then((r) => r.data.data),
  getTopology: () => http.get('/topology').then((r) => r.data.data),
  syncTopology: (autoDiscover = true) =>
    http.post('/topology/sync', { autoDiscover }).then((r) => r.data.data),
  getPortalSummary: () => http.get('/portal/summary').then((r) => r.data.data),

  // Automation: Alerts, Auto-Heal, Releases, Port Forwards (realm) & Upstream Sync
  getAutomationConfig: () => http.get('/automation/config').then((r) => r.data.data),
  updateAutomationConfig: (dto: Record<string, unknown>) =>
    http.put('/automation/config', dto).then((r) => r.data.data),
  testAlert: () => http.post('/automation/test-alert').then((r) => r.data.data),
  checkReleases: (force = false) =>
    http.get('/automation/releases', { params: { force } }).then((r) => r.data.data),
  listForwards: (hostId?: string) =>
    http.get('/forwards', { params: hostId ? { hostId } : {} }).then((r) => r.data.data),
  createForward: (dto: Record<string, unknown>) =>
    http.post('/forwards', dto).then((r) => r.data.data),
  deleteForward: (id: string) => http.delete(`/forwards/${id}`).then((r) => r.data.data),
  previewHostToml: (hostId: string) =>
    http.get(`/forwards/host/${hostId}/toml`).then((r) => r.data.data),
  syncHostForwardsSsh: (hostId: string) =>
    http
      .post(`/forwards/host/${hostId}/sync-ssh`, {}, { timeout: 100000 })
      .then((r) => r.data.data),
  syncPlaneNow: (planeId: string) =>
    http
      .post(`/automation/planes/${planeId}/sync`, {}, { timeout: 40000 })
      .then((r) => r.data.data),
};
