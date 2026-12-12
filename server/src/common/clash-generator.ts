import * as yaml from 'js-yaml';
import { readFileSync } from 'fs';
import { join } from 'path';

export type SubType = 'all' | 'custom';

export interface SubQuery {
  subType: SubType;
  proxyIds: string[];
  withCorp: boolean;
  groupIds: string[];
}

export interface ProxyItem {
  name: string;
  type: string;
  [key: string]: unknown;
}

export type GroupType = 'url-test' | 'fallback' | 'select' | 'load-balance' | 'relay';

export interface GroupItem {
  name: string;
  type: GroupType;
  proxies: string[];
  strategy?: 'consistent-hashing' | 'round-robin';
  use?: string[];
  filter?: string;
}

export interface ProxyGroupItem extends GroupItem {
  interval?: number;
  tolerance?: number;
}

export interface ClashTemplate {
  proxies?: ProxyItem[];
  'proxy-groups'?: ProxyGroupItem[];
  'proxy-providers'?: Record<string, unknown>;
  rules?: string[];
  [key: string]: unknown;
}

export interface PlaneInput {
  name: string;
  link: string;
  interval?: number;
}

export interface GenerateConfig {
  groups?: GroupItem[];
  rules: string[];
  templateString: string;
  planes: PlaneInput[];
  urlTestConfig?: {
    interval: number;
    tolerance: number;
  };
  baseGroupName?: string;
  autoTestGroupName?: string;
  userUuid?: string;
}

export function injectUserUuid(proxy: ProxyItem, userUuid?: string): ProxyItem {
  if (!userUuid) return proxy;
  const type = String(proxy.type || '').toLowerCase();
  if (type === 'vless' || type === 'vmess') {
    return { ...proxy, uuid: userUuid };
  }
  return proxy;
}

export function generateClashConfig(
  rawProxies: Record<string, unknown>[],
  config?: GenerateConfig,
): string {
  const {
    groups = [],
    planes = [],
    rules = [],
    templateString = '',
    urlTestConfig = {
      interval: 180,
      tolerance: 20,
    },
    baseGroupName = 'PROXY',
    autoTestGroupName = '♻️自动测速',
    userUuid,
  } = config || {};

  const proxies: ProxyItem[] = rawProxies
    .map((item): Record<string, unknown> => {
      const doc = item._doc as Record<string, unknown> | undefined;
      return doc ? { ...doc, _id: undefined } : { ...item, _id: undefined };
    })
    .filter((item) => Boolean(item.clashRule))
    .map((item) => {
      const parsed = yaml.load(item.clashRule as string) as ProxyItem;
      return injectUserUuid(parsed, userUuid);
    });

  const template = (yaml.load(templateString) || {}) as ClashTemplate;
  template.proxies = [...(template.proxies || []), ...proxies];

  const baseGroup = getBaseGroup(proxies, baseGroupName, autoTestGroupName);
  template['proxy-groups'] = [...(template['proxy-groups'] || []), ...baseGroup];

  if (groups.length > 0) {
    addExtraGroups(template, groups, baseGroupName);
  }
  if (rules.length > 0) {
    template.rules = [...rules, ...(template.rules || [])];
  }
  if (planes.length > 0) {
    addExtraPlanes(template, planes, urlTestConfig.interval, autoTestGroupName);
  }

  formatGroupWithInterval(template, urlTestConfig.interval, urlTestConfig.tolerance);
  clearLoopProxyGroup(template, baseGroupName);
  formatProxies(template);
  fixOrphanRuleTargets(template, baseGroupName);

  return yaml.dump(template);
}

function formatGroupWithInterval(template: ClashTemplate, interval: number, tolerance: number) {
  template['proxy-groups'] = (template['proxy-groups'] || []).map((group) => {
    if (group.type === 'url-test') {
      return { ...group, interval, tolerance };
    }
    if (group.type === 'fallback' || group.type === 'load-balance') {
      return { ...group, interval };
    }
    return group;
  });
}

function addExtraPlanes(
  template: ClashTemplate,
  planes: PlaneInput[],
  interval: number,
  autoTestGroupName: string,
) {
  const newProviders = planes.map((p) => ({
    name: p.name,
    type: 'http',
    url: p.link,
    interval: p.interval || 1800,
    filter: '^(?:(?!官网|订阅).)*$',
    path: `./proxy-providers/${p.name}.yaml`,
    'health-check': {
      enable: true,
      url: 'http://www.gstatic.com/generate_204',
      interval: interval || 120,
    },
  }));

  const groups = template['proxy-groups'] || [];
  const autoTestIndex = groups.findIndex((g) => g.name === autoTestGroupName);
  const providerMap: Record<string, unknown> = {
    ...(template['proxy-providers'] || {}),
  };

  for (const p of newProviders) {
    if (autoTestIndex > -1) {
      groups[autoTestIndex].use = [...(groups[autoTestIndex].use || []), p.name];
    }
    const { name, ...rest } = p;
    providerMap[name] = rest;
  }

  template['proxy-providers'] = providerMap;
}

function clearLoopProxyGroup(template: ClashTemplate, baseGroupName: string) {
  const allGroups = template['proxy-groups'] || [];
  const referencingBase = new Set(
    allGroups.filter((g) => g?.proxies?.includes(baseGroupName)).map((g) => g.name),
  );
  const baseIdx = allGroups.findIndex((g) => g.name === baseGroupName);
  if (baseIdx > -1) {
    allGroups[baseIdx] = {
      ...allGroups[baseIdx],
      proxies: (allGroups[baseIdx].proxies || []).filter((p) => !referencingBase.has(p)),
    };
  }
}

function formatProxies(template: ClashTemplate) {
  template.proxies = (template.proxies || []).map((p) => ({
    ...p,
    port: p.ports ? undefined : p.port,
    'auth-str': undefined,
    'up-speed': undefined,
    'down-speed': undefined,
  }));
}

function addExtraGroups(template: ClashTemplate, groups: GroupItem[], baseGroupName: string) {
  const extraGroups: ProxyGroupItem[] = groups.map((g) => {
    const dto: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(g)) {
      if (Array.isArray(v)) {
        if (v.length > 0) dto[k] = v;
      } else if (v) {
        dto[k] = v;
      }
    }
    return dto as unknown as ProxyGroupItem;
  });

  const existingGroups = template['proxy-groups'] || [];
  const baseIndex = existingGroups.findIndex((g) => g.name === baseGroupName);
  if (baseIndex > -1) {
    const baseGroup = existingGroups[baseIndex];
    baseGroup.proxies = [
      baseGroup.proxies[0],
      ...extraGroups.map((g) => g.name),
      ...baseGroup.proxies.slice(1),
    ].filter(Boolean);
  }
  template['proxy-groups'] = [...existingGroups, ...extraGroups];
}

function getBaseGroup(
  proxies: ProxyItem[],
  baseGroupName: string,
  autoTestGroupName: string,
): ProxyGroupItem[] {
  const names = proxies.map((p) => p.name);
  return [
    {
      name: baseGroupName,
      type: 'select',
      proxies: [autoTestGroupName, ...names],
    },
    {
      name: autoTestGroupName,
      type: 'url-test',
      proxies: names,
    },
  ];
}

function fixOrphanRuleTargets(template: ClashTemplate, baseGroupName: string) {
  const validTargets = new Set<string>(['DIRECT', 'REJECT', 'GLOBAL', baseGroupName]);
  for (const g of template['proxy-groups'] || []) {
    validTargets.add(g.name);
  }
  for (const p of template.proxies || []) {
    validTargets.add(p.name);
  }
  if (template['proxy-providers']) {
    for (const name of Object.keys(template['proxy-providers'])) {
      validTargets.add(name);
    }
  }
  template.rules = (template.rules || []).map((rule) => {
    const parts = rule.split(',');
    if (parts.length < 2) return rule;
    const lastPart = parts[parts.length - 1].trim();
    const targetIndex = lastPart === 'no-resolve' ? parts.length - 2 : parts.length - 1;
    const target = parts[targetIndex]?.trim();
    if (target && !validTargets.has(target)) {
      parts[targetIndex] = baseGroupName;
    }
    return parts.join(',');
  });
}

export function loadDefaultTemplateYaml(): string {
  const candidates = [
    join(__dirname, '..', 'template', 'template.yaml'),
    join(process.cwd(), 'src', 'template', 'template.yaml'),
    join(process.cwd(), 'server', 'src', 'template', 'template.yaml'),
  ];
  for (const p of candidates) {
    try {
      return readFileSync(p, 'utf-8');
    } catch {
      // try next candidate
    }
  }
  throw new Error('Default template.yaml not found, searched: ' + candidates.join(', '));
}
