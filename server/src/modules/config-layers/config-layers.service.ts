import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigLayer, type ConfigLayerDocument } from './config-layer.schema';
import { Template, type TemplateDocument } from 'src/schema/template.schema';
import {
  composeLayeredTemplate,
  type ComposeResult,
  type ConfigLayerInput,
} from 'src/common/layer-composer';
import { simulateRoute, type RouteTestResult } from 'src/common/route-matcher';
import { ValidateService } from 'src/service/validate.service';
import { SingboxConvertService } from 'src/service/singbox-convert.service';

const STARTER_LAYERS: Partial<ConfigLayer>[] = [
  {
    name: 'base-mihomo-core',
    kind: 'base',
    description: 'mihomo 核心配置：sniffer、geodata、tcp-concurrent 与官方 geox-url',
    priority: 10,
    builtIn: true,
    tags: ['starter', 'mihomo'],
    content: `mixed-port: 7890
allow-lan: true
mode: rule
log-level: warning
ipv6: true
tcp-concurrent: true
geodata-mode: true
sniffer:
  enable: true
  force-dns-mapping: true
  parse-pure-ip: true
  override-destination: true
  sniff:
    TLS:
      ports: [443, 8443]
    QUIC:
      ports: [443, 8443]
    HTTP:
      ports: [80, 8080-8880]
      override-destination: true
  skip-domain:
    - "+.push.apple.com"
geox-url:
  geoip: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geoip.dat"
  geosite: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geosite.dat"
  mmdb: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/country.mmdb"
rule-providers: {}
`,
  },
  {
    name: 'dns-china-split',
    kind: 'dns',
    description: '国内翻墙 DNS：国内走 DoH 直连，境外走代理 DoT，避免污染与冗余 fallback',
    priority: 20,
    builtIn: true,
    tags: ['starter', 'china-outbound'],
    content: `dns:
  enable: true
  listen: 0.0.0.0:53
  ipv6: false
  default-nameserver:
    - 223.5.5.5
    - 114.114.114.114
  enhanced-mode: redir-host
  nameserver:
    - 'tls://8.8.4.4#PROXY'
    - 'tls://1.0.0.1#PROXY'
  proxy-server-nameserver:
    - https://doh.pub/dns-query
  nameserver-policy:
    "geosite:cn,private":
      - https://doh.pub/dns-query
      - https://dns.alidns.com/dns-query
`,
  },
  {
    name: 'dns-overseas-return',
    kind: 'dns',
    description: '海外回国 DNS：默认直连 1.1.1.1/8.8.8.8，CN 域名经回国代理走国内 DoH',
    priority: 21,
    builtIn: true,
    tags: ['starter', 'overseas-return'],
    content: `dns:
  enable: true
  listen: 0.0.0.0:53
  ipv6: false
  default-nameserver:
    - 1.1.1.1
    - 8.8.8.8
  enhanced-mode: redir-host
  nameserver:
    - 'tls://1.1.1.1#DIRECT'
    - 'tls://8.8.8.8#DIRECT'
  proxy-server-nameserver:
    - https://cloudflare-dns.com/dns-query
    - https://dns.google/dns-query
  nameserver-policy:
    "geosite:cn":
      - https://doh.pub/dns-query#回国
      - https://dns.alidns.com/dns-query#回国
`,
  },
  {
    name: 'rules-ads-and-private',
    kind: 'rules',
    description: '广告拦截 + 局域网直连（最高优先级前置）',
    position: 'prepend',
    priority: 10,
    builtIn: true,
    tags: ['starter', 'base'],
    rules: ['GEOSITE,category-ads-all,REJECT', 'GEOSITE,private,DIRECT'],
  },
  {
    name: 'rules-ai-services',
    kind: 'rules',
    description: 'AI 服务分流（MetaCubeX category-ai-!cn + Vertex AI，默认指向 AI 分组）',
    position: 'append',
    priority: 30,
    builtIn: true,
    tags: ['starter', 'ai'],
    rules: [
      'DOMAIN-SUFFIX,aiplatform.googleapis.com,AI',
      'DOMAIN-SUFFIX,cursor.com,AI',
      'DOMAIN-SUFFIX,codeium.com,AI',
      'GEOSITE,category-ai-!cn,AI',
    ],
  },
  {
    name: 'rules-china-outbound-core',
    kind: 'rules',
    description: '国内翻墙核心分流：域名规则全在前，GEOIP 在后，单端口兜底兼容 sing-box',
    position: 'append',
    priority: 50,
    builtIn: true,
    tags: ['starter', 'china-outbound'],
    rules: [
      'GEOSITE,github,Github',
      'GEOSITE,twitter,Twitter',
      'GEOSITE,youtube,YouTube',
      'GEOSITE,google,Google',
      'GEOSITE,telegram,Telegram',
      'GEOSITE,netflix,NETFLIX',
      'GEOSITE,apple-cn,DIRECT',
      'GEOSITE,microsoft@cn,DIRECT',
      'GEOSITE,steam@cn,DIRECT',
      'GEOSITE,cn,DIRECT',
      'GEOSITE,geolocation-!cn,PROXY',
      'GEOIP,private,DIRECT,no-resolve',
      'GEOIP,telegram,Telegram',
      'GEOIP,CN,DIRECT',
      'DST-PORT,80,PROXY',
      'DST-PORT,8080,PROXY',
      'DST-PORT,443,PROXY',
      'DST-PORT,8443,PROXY',
      'MATCH,PROXY',
    ],
  },
  {
    name: 'rules-overseas-return-core',
    kind: 'rules',
    description: '海外回国核心分流：CN 域名与冷门 CN IP 走回国，非 CN 域名与兜底全直连',
    position: 'append',
    priority: 55,
    builtIn: true,
    tags: ['starter', 'overseas-return'],
    rules: [
      'GEOSITE,category-ai-!cn,DIRECT',
      'GEOSITE,cn,回国',
      'GEOSITE,geolocation-!cn,DIRECT',
      'GEOSITE,category-scholar-!cn,DIRECT',
      'GEOIP,private,DIRECT,no-resolve',
      'GEOIP,CN,回国',
      'MATCH,DIRECT',
    ],
  },
];

@Injectable()
export class ConfigLayersService implements OnModuleInit {
  private readonly logger = new Logger(ConfigLayersService.name);

  constructor(
    @InjectModel(ConfigLayer.name)
    private readonly layerModel: Model<ConfigLayerDocument>,
    @InjectModel(Template.name)
    private readonly templateModel: Model<TemplateDocument>,
    private readonly validateService: ValidateService,
    private readonly singboxConvertService: SingboxConvertService,
  ) {}

  async onModuleInit() {
    try {
      await this.seedStarterLayers();
    } catch (err) {
      this.logger.warn(`Starter layer seed skipped: ${(err as Error).message}`);
    }
  }

  async seedStarterLayers() {
    for (const item of STARTER_LAYERS) {
      const exists = await this.layerModel.exists({ name: item.name });
      if (!exists) {
        await this.layerModel.create(item);
      }
    }
  }

  async findAllLayers(): Promise<ConfigLayer[]> {
    return this.layerModel.find().sort({ kind: 1, priority: 1, name: 1 }).exec();
  }

  async createLayer(dto: Partial<ConfigLayer>): Promise<ConfigLayer> {
    return this.layerModel.create({ ...dto, builtIn: false });
  }

  async updateLayer(id: string, dto: Partial<ConfigLayer>): Promise<ConfigLayer | null> {
    return this.layerModel.findByIdAndUpdate(id, dto, { new: true }).exec();
  }

  async deleteLayer(id: string) {
    return this.layerModel.deleteOne({ _id: id }).exec();
  }

  /**
   * Resolves a Template record (raw OR layered) into its final Clash YAML string.
   * For legacy `raw` templates (or templates with no mode set), returns `template.content` untouched.
   */
  async resolveTemplateYaml(
    template: Template & { _id?: unknown },
    visited = new Set<string>(),
  ): Promise<ComposeResult> {
    const mode = template.mode || 'raw';
    if (mode === 'raw') {
      return {
        yamlString: template.content || '',
        ruleCount: (template.content || '').split('\n').filter((l) => l.trim().startsWith('- '))
          .length,
        appliedLayers: ['raw'],
        warnings: [],
      };
    }

    const tid = template._id ? String(template._id) : '';
    if (tid) {
      if (visited.has(tid)) {
        return {
          yamlString: template.content || '',
          ruleCount: 0,
          appliedLayers: [],
          warnings: [`Circular parentTemplateId detected at ${template.name}`],
        };
      }
      visited.add(tid);
    }

    let parentYaml = '';
    const parentWarnings: string[] = [];
    if (template.parentTemplateId) {
      const parentDoc = await this.templateModel.findById(template.parentTemplateId).exec();
      if (parentDoc) {
        const parentRes = await this.resolveTemplateYaml(parentDoc, visited);
        parentYaml = parentRes.yamlString;
        parentWarnings.push(...parentRes.warnings);
      } else {
        parentWarnings.push(`parentTemplateId ${template.parentTemplateId} not found`);
      }
    }

    const layerIds = template.layerIds || [];
    const layers: ConfigLayerInput[] = [];
    if (layerIds.length > 0) {
      const found = await this.layerModel.find({ _id: { $in: layerIds } }).exec();
      const byId = new Map(found.map((l) => [String(l._id), l]));
      for (const lid of layerIds) {
        const layer = byId.get(String(lid));
        if (layer) {
          layers.push({
            _id: String(layer._id),
            name: layer.name,
            kind: layer.kind,
            content: layer.content,
            rules: layer.rules,
            position: layer.position,
            priority: layer.priority,
          });
        }
      }
    }

    const res = composeLayeredTemplate({
      parentYaml,
      layers,
      targetRemaps: template.targetRemaps,
      extraRulesPrepend: template.extraRulesPrepend,
      extraRulesAppend: template.extraRulesAppend,
      overrideYaml: template.overrideYaml,
    });

    return {
      ...res,
      warnings: [...parentWarnings, ...res.warnings],
    };
  }

  async previewTemplate(dto: Partial<Template>) {
    const composed = await this.resolveTemplateYaml(dto as Template);
    const singbox = await this.singboxConvertService.convert(composed.yamlString);
    return {
      ...composed,
      singboxOk: singbox.success,
      singboxError: singbox.error,
      singboxJson: singbox.json,
    };
  }

  async validateTemplate(templateId: string) {
    const tpl = await this.templateModel.findById(templateId).exec();
    if (!tpl) {
      return { valid: false, errors: ['Template not found'] };
    }
    const composed = await this.resolveTemplateYaml(tpl);
    const clashCheck = await this.validateService.validate(composed.yamlString);
    const sbCheck = await this.singboxConvertService.convert(composed.yamlString);
    const anchors = (tpl.anchorTests || []).map((a) => {
      const sim = simulateRoute(composed.yamlString, a.url);
      return {
        ...a,
        actual: sim.target,
        matchedRule: sim.matchedRule,
        pass: sim.target === a.expectGroup,
      };
    });

    return {
      valid: clashCheck.valid && sbCheck.success && anchors.every((a) => a.pass),
      clash: clashCheck,
      singbox: { valid: sbCheck.success, error: sbCheck.error },
      appliedLayers: composed.appliedLayers,
      warnings: composed.warnings,
      anchors,
    };
  }

  async testRoutes(
    templateIdOrYaml: { templateId?: string; yamlString?: string },
    urls: string[],
  ): Promise<RouteTestResult[]> {
    let yamlStr = templateIdOrYaml.yamlString || '';
    if (!yamlStr && templateIdOrYaml.templateId) {
      const tpl = await this.templateModel.findById(templateIdOrYaml.templateId).exec();
      if (tpl) {
        const res = await this.resolveTemplateYaml(tpl);
        yamlStr = res.yamlString;
      }
    }
    return urls.map((u) => simulateRoute(yamlStr, u));
  }
}
