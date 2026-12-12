import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { Roles } from 'src/modules/auth/roles.decorator';
import { SubProvider } from 'src/provider/sub.provider';
import { SubGenerationService } from 'src/service/sub-generation.service';
import { ValidateService } from 'src/service/validate.service';
import { SingboxConvertService } from 'src/service/singbox-convert.service';
import { TelemetryService } from 'src/modules/telemetry/telemetry.service';
import { Sub } from 'src/schema/sub.schema';
import { SubQuery, SubType } from 'src/common/clash-generator';
import { makeRandomString } from 'src/common/crypto.util';

@Controller('/api/sub')
export class SubController {
  constructor(
    private readonly subProvider: SubProvider,
    private readonly subGenerationService: SubGenerationService,
    private readonly validateService: ValidateService,
    private readonly singboxConvertService: SingboxConvertService,
    private readonly telemetryService: TelemetryService,
  ) {}

  @UseGuards(AuthGuard)
  @Post()
  async getSubLink(@Body() body: { proxyId?: string; withCorp: boolean; subType: SubType }) {
    const query: SubQuery = {
      subType: body.subType,
      proxyIds: body.proxyId ? [body.proxyId] : [],
      withCorp: body.withCorp,
      groupIds: [],
    };
    return {
      data: await this.subProvider.getSub(query),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Post('/custom')
  async createCustomSub(@Body() body: Partial<Sub>) {
    const payload: Partial<Sub> = {
      ...body,
      userUuid: body.userUuid?.trim() || randomUUID(),
    };
    return {
      data: await this.subProvider.createCustomSub(payload),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/provision-uuids')
  async provisionMissingUuids() {
    const subs = await this.subProvider.getAllCustomSub();
    let provisioned = 0;
    for (const s of subs as Array<Sub & { _id: unknown }>) {
      if (!s.userUuid) {
        await this.subProvider.updateOneById(String(s._id), { userUuid: randomUUID() });
        provisioned++;
      }
    }
    return {
      data: { total: subs.length, provisioned },
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Get('/custom')
  async getCustomSubList() {
    return {
      data: await this.subProvider.getAllCustomSub(),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Put('/custom/:id')
  async updateCustomSub(@Param('id') id: string, @Body() body: Partial<Sub>) {
    return {
      data: await this.subProvider.updateOneById(id, body),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Delete('/custom/:id')
  async deleteCustomSub(@Param('id') id: string) {
    return {
      data: await this.subProvider.deleteById(id),
      status: 'success',
    };
  }

  // ── v2 User-Level Traffic & Access Control endpoints ──

  @UseGuards(AuthGuard)
  @Put('/custom/:id/quota')
  async updateQuota(
    @Param('id') id: string,
    @Body()
    body: {
      enabled?: boolean;
      trafficLimitBytes?: number;
      trafficResetDay?: number;
      expireAt?: string | null;
      rateLimitMbps?: number;
      maxConnections?: number;
      userUuid?: string;
      note?: string;
    },
  ) {
    const patch: Partial<Sub> = {};
    if (body.enabled !== undefined) patch.enabled = body.enabled;
    if (body.trafficLimitBytes !== undefined)
      patch.trafficLimitBytes = Math.max(0, Number(body.trafficLimitBytes));
    if (body.trafficResetDay !== undefined)
      patch.trafficResetDay = Math.min(28, Math.max(1, Number(body.trafficResetDay)));
    if (body.expireAt !== undefined)
      patch.expireAt = body.expireAt ? new Date(body.expireAt) : null;
    if (body.rateLimitMbps !== undefined)
      patch.rateLimitMbps = Math.max(0, Number(body.rateLimitMbps));
    if (body.maxConnections !== undefined)
      patch.maxConnections = Math.max(0, Number(body.maxConnections));
    if (body.userUuid !== undefined) patch.userUuid = body.userUuid.trim();
    if (body.note !== undefined) patch.note = body.note;

    return {
      data: await this.subProvider.updateOneById(id, patch),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Post('/custom/:id/reset-traffic')
  async resetTraffic(@Param('id') id: string) {
    return {
      data: await this.subProvider.updateOneById(id, {
        trafficUsedUpload: 0,
        trafficUsedDownload: 0,
        lastTrafficResetAt: new Date(),
      }),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/custom/:id/rotate-path')
  async rotatePathname(@Param('id') id: string) {
    const pathname = makeRandomString(64);
    await this.subProvider.updateOneById(id, { pathname });
    return {
      data: { id, pathname },
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Get('/custom/:id/logs')
  async getSubLogs(@Param('id') id: string, @Query('limit') limit?: string) {
    return {
      data: await this.telemetryService.getAccessLogs(id, Number(limit) || 50),
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Post('validate-all')
  async validateAllSubs() {
    const subs = await this.subProvider.getAllCustomSub();
    const results = [];
    for (const s of subs) {
      const gen = await this.subGenerationService.generateSubscription({
        path: s.pathname,
        skipQuotaCheck: true,
      });
      if (!gen.success || !gen.yamlString) {
        results.push({
          id: String((s as unknown as { _id: unknown })._id),
          name: s.name || '(unnamed)',
          valid: false,
          clashValid: false,
          singboxValid: false,
          errors: [gen.error || 'generation failed'],
        });
        continue;
      }
      const [clashRes, sbRes] = await Promise.all([
        this.validateService.validate(gen.yamlString),
        this.singboxConvertService.convert(gen.yamlString),
      ]);
      results.push({
        id: String((s as unknown as { _id: unknown })._id),
        name: s.name || '(unnamed)',
        valid: clashRes.valid && sbRes.success,
        clashValid: clashRes.valid,
        singboxValid: sbRes.success,
        errors: [
          ...clashRes.errors,
          ...(sbRes.success ? [] : [`sing-box: ${sbRes.error || 'failed'}`]),
        ],
      });
    }
    const passed = results.filter((r) => r.valid).length;
    return {
      status: 'success',
      data: {
        total: results.length,
        passed,
        failed: results.length - passed,
        results,
      },
    };
  }

  @UseGuards(AuthGuard)
  @Post('validate/:path')
  async validateSub(@Param('path') path: string) {
    const result = await this.subGenerationService.generateSubscription({
      path,
      skipQuotaCheck: true,
    });
    if (!result.success || !result.yamlString) {
      return {
        status: 'fail',
        data: { valid: false, errors: [result.error || 'generation failed'] },
      };
    }
    const [clashResult, singboxResult] = await Promise.all([
      this.validateService.validate(result.yamlString),
      this.singboxConvertService.convert(result.yamlString),
    ]);
    return {
      status: 'success',
      data: {
        valid: clashResult.valid && singboxResult.success,
        errors: [
          ...clashResult.errors,
          ...(singboxResult.success
            ? []
            : [`sing-box: ${singboxResult.error || 'convert failed'}`]),
        ],
        clash: clashResult,
        singbox: { valid: singboxResult.success, error: singboxResult.error },
      },
    };
  }

  // ── Public subscription delivery (100% backward compatible!) ──

  @Get(':path')
  async getClashRule(
    @Req() req: Request,
    @Res() res: Response,
    @Param('path') path: string,
    @Query('upload') upload?: string,
    @Query('download') download?: string,
    @Query('delay') delay?: string,
    @Query('format') format?: string,
    @Query('mode') mode?: string,
    @Query('fakeip') fakeip?: string,
    @Query('strict') strict?: string,
  ) {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '';
    const userAgent = String(req.headers['user-agent'] || '');
    const fmt = format === 'singbox' ? 'singbox' : 'clash';

    const result = await this.subGenerationService.generateSubscription({
      path,
      upload,
      download,
      delay,
    });

    if (result.userInfoHeader) {
      res.setHeader('Subscription-Userinfo', result.userInfoHeader);
    }
    if (result.subName) {
      res.setHeader(
        'profile-title',
        `base64:${Buffer.from(result.subName, 'utf-8').toString('base64')}`,
      );
    }
    res.setHeader('profile-update-interval', '12');

    if (!result.success) {
      if (result.subId) {
        void this.telemetryService.recordSubAccess({
          subId: result.subId,
          subName: result.subName || '',
          format: fmt,
          clientIp,
          userAgent,
          statusCode: result.httpStatus || 400,
          blockedReason: result.blockedReason || result.error,
        });
      }
      if (result.httpStatus === 403) {
        res.status(403).json({ data: result.error, status: 'fail' });
        return;
      }
      res.json({ data: result.error, status: 'fail' });
      return;
    }

    if (fmt === 'singbox') {
      const normalizedMode =
        mode === 'tun' || mode === 'mixed' || mode === 'both'
          ? mode
          : /\b(SFI|SFA|SFM)\b/i.test(userAgent)
            ? 'tun'
            : 'both';
      const enableFakeIp = fakeip !== '0' && fakeip !== 'false';
      const enableStrict = strict === '1' || strict === 'true';
      const convertResult = await this.singboxConvertService.convert(result.yamlString!, {
        mode: normalizedMode,
        fakeip: enableFakeIp,
        strictRoute: enableStrict,
      });
      if (!convertResult.success) {
        res.json({ data: convertResult.error, status: 'fail' });
        return;
      }
      if (result.subId) {
        void this.telemetryService.recordSubAccess({
          subId: result.subId,
          subName: result.subName || '',
          format: 'singbox',
          clientIp,
          userAgent,
          statusCode: 200,
        });
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename=singbox.json');
      res.send(convertResult.json);
      return;
    }

    if (result.subId) {
      void this.telemetryService.recordSubAccess({
        subId: result.subId,
        subName: result.subName || '',
        format: 'clash',
        clientIp,
        userAgent,
        statusCode: 200,
      });
    }

    res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=clash.yaml');
    res.send(result.yamlString);
  }
}
