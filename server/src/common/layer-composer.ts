import * as yaml from 'js-yaml';

export type LayerKind = 'base' | 'dns' | 'rules' | 'patch';

export interface ConfigLayerInput {
  _id?: string;
  name: string;
  kind: LayerKind;
  content?: string;
  rules?: string[];
  position?: 'prepend' | 'append';
  priority?: number;
}

export interface ComposeTemplateInput {
  parentYaml?: string;
  layers: ConfigLayerInput[];
  targetRemaps?: Record<string, string>;
  extraRulesPrepend?: string[];
  extraRulesAppend?: string[];
  overrideYaml?: string;
}

export interface ComposeResult {
  yamlString: string;
  ruleCount: number;
  appliedLayers: string[];
  warnings: string[];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined) continue;
    if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = deepMerge(out[k] as Record<string, unknown>, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function extractRuleLines(layer: ConfigLayerInput): string[] {
  const lines: string[] = [];
  if (Array.isArray(layer.rules)) {
    for (const r of layer.rules) {
      const trimmed = String(r || '').trim();
      if (trimmed && !trimmed.startsWith('#')) lines.push(trimmed);
    }
  }
  if (layer.content && layer.content.trim()) {
    const parsed = yaml.load(layer.content);
    if (Array.isArray(parsed)) {
      for (const r of parsed) {
        const trimmed = String(r || '').trim();
        if (trimmed && !trimmed.startsWith('#')) lines.push(trimmed);
      }
    } else if (isPlainObject(parsed) && Array.isArray(parsed.rules)) {
      for (const r of parsed.rules) {
        const trimmed = String(r || '').trim();
        if (trimmed && !trimmed.startsWith('#')) lines.push(trimmed);
      }
    } else if (typeof parsed === 'string') {
      for (const raw of parsed.split('\n')) {
        const trimmed = raw.replace(/^\s*-\s*/, '').trim();
        if (trimmed && !trimmed.startsWith('#')) lines.push(trimmed);
      }
    }
  }
  return lines;
}

export function remapRuleTarget(rule: string, remaps: Record<string, string>): string {
  if (!remaps || Object.keys(remaps).length === 0) return rule;
  const parts = rule.split(',');
  if (parts.length < 2) return rule;
  const last = parts[parts.length - 1].trim();
  const targetIdx = last === 'no-resolve' ? parts.length - 2 : parts.length - 1;
  const target = parts[targetIdx]?.trim();
  if (target && Object.prototype.hasOwnProperty.call(remaps, target)) {
    parts[targetIdx] = remaps[target];
    return parts.join(',');
  }
  return rule;
}

function dedupeRules(rules: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rules) {
    const norm = r.trim();
    if (!norm || norm.startsWith('#')) continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/**
 * Deterministically composes layered Clash/mihomo configuration:
 *   1. Optional parent template YAML
 *   2. `base` layers (core ports, sniffer, geodata, geox-url)
 *   3. `dns` layers (nameserver, policy, enhanced-mode)
 *   4. `rules` layers (sorted by priority; prepend vs append around parent rules)
 *   5. `patch` layers (extra proxies, proxy-groups, config overrides)
 *   6. Template-level extraRulesPrepend / extraRulesAppend / overrideYaml / targetRemaps
 */
export function composeLayeredTemplate(input: ComposeTemplateInput): ComposeResult {
  const warnings: string[] = [];
  const appliedLayers: string[] = [];

  let doc: Record<string, unknown> = {};
  if (input.parentYaml && input.parentYaml.trim()) {
    const loaded = yaml.load(input.parentYaml);
    if (isPlainObject(loaded)) {
      doc = { ...loaded };
    } else {
      warnings.push('parentYaml did not parse to a YAML object');
    }
  }

  let rules: string[] = Array.isArray(doc.rules)
    ? doc.rules.map((r) => String(r).trim()).filter(Boolean)
    : [];

  const sortedLayers = [...(input.layers || [])].sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );

  // 1. Base & DNS layers
  for (const layer of sortedLayers) {
    if (layer.kind !== 'base' && layer.kind !== 'dns') continue;
    if (!layer.content?.trim()) continue;
    try {
      const parsed = yaml.load(layer.content);
      if (isPlainObject(parsed)) {
        const { rules: layerRules, ...rest } = parsed;
        if (layer.kind === 'dns' && !rest.dns && (rest.nameserver || rest['enhanced-mode'])) {
          doc = deepMerge(doc, { dns: rest });
        } else {
          doc = deepMerge(doc, rest);
        }
        if (Array.isArray(layerRules)) {
          rules = [...rules, ...layerRules.map((r) => String(r).trim())];
        }
        appliedLayers.push(`${layer.kind}:${layer.name}`);
      }
    } catch (err) {
      warnings.push(`Layer ${layer.name} YAML error: ${(err as Error).message}`);
    }
  }

  // 2. Rules layers
  const prependRules: string[] = [];
  const appendRules: string[] = [];
  for (const layer of sortedLayers) {
    if (layer.kind !== 'rules') continue;
    try {
      const extracted = extractRuleLines(layer);
      if (layer.position === 'prepend') {
        prependRules.push(...extracted);
      } else {
        appendRules.push(...extracted);
      }
      appliedLayers.push(`rules:${layer.name}`);
    } catch (err) {
      warnings.push(`Rule layer ${layer.name} error: ${(err as Error).message}`);
    }
  }
  rules = [...prependRules, ...rules, ...appendRules];

  // 3. Patch layers
  for (const layer of sortedLayers) {
    if (layer.kind !== 'patch') continue;
    if (!layer.content?.trim()) continue;
    try {
      const parsed = yaml.load(layer.content);
      if (isPlainObject(parsed)) {
        const {
          proxies: patchProxies,
          'proxy-groups': patchGroups,
          rules: patchRules,
          ...rest
        } = parsed;
        doc = deepMerge(doc, rest);
        if (Array.isArray(patchProxies)) {
          doc.proxies = [...(Array.isArray(doc.proxies) ? doc.proxies : []), ...patchProxies];
        }
        if (Array.isArray(patchGroups)) {
          doc['proxy-groups'] = [
            ...(Array.isArray(doc['proxy-groups']) ? doc['proxy-groups'] : []),
            ...patchGroups,
          ];
        }
        if (Array.isArray(patchRules)) {
          const list = patchRules.map((r) => String(r).trim()).filter(Boolean);
          rules = layer.position === 'prepend' ? [...list, ...rules] : [...rules, ...list];
        }
        appliedLayers.push(`patch:${layer.name}`);
      }
    } catch (err) {
      warnings.push(`Patch layer ${layer.name} error: ${(err as Error).message}`);
    }
  }

  // 4. Template-level overrideYaml
  if (input.overrideYaml && input.overrideYaml.trim()) {
    try {
      const parsed = yaml.load(input.overrideYaml);
      if (isPlainObject(parsed)) {
        const { proxies: ovProxies, 'proxy-groups': ovGroups, rules: ovRules, ...rest } = parsed;
        doc = deepMerge(doc, rest);
        if (Array.isArray(ovProxies)) {
          doc.proxies = [...(Array.isArray(doc.proxies) ? doc.proxies : []), ...ovProxies];
        }
        if (Array.isArray(ovGroups)) {
          doc['proxy-groups'] = [
            ...(Array.isArray(doc['proxy-groups']) ? doc['proxy-groups'] : []),
            ...ovGroups,
          ];
        }
        if (Array.isArray(ovRules)) {
          rules = [...rules, ...ovRules.map((r) => String(r).trim())];
        }
        appliedLayers.push('override:template');
      }
    } catch (err) {
      warnings.push(`Template overrideYaml error: ${(err as Error).message}`);
    }
  }

  // 5. Template-level prepend/append rules
  if (input.extraRulesPrepend?.length) {
    rules = [...input.extraRulesPrepend.map((r) => r.trim()).filter(Boolean), ...rules];
  }
  if (input.extraRulesAppend?.length) {
    rules = [...rules, ...input.extraRulesAppend.map((r) => r.trim()).filter(Boolean)];
  }

  // Ensure MATCH stays at the very bottom if present
  const nonMatch: string[] = [];
  let matchRule: string | null = null;
  for (const r of dedupeRules(rules)) {
    if (r.toUpperCase().startsWith('MATCH,')) {
      matchRule = r;
    } else {
      nonMatch.push(r);
    }
  }
  if (matchRule) nonMatch.push(matchRule);

  // 6. Apply target remaps
  const finalRules = input.targetRemaps
    ? nonMatch.map((r) => remapRuleTarget(r, input.targetRemaps!))
    : nonMatch;

  if (!Array.isArray(doc.proxies)) doc.proxies = [];
  if (!Array.isArray(doc['proxy-groups'])) doc['proxy-groups'] = [];
  doc.rules = finalRules;

  return {
    yamlString: yaml.dump(doc, { lineWidth: 120, noRefs: true }),
    ruleCount: finalRules.length,
    appliedLayers,
    warnings,
  };
}
