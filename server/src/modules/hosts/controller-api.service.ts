import { Injectable } from '@nestjs/common';
import { getAppConfig } from 'src/common/config.util';
import { decryptSecret } from 'src/common/crypto.util';
import { Host, HostLiveStatus } from './host.schema';

interface RateCacheEntry {
  atMs: number;
  upload: number;
  download: number;
}

@Injectable()
export class ControllerApiService {
  private readonly rateCache = new Map<string, RateCacheEntry>();

  private getSecret(host: Host): string {
    if (!host.controllerSecretEnc) return '';
    return decryptSecret(host.controllerSecretEnc, getAppConfig().encryptionKey);
  }

  private async requestJson<T = Record<string, unknown>>(
    host: Host,
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    if (!host.controllerUrl) {
      throw new Error('controllerUrl is not configured on this host');
    }
    const base = host.controllerUrl.replace(/\/+$/, '');
    const url = `${base}${path.startsWith('/') ? path : '/' + path}`;
    const secret = this.getSecret(host);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 6000);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (secret) {
        headers.Authorization = `Bearer ${secret}`;
      }
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
      }
      if (res.status === 204) return {} as T;
      const text = await res.text();
      return text ? (JSON.parse(text) as T) : ({} as T);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Probes a remote sing-box (experimental.clash_api) or mihomo/Clash REST API.
   */
  async probeHost(host: Host & { _id?: unknown }): Promise<HostLiveStatus> {
    const checkedAt = new Date();
    if (!host.controllerUrl) {
      return {
        ...(host.lastStatus || {}),
        online: Boolean(
          host.lastStatus?.checkedAt &&
            Date.now() - new Date(host.lastStatus.checkedAt).getTime() < 180_000,
        ),
        checkedAt,
        error: host.lastStatus?.checkedAt
          ? undefined
          : 'No controllerUrl configured (awaiting agent heartbeat)',
      };
    }

    try {
      const [verRes, cfgRes, proxyRes, connRes, ruleRes] = await Promise.allSettled([
        this.requestJson<{ version?: string; meta?: boolean }>(host, '/version'),
        this.requestJson<{ mode?: string }>(host, '/configs'),
        this.requestJson<{ proxies?: Record<string, unknown> }>(host, '/proxies'),
        this.requestJson<{
          downloadTotal?: number;
          uploadTotal?: number;
          connections?: unknown[];
        }>(host, '/connections'),
        this.requestJson<{ rules?: unknown[] }>(host, '/rules'),
      ]);

      if (verRes.status === 'rejected' && connRes.status === 'rejected') {
        throw verRes.reason || connRes.reason;
      }

      const verStr = verRes.status === 'fulfilled' ? verRes.value.version || '' : '';
      let detectedEngine: 'sing-box' | 'mihomo' | 'unknown' = 'unknown';
      if (verStr.toLowerCase().includes('sing-box')) {
        detectedEngine = 'sing-box';
      } else if (
        verStr.toLowerCase().includes('mihomo') ||
        (verRes.status === 'fulfilled' && verRes.value.meta)
      ) {
        detectedEngine = 'mihomo';
      } else if (host.engine) {
        detectedEngine = host.engine;
      }

      const totalUp = connRes.status === 'fulfilled' ? Number(connRes.value.uploadTotal || 0) : 0;
      const totalDown =
        connRes.status === 'fulfilled' ? Number(connRes.value.downloadTotal || 0) : 0;
      const activeConns =
        connRes.status === 'fulfilled' && Array.isArray(connRes.value.connections)
          ? connRes.value.connections.length
          : 0;

      // Compute instantaneous B/s from previous probe delta
      const cacheKey = String(host._id || host.name);
      const nowMs = Date.now();
      let upRate = 0;
      let downRate = 0;
      const prev = this.rateCache.get(cacheKey);
      if (prev && nowMs > prev.atMs && totalUp >= prev.upload && totalDown >= prev.download) {
        const dtSec = (nowMs - prev.atMs) / 1000;
        upRate = Math.round((totalUp - prev.upload) / dtSec);
        downRate = Math.round((totalDown - prev.download) / dtSec);
      }
      this.rateCache.set(cacheKey, {
        atMs: nowMs,
        upload: totalUp,
        download: totalDown,
      });

      return {
        ...(host.lastStatus || {}),
        online: true,
        checkedAt,
        engineVersion: verStr || 'connected',
        detectedEngine,
        mode: cfgRes.status === 'fulfilled' ? cfgRes.value.mode || '' : '',
        activeConnections: activeConns,
        uploadRateBps: upRate,
        downloadRateBps: downRate,
        totalUploadBytes: totalUp,
        totalDownloadBytes: totalDown,
        proxyCount:
          proxyRes.status === 'fulfilled' && proxyRes.value.proxies
            ? Object.keys(proxyRes.value.proxies).length
            : 0,
        ruleCount:
          ruleRes.status === 'fulfilled' && Array.isArray(ruleRes.value.rules)
            ? ruleRes.value.rules.length
            : 0,
        error: undefined,
      };
    } catch (err) {
      return {
        ...(host.lastStatus || {}),
        online: false,
        checkedAt,
        uploadRateBps: 0,
        downloadRateBps: 0,
        error: (err as Error).message || 'Controller unreachable',
      };
    }
  }

  async getProxies(host: Host) {
    return this.requestJson<{ proxies: Record<string, unknown> }>(host, '/proxies');
  }

  async testProxyDelay(
    host: Host,
    proxyName: string,
    testUrl = 'http://www.gstatic.com/generate_204',
    timeoutMs = 5000,
  ) {
    const q = new URLSearchParams({
      url: testUrl,
      timeout: String(timeoutMs),
    });
    return this.requestJson<{ delay?: number; message?: string }>(
      host,
      `/proxies/${encodeURIComponent(proxyName)}/delay?${q.toString()}`,
      { timeoutMs: timeoutMs + 2500 },
    );
  }

  async selectProxy(host: Host, groupName: string, proxyName: string) {
    await this.requestJson(host, `/proxies/${encodeURIComponent(groupName)}`, {
      method: 'PUT',
      body: { name: proxyName },
    });
    return { group: groupName, selected: proxyName };
  }

  async getConnections(host: Host) {
    return this.requestJson<{
      downloadTotal: number;
      uploadTotal: number;
      connections: Record<string, unknown>[];
    }>(host, '/connections');
  }

  async closeConnection(host: Host, connId: string) {
    await this.requestJson(host, `/connections/${encodeURIComponent(connId)}`, {
      method: 'DELETE',
    });
    return { closed: connId };
  }

  async closeAllConnections(host: Host) {
    await this.requestJson(host, '/connections', { method: 'DELETE' });
    return { closedAll: true };
  }

  async reloadConfig(host: Host, path = '') {
    await this.requestJson(host, '/configs?force=true', {
      method: 'PUT',
      body: { path },
    });
    return { reloaded: true };
  }
}
