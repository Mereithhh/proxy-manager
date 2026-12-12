import { Injectable } from '@nestjs/common';
import { ConfigProvider } from 'src/provider/config.provider';
import { GroupProvider } from 'src/provider/group.provider';
import { NodeProvider } from 'src/provider/node.provider';
import { PlaneProvider } from 'src/provider/plane.provider';
import { RuleProvider } from 'src/provider/rule.provider';
import { SubProvider } from 'src/provider/sub.provider';
import { TemplateProvider } from 'src/provider/template.provider';
import { ConfigLayersService } from 'src/modules/config-layers/config-layers.service';
import { Group } from 'src/schema/group.schema';
import { Sub } from 'src/schema/sub.schema';
import { type GroupItem, generateClashConfig } from 'src/common/clash-generator';
import { changeProxyRate } from 'src/common/proxy-rate.util';
import { removeDoc } from 'src/util/wash';

export interface GenerateSubParams {
  path: string;
  upload?: string;
  download?: string;
  delay?: string;
  skipQuotaCheck?: boolean;
}

export interface GenerateSubResult {
  success: boolean;
  yamlString?: string;
  error?: string;
  httpStatus?: number;
  blockedReason?: string;
  subId?: string;
  subName?: string;
  userInfoHeader?: string;
}

@Injectable()
export class SubGenerationService {
  constructor(
    private readonly nodeProvider: NodeProvider,
    private readonly groupProvider: GroupProvider,
    private readonly subProvider: SubProvider,
    private readonly ruleProvider: RuleProvider,
    private readonly templateProvider: TemplateProvider,
    private readonly configProvider: ConfigProvider,
    private readonly planeProvider: PlaneProvider,
    private readonly configLayersService: ConfigLayersService,
  ) {}

  private buildUserInfoHeader(sub: Sub): string {
    const upload = Math.max(0, Math.floor(sub.trafficUsedUpload || 0));
    const download = Math.max(0, Math.floor(sub.trafficUsedDownload || 0));
    const total = Math.max(0, Math.floor(sub.trafficLimitBytes || 0));
    const expire = sub.expireAt ? Math.floor(new Date(sub.expireAt).getTime() / 1000) : 0;
    return `upload=${upload}; download=${download}; total=${total}; expire=${expire}`;
  }

  private checkSubQuota(sub: Sub): { allowed: boolean; reason?: string } {
    if (sub.enabled === false) {
      return { allowed: false, reason: 'subscription_disabled' };
    }
    if (sub.expireAt && new Date(sub.expireAt).getTime() < Date.now()) {
      return { allowed: false, reason: 'subscription_expired' };
    }
    const used = (sub.trafficUsedUpload || 0) + (sub.trafficUsedDownload || 0);
    if (sub.trafficLimitBytes && sub.trafficLimitBytes > 0 && used >= sub.trafficLimitBytes) {
      return { allowed: false, reason: 'traffic_quota_exceeded' };
    }
    return { allowed: true };
  }

  async generateSubscription(params: GenerateSubParams): Promise<GenerateSubResult> {
    const { path } = params;
    let { upload, download } = params;

    const sub = await this.subProvider.getSubByPath(path);
    if (!sub) {
      return { success: false, error: 'not found', httpStatus: 404 };
    }

    const subId = String((sub as unknown as { _id: unknown })._id);
    const subName = sub.name || 'unnamed';
    const userInfoHeader = this.buildUserInfoHeader(sub);

    if (!params.skipQuotaCheck) {
      const quota = this.checkSubQuota(sub);
      if (!quota.allowed) {
        return {
          success: false,
          error: quota.reason || 'access_denied',
          httpStatus: 403,
          blockedReason: quota.reason,
          subId,
          subName,
          userInfoHeader,
        };
      }
    }

    if (!sub.templateId) {
      return {
        success: false,
        error: 'subscription missing templateId',
        httpStatus: 500,
        subId,
        subName,
      };
    }

    const subType = sub.subType;
    if (!upload || !download) {
      if (sub.rateLimitMbps && sub.rateLimitMbps > 0) {
        upload = String(sub.rateLimitMbps);
        download = String(sub.rateLimitMbps);
      } else if (sub.overWriteSpeed) {
        upload = sub.upload?.toString();
        download = sub.download?.toString();
      }
    }

    const templateRecord = await this.templateProvider.getTemplateById(sub.templateId);
    if (!templateRecord) {
      return {
        success: false,
        error: 'template not found',
        httpStatus: 500,
        subId,
        subName,
      };
    }

    // Supports BOTH legacy raw YAML templates AND v2 layered templates
    const resolvedTpl = await this.configLayersService.resolveTemplateYaml(templateRecord);
    const templateContent = resolvedTpl.yamlString;
    const baseGroupName = templateRecord.baseGroupName || 'PROXY';
    const autoTestGroupName = templateRecord.autoTestGroupName || '♻️自动测速';
    const defaultArr = [baseGroupName, 'DIRECT', autoTestGroupName];

    const allProxies = (await this.nodeProvider.findAll(true))
      .map((i: unknown) => changeProxyRate(i as Record<string, unknown>, upload, download))
      .filter((i) => Boolean(i.clashRule));

    const proxies = this.filterProxies(allProxies, sub);

    const allGroups = await this.groupProvider.findAll();
    const groupsRaw = this.filterGroups(allGroups, sub, proxies, defaultArr);

    let planes = removeDoc(await this.planeProvider.findAll());
    if (subType === 'custom') {
      planes = planes.filter((plane: { _id: string }) => sub.planeIds?.includes(String(plane._id)));
    }

    let groups = this.resolveGroups(groupsRaw, proxies, allProxies, planes, defaultArr);
    groups = this.filterOrphanGroups(groups, proxies, baseGroupName, autoTestGroupName);

    const rules = await this.filterRules(proxies, groups);
    const urlTestConfig = await this.configProvider.getByType('urlTestConfig');

    const yamlString = generateClashConfig(proxies, {
      groups,
      rules,
      templateString: templateContent,
      urlTestConfig,
      planes,
      baseGroupName,
      autoTestGroupName,
      userUuid: sub.userUuid || undefined,
    });

    return {
      success: true,
      yamlString,
      subId,
      subName,
      userInfoHeader,
    };
  }

  private filterProxies(allProxies: any[], sub: any): any[] {
    const subType = sub.subType;
    if (subType === 'custom') {
      return allProxies.filter((item: any) => {
        let tagPass = false;
        if (item.tags?.length && sub.proxyTags?.length) {
          tagPass = item.tags.some((tag: string) => sub.proxyTags?.includes(tag));
        }
        tagPass = tagPass || sub.proxyIds?.includes(String(item._id));
        if (sub.excludeTags?.length) {
          if (sub.excludeTags.some((tag: string) => item.tags?.includes(tag))) {
            return false;
          }
        }
        return tagPass;
      });
    }
    if (subType === 'all') {
      if (sub.excludeTags?.length) {
        return allProxies.filter(
          (item: any) => !sub.excludeTags.some((tag: string) => item.tags?.includes(tag)),
        );
      }
      return allProxies;
    }
    return [];
  }

  private filterGroups(
    allGroups: Group[],
    sub: any,
    proxies: any[],
    defaultArr: string[],
  ): Group[] {
    let groupsRaw: Group[] = [...allGroups];
    if (sub.subType === 'custom') {
      const proxyIdSet = new Set(proxies.map((p: any) => String(p._id)));
      const groupIdSet = new Set(groupsRaw.map((g: any) => String(g._id)));
      groupsRaw = groupsRaw
        .map((group: any) => ({
          ...(group._doc || group),
          proxies: (group.proxies || []).filter(
            (id: string) => proxyIdSet.has(id) || groupIdSet.has(id) || defaultArr.includes(id),
          ),
        }))
        .filter((group: any) => Boolean(group.proxies));
    }
    return groupsRaw;
  }

  private resolveGroups(
    groupsRaw: Group[],
    proxies: any[],
    allProxies: any[],
    planes: any[],
    defaultArr: string[],
  ): GroupItem[] {
    const groups: GroupItem[] = [];
    const activeProxyNames = new Set(proxies.map((p: any) => p.name));

    for (const each of groupsRaw) {
      const hasMatchingTag = (tags?: string[], proxyTags?: string[]) => {
        if (!tags?.length || !proxyTags?.length) return false;
        return tags.some((t) => proxyTags.includes(t));
      };

      const proxyNameFromTags = allProxies
        .filter((item: any) => hasMatchingTag(each?.tags, item?.tags))
        .filter((p: any) => activeProxyNames.has(p.name))
        .map((p: any) => (p._doc ? p._doc.name : p.name));

      const proxyNameFromProxy = allProxies
        .filter((item: any) => each.proxies?.includes(String(item._id)))
        .map((p: any) => (p._doc ? p._doc.name : p.name));

      const proxyNamesFromGroup = groupsRaw
        .filter((item: any) => each.proxies?.includes(String(item._id)))
        .map((g: any) => (g._doc ? g._doc.name : g.name));

      const defaultProxies = (each.proxies || []).filter((p: string) => defaultArr.includes(p));

      const group: GroupItem = {
        name: each.name,
        type: each.type,
        proxies: [
          ...defaultProxies,
          ...proxyNamesFromGroup,
          ...proxyNameFromProxy,
          ...proxyNameFromTags,
        ],
      };

      if (each.use && each.use.length > 0) {
        group.use = each.use
          .map((id: string) => {
            const plane = planes.find((p: any) => String(p._id) === id);
            return plane ? plane.name : '';
          })
          .filter(Boolean);
      }
      if (each.strategy) group.strategy = each.strategy;
      if (each.filter) group.filter = each.filter;

      if (group.proxies.length > 0 || (group.use && group.use.length > 0)) {
        groups.push(group);
      }
    }
    return groups;
  }

  private filterOrphanGroups(
    groups: GroupItem[],
    proxies: any[],
    baseGroupName: string,
    autoTestGroupName: string,
  ): GroupItem[] {
    const allProxyNames = new Set(proxies.map((p: any) => p.name));
    return groups
      .map((thisGroup) => {
        const validGroups = new Set(
          groups
            .filter((g) => g.name !== baseGroupName && g.name !== thisGroup.name)
            .map((g) => g.name),
        );
        validGroups.add(baseGroupName);
        validGroups.add('DIRECT');
        validGroups.add(autoTestGroupName);
        return {
          ...thisGroup,
          proxies: (thisGroup.proxies || []).filter(
            (proxy) => allProxyNames.has(proxy) || validGroups.has(proxy),
          ),
        };
      })
      .filter(
        (g) =>
          (g.proxies && g.proxies.length > 0) || (g.use && g.use.length > 0) || Boolean(g.filter),
      );
  }

  private async filterRules(proxies: any[], groups: GroupItem[]): Promise<string[]> {
    const proxyNames = new Set(proxies.map((i: any) => i.name));
    const groupNames = new Set(groups.map((i: any) => i.name));
    const builtins = new Set(['GLOBAL', 'DIRECT', 'REJECT']);
    return ((await this.ruleProvider.findAll()) || [])
      .map((i: any) => i.content)
      .filter((j: string) => {
        const parts = j.split(',');
        const last = parts[parts.length - 1]?.trim();
        const target = last === 'no-resolve' ? parts[parts.length - 2]?.trim() : last;
        return builtins.has(target) || proxyNames.has(target) || groupNames.has(target);
      });
  }
}
