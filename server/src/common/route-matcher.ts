import * as yaml from 'js-yaml';

export interface RouteTestResult {
  input: string;
  host: string;
  port: number;
  matched: boolean;
  ruleIndex: number;
  matchedRule: string;
  target: string;
  note?: string;
}

function ipToLong(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

function matchCidr(ip: string, cidr: string): boolean {
  const [net, bitsStr] = cidr.split('/');
  const ipNum = ipToLong(ip);
  const netNum = ipToLong(net);
  if (ipNum === null || netNum === null) return false;
  const bits = Number(bitsStr ?? 32);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

// Well-known anchor sets for instant offline dry-run simulation in UI
const KNOWN_GEOSITE_HINTS: Record<string, string[]> = {
  'category-ai-!cn': [
    'claude.ai',
    'claude.com',
    'anthropic.com',
    'openai.com',
    'chatgpt.com',
    'gemini.google.com',
    'generativelanguage.googleapis.com',
    'perplexity.ai',
    'cursor.sh',
    'cursor.com',
    'poe.com',
    'copilot.com',
    'githubcopilot.com',
    'x.ai',
  ],
  cn: [
    'baidu.com',
    'qq.com',
    'taobao.com',
    'tmall.com',
    'jd.com',
    'bilibili.com',
    'zhihu.com',
    'weibo.com',
    'wechat.com',
    'weixin.qq.com',
    '163.com',
    'aliyun.com',
    'douyin.com',
    'xiaohongshu.com',
    'ip.3322.net',
    'cn',
  ],
  google: ['google.com', 'googleapis.com', 'gstatic.com', 'gmail.com', 'goog'],
  youtube: ['youtube.com', 'youtu.be', 'googlevideo.com'],
  github: ['github.com', 'githubusercontent.com', 'github.io'],
  twitter: ['twitter.com', 'x.com', 'twimg.com'],
  telegram: ['telegram.org', 't.me', 'telegram.me'],
  netflix: ['netflix.com', 'nflxvideo.net'],
  'apple-cn': ['apple.com.cn', 'icloud.com.cn', 'cdn-apple.com'],
  'category-ads-all': ['doubleclick.net', 'googlesyndication.com', 'adservice.google.com'],
  private: ['localhost', 'local', 'lan', 'home.arpa'],
  'geolocation-!cn': [
    'google.com',
    'youtube.com',
    'github.com',
    'claude.ai',
    'openai.com',
    'chatgpt.com',
    'x.com',
    'netflix.com',
    'cloudflare.com',
    'aws.amazon.com',
    'wikipedia.org',
    'reddit.com',
    'discord.com',
  ],
};

function suffixMatches(host: string, suffix: string): boolean {
  const h = host.toLowerCase();
  const s = suffix.toLowerCase().replace(/^\./, '');
  return h === s || h.endsWith(`.${s}`);
}

function parseTarget(input: string): { host: string; port: number } {
  const trimmed = input.trim();
  try {
    const withProto = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    const port = u.port ? Number(u.port) : u.protocol === 'http:' ? 80 : 443;
    return { host: u.hostname.toLowerCase(), port };
  } catch {
    return { host: trimmed.toLowerCase(), port: 443 };
  }
}

export function simulateRoute(yamlString: string, input: string): RouteTestResult {
  const { host, port } = parseTarget(input);
  const doc = (yaml.load(yamlString) || {}) as { rules?: string[] };
  const rules = Array.isArray(doc.rules) ? doc.rules : [];

  for (let i = 0; i < rules.length; i++) {
    const raw = String(rules[i]).trim();
    if (!raw || raw.startsWith('#')) continue;

    // Handle AND rules lightly: AND,((DOMAIN-SUFFIX,a),(DOMAIN-KEYWORD,b)),TARGET
    if (raw.startsWith('AND,')) {
      const lastComma = raw.lastIndexOf(',');
      const target = raw.slice(lastComma + 1).trim();
      const expr = raw.slice(4, lastComma);
      const subMatches = [...expr.matchAll(/\((DOMAIN-SUFFIX|DOMAIN-KEYWORD|DOMAIN),([^)]+)\)/g)];
      if (subMatches.length > 0) {
        const allOk = subMatches.every(([, type, val]) => {
          if (type === 'DOMAIN') return host === val.toLowerCase();
          if (type === 'DOMAIN-SUFFIX') return suffixMatches(host, val);
          if (type === 'DOMAIN-KEYWORD') return host.includes(val.toLowerCase());
          return false;
        });
        if (allOk) {
          return {
            input,
            host,
            port,
            matched: true,
            ruleIndex: i + 1,
            matchedRule: raw,
            target,
          };
        }
      }
      continue;
    }

    const parts = raw.split(',').map((p) => p.trim());
    const type = parts[0].toUpperCase();
    if (type === 'MATCH') {
      return {
        input,
        host,
        port,
        matched: true,
        ruleIndex: i + 1,
        matchedRule: raw,
        target: parts[1] || 'DIRECT',
      };
    }
    if (parts.length < 3) continue;

    const value = parts[1];
    const target =
      parts[parts.length - 1] === 'no-resolve' ? parts[parts.length - 2] : parts[parts.length - 1];

    if (type === 'DOMAIN' && host === value.toLowerCase()) {
      return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
    }
    if (type === 'DOMAIN-SUFFIX' && suffixMatches(host, value)) {
      return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
    }
    if (type === 'DOMAIN-KEYWORD' && host.includes(value.toLowerCase())) {
      return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
    }
    if (type === 'IP-CIDR' && matchCidr(host, value)) {
      return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
    }
    if (type === 'DST-PORT') {
      const ports = value.split('/').map((p) => Number(p.trim()));
      if (ports.includes(port)) {
        return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
      }
    }
    if (type === 'GEOSITE') {
      const cat = value.toLowerCase();
      const hints = KNOWN_GEOSITE_HINTS[cat];
      if (hints && hints.some((s) => suffixMatches(host, s))) {
        return {
          input,
          host,
          port,
          matched: true,
          ruleIndex: i + 1,
          matchedRule: raw,
          target,
          note: `simulated via geosite:${cat} hint set`,
        };
      }
    }
    if (type === 'GEOIP' && value.toLowerCase() === 'private') {
      if (
        matchCidr(host, '10.0.0.0/8') ||
        matchCidr(host, '172.16.0.0/12') ||
        matchCidr(host, '192.168.0.0/16') ||
        matchCidr(host, '127.0.0.0/8') ||
        matchCidr(host, '100.64.0.0/10')
      ) {
        return { input, host, port, matched: true, ruleIndex: i + 1, matchedRule: raw, target };
      }
    }
  }

  return {
    input,
    host,
    port,
    matched: false,
    ruleIndex: -1,
    matchedRule: '',
    target: 'UNMATCHED',
  };
}
