import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { Roles } from 'src/modules/auth/roles.decorator';
import { Host, HostDocument } from 'src/modules/hosts/host.schema';
import { HostSetupService } from 'src/modules/hosts/host-setup.service';
import { sha256Hex } from 'src/common/crypto.util';
import { AutomationService } from './automation.service';
import { PortForward } from './port-forward.schema';

@Controller('/api')
export class AutomationController {
  constructor(
    private readonly automation: AutomationService,
    private readonly hostSetup: HostSetupService,
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
  ) {}

  // ── Agent-Authenticated Pull for Managed Realm Port Forwards ──

  @Get('/hosts/agent/forwards')
  async agentForwards(@Headers('authorization') auth: string) {
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) throw new UnauthorizedException('Missing host agent token');
    const host = await this.hostModel.findOne({ agentTokenHash: sha256Hex(token) }).exec();
    if (!host) throw new UnauthorizedException('Invalid host agent token');
    return {
      status: 'success',
      data: await this.automation.renderHostForwardsPackage(String(host._id)),
    };
  }

  // ── Automation & Alerting Settings ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'readonly')
  @Get('/automation/config')
  async getConfig() {
    return { status: 'success', data: await this.automation.getSanitizedConfig() };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Put('/automation/config')
  async updateConfig(@Body() body: Record<string, unknown>) {
    return { status: 'success', data: await this.automation.updateConfig(body as any) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/automation/test-alert')
  async testAlert() {
    return {
      status: 'success',
      data: await this.automation.sendAlert(
        'test',
        'Proxy Manager Test Alert',
        'Automation alerting channel is connected and working properly.',
        'default',
        true,
      ),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'readonly')
  @Get('/automation/releases')
  async checkReleases(@Query('force') force?: string) {
    return {
      status: 'success',
      data: await this.automation.checkLatestReleases(force === 'true'),
    };
  }

  // ── Host Safe Atomic Upgrade & SSH Auto-Heal ──

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/hosts/:id/upgrade')
  async upgradeHost(@Param('id') id: string, @Body() body?: { targetVersion?: string }) {
    return {
      status: 'success',
      data: await this.hostSetup.runSshUpgrade(id, body?.targetVersion),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/hosts/:id/heal')
  async healHost(@Param('id') id: string) {
    return {
      status: 'success',
      data: await this.automation.healHost(id, 'manual'),
    };
  }

  // ── Port Forwarding / Relay Rules ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'readonly')
  @Get('/forwards')
  async listForwards(@Query('hostId') hostId?: string) {
    return { status: 'success', data: await this.automation.listForwards(hostId) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/forwards')
  async createForward(@Body() body: Partial<PortForward>) {
    return { status: 'success', data: await this.automation.createForward(body) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Put('/forwards/:id')
  async updateForward(@Param('id') id: string, @Body() body: Partial<PortForward>) {
    return { status: 'success', data: await this.automation.updateForward(id, body) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Delete('/forwards/:id')
  async deleteForward(@Param('id') id: string) {
    return { status: 'success', data: await this.automation.deleteForward(id) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'readonly')
  @Get('/forwards/host/:hostId/toml')
  async previewHostToml(@Param('hostId') hostId: string) {
    return {
      status: 'success',
      data: await this.automation.renderHostForwardsPackage(hostId),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/forwards/host/:hostId/sync-ssh')
  async syncHostForwardsSsh(@Param('hostId') hostId: string) {
    return {
      status: 'success',
      data: await this.automation.syncForwardsViaSsh(hostId),
    };
  }

  // ── Upstream Plane Subscription Sync ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/automation/planes/:id/sync')
  async syncPlane(@Param('id') id: string) {
    return {
      status: 'success',
      data: await this.automation.syncPlaneNow(id),
    };
  }
}
