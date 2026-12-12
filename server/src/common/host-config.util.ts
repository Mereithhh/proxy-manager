import { randomBytes } from 'crypto';

export interface SingboxServerConfigOptions {
  protocol: 'vless-reality' | 'hysteria2' | 'shadowsocks-2022' | 'shadowsocks';
  listenAddress?: string;
  listenPort: number;
  inboundTag?: string;
  decoyDomain: string;
  sni: string;
  clashApiPort: number;
  clashApiBind: string;
  v2rayApiPort: number;
  enableV2rayApi?: boolean;
  blockPrivateIp: boolean;
  allowTailnet?: boolean;
}

export interface RealmForwardRule {
  name?: string;
  listenAddress?: string;
  listenPort?: number;
  remoteHost?: string;
  remotePort?: number;
  protocol?: 'tcp+udp' | 'tcp' | 'udp';
  engine?: 'realm' | 'sing-box';
  enabled?: boolean;
  note?: string;
}

/**
 * Pure sing-box 1.14+ server config builder (zero deprecated fields, route sniff action enabled,
 * supports VLESS-Reality, Hysteria2, and Shadowsocks-2022, private & Tailscale CGNAT isolation).
 */
export function buildSingboxServerConfig(
  sc: SingboxServerConfigOptions,
  users: Array<{ name: string; uuid: string }>,
  secrets: {
    privateKey: string;
    shortId: string;
    clashSecret: string;
    ss2022ServerKey?: string;
    hy2ObfsPassword?: string;
  },
): Record<string, unknown> {
  const listen = sc.listenAddress || '::';
  const tag =
    sc.inboundTag ||
    (sc.protocol === 'hysteria2'
      ? 'hy2-in'
      : sc.protocol === 'shadowsocks-2022' || sc.protocol === 'shadowsocks'
        ? 'ss2022-in'
        : 'vless-reality-in');

  const effectiveUsers =
    users.length > 0 ? users : [{ name: 'default', uuid: '00000000-0000-4000-8000-000000000001' }];

  let inbound: Record<string, unknown>;
  if (sc.protocol === 'hysteria2') {
    inbound = {
      type: 'hysteria2',
      tag,
      listen,
      listen_port: sc.listenPort,
      users: effectiveUsers.map((u) => ({ name: u.name, password: u.uuid })),
      obfs: {
        type: 'salamander',
        password: secrets.hy2ObfsPassword || 'pm-hy2-obfs-key',
      },
      tls: {
        enabled: true,
        server_name: sc.sni,
        certificate_path: '/etc/sing-box/hy2.crt',
        key_path: '/etc/sing-box/hy2.key',
      },
      ignore_client_bandwidth: false,
    };
  } else if (sc.protocol === 'shadowsocks-2022' || sc.protocol === 'shadowsocks') {
    inbound = {
      type: 'shadowsocks',
      tag,
      listen,
      listen_port: sc.listenPort,
      method: '2022-blake3-aes-128-gcm',
      password: secrets.ss2022ServerKey || randomBytes(16).toString('base64'),
      tcp_fast_open: true,
    };
  } else {
    inbound = {
      type: 'vless',
      tag,
      listen,
      listen_port: sc.listenPort,
      tcp_fast_open: true,
      users: effectiveUsers.map((u) => ({
        name: u.name,
        uuid: u.uuid,
        flow: 'xtls-rprx-vision',
      })),
      tls: {
        enabled: true,
        server_name: sc.sni,
        reality: {
          enabled: true,
          handshake: { server: sc.decoyDomain, server_port: 443 },
          private_key: secrets.privateKey,
          short_id: [secrets.shortId],
        },
      },
    };
  }

  const routeRules: Array<Record<string, unknown>> = [{ action: 'sniff' }];
  if (sc.blockPrivateIp) {
    routeRules.push({ ip_is_private: true, action: 'reject' });
  }
  if (!sc.allowTailnet) {
    routeRules.push({ ip_cidr: ['100.64.0.0/10'], action: 'reject' });
  }
  routeRules.push({ protocol: 'bittorrent', action: 'reject' });

  const experimental: Record<string, unknown> = {
    clash_api: {
      external_controller: `${sc.clashApiBind}:${sc.clashApiPort}`,
      secret: secrets.clashSecret,
    },
  };
  if (sc.enableV2rayApi) {
    experimental.v2ray_api = {
      listen: `127.0.0.1:${sc.v2rayApiPort}`,
      stats: {
        enabled: true,
        inbounds: [tag],
        users: effectiveUsers.map((u) => u.name),
      },
    };
  }

  return {
    log: { level: 'warn', timestamp: true },
    inbounds: [inbound],
    outbounds: [{ type: 'direct', tag: 'direct' }],
    route: {
      rules: routeRules,
      final: 'direct',
    },
    experimental,
  };
}

/**
 * Render clean zero-copy realm TOML config for a host's enabled port forwards.
 */
export function renderRealmToml(forwards: RealmForwardRule[]): string {
  const active = forwards.filter((f) => f.enabled !== false && f.engine !== 'sing-box');
  const hasUdp = active.some((f) => f.protocol !== 'tcp');
  const lines: string[] = [
    '# Managed by Proxy Manager v2 — realm port forwarding config',
    `# Generated at ${new Date().toISOString()}`,
    '',
    '[log]',
    'level = "warn"',
    '',
    '[network]',
    'no_tcp = false',
    `use_udp = ${hasUdp ? 'true' : 'false'}`,
    'zero_copy = true',
    '',
  ];

  for (const f of active) {
    const listenAddr = f.listenAddress || '0.0.0.0';
    const listenStr =
      listenAddr.includes(':') && !listenAddr.startsWith('[')
        ? `[${listenAddr}]:${f.listenPort}`
        : `${listenAddr}:${f.listenPort}`;
    const remoteHost = f.remoteHost || '';
    const remoteStr =
      remoteHost.includes(':') && !remoteHost.startsWith('[')
        ? `[${remoteHost}]:${f.remotePort}`
        : `${remoteHost}:${f.remotePort}`;
    lines.push(`# ${f.name || 'forward'}${f.note ? ` — ${f.note}` : ''}`);
    lines.push('[[endpoints]]');
    lines.push(`listen = "${listenStr}"`);
    lines.push(`remote = "${remoteStr}"`);
    lines.push('');
  }
  return lines.join('\n');
}
