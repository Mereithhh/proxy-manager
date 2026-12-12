import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { Roles } from 'src/modules/auth/roles.decorator';
import { Host, type HostDocument } from './host.schema';
import { ControllerApiService } from './controller-api.service';
import { HostSetupService } from './host-setup.service';
import { getAppConfig } from 'src/common/config.util';
import { encryptSecret, sha256Hex } from 'src/common/crypto.util';

function sanitizeHost(h: HostDocument | Host) {
  const plain =
    typeof (h as HostDocument).toObject === 'function' ? (h as HostDocument).toObject() : { ...h };
  return {
    ...plain,
    hasControllerSecret: Boolean(plain.controllerSecretEnc),
    controllerSecretEnc: undefined,
    agentTokenHash: undefined,
  };
}

@Controller('/api/hosts')
export class HostsController {
  constructor(
    @InjectModel(Host.name) private readonly hostModel: Model<HostDocument>,
    private readonly controllerApi: ControllerApiService,
    private readonly hostSetup: HostSetupService,
  ) {}

  // ── Public token-gated setup script, callback & agent user-sync endpoints ──

  /** Agent-authenticated active UUID list for VPS-side quota & revocation enforcement */
  @Get('agent/users')
  async agentUsers(@Headers('authorization') auth: string) {
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) throw new UnauthorizedException('Missing host agent token');
    const host = await this.hostModel.findOne({ agentTokenHash: sha256Hex(token) }).exec();
    if (!host) throw new UnauthorizedException('Invalid host agent token');
    const users = await this.hostSetup.collectActiveUsers();
    const list = users.map((u) => ({
      name: u.name,
      uuid: u.uuid,
      flow: 'xtls-rprx-vision',
    }));
    const hash = sha256Hex(JSON.stringify(list));
    return { status: 'success', data: { host: host.name, hash, users: list } };
  }

  @Get('setup-script/:token')
  @Header('Content-Type', 'text/x-shellscript; charset=utf-8')
  async downloadSetupScript(@Param('token') token: string) {
    const script = await this.hostSetup.getScriptByToken(token);
    if (!script) {
      throw new NotFoundException('Invalid or expired setup token');
    }
    return script;
  }

  @Post('setup-callback/:token')
  async setupCallback(
    @Param('token') token: string,
    @Body()
    body: {
      publicKey?: string;
      shortId?: string;
      uuid?: string;
      controllerSecret?: string;
      controllerUrl?: string;
    },
  ) {
    return {
      status: 'success',
      data: await this.hostSetup.handleSetupCallback(token, body),
    };
  }

  // ── Admin-authenticated Host Fleet & Direct Controller API ──

  @UseGuards(AuthGuard)
  @Get()
  async list() {
    const hosts = await this.hostModel.find().sort({ name: 1 }).exec();
    return { status: 'success', data: hosts.map(sanitizeHost) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post()
  async create(
    @Body()
    body: Partial<Host> & { controllerSecret?: string },
  ) {
    const { controllerSecret, ...rest } = body;
    const payload: Record<string, unknown> = { ...rest };
    if (controllerSecret) {
      payload.controllerSecretEnc = encryptSecret(controllerSecret, getAppConfig().encryptionKey);
    }
    const created = await this.hostModel.create(payload);
    return { status: 'success', data: sanitizeHost(created) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Partial<Host> & { controllerSecret?: string },
  ) {
    const { controllerSecret, ...rest } = body;
    const update: Record<string, unknown> = { ...rest };
    if (controllerSecret !== undefined && controllerSecret !== '') {
      update.controllerSecretEnc = encryptSecret(controllerSecret, getAppConfig().encryptionKey);
    }
    const updated = await this.hostModel
      .findByIdAndUpdate(id, { $set: update }, { new: true })
      .exec();
    if (!updated) throw new NotFoundException('Host not found');
    return { status: 'success', data: sanitizeHost(updated) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return {
      status: 'success',
      data: await this.hostModel.deleteOne({ _id: id }).exec(),
    };
  }

  @UseGuards(AuthGuard)
  @Post('probe-all')
  async probeAll() {
    const hosts = await this.hostModel.find({ enabled: { $ne: false } }).exec();
    const results = await Promise.all(
      hosts.map(async (host) => {
        const status = await this.controllerApi.probeHost(host);
        await this.hostModel.updateOne({ _id: host._id }, { $set: { lastStatus: status } }).exec();
        return { id: String(host._id), name: host.name, status };
      }),
    );
    return { status: 'success', data: results };
  }

  @UseGuards(AuthGuard)
  @Post(':id/probe')
  async probeOne(@Param('id') id: string) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    const status = await this.controllerApi.probeHost(host);
    await this.hostModel.updateOne({ _id: host._id }, { $set: { lastStatus: status } }).exec();
    return { status: 'success', data: status };
  }

  @UseGuards(AuthGuard)
  @Get(':id/proxies')
  async getProxies(@Param('id') id: string) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.getProxies(host),
    };
  }

  @UseGuards(AuthGuard)
  @Get(':id/proxies/:proxyName/delay')
  async testDelay(
    @Param('id') id: string,
    @Param('proxyName') proxyName: string,
    @Query('url') url?: string,
    @Query('timeout') timeout?: string,
  ) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.testProxyDelay(
        host,
        proxyName,
        url || 'http://www.gstatic.com/generate_204',
        Number(timeout) || 5000,
      ),
    };
  }

  @UseGuards(AuthGuard)
  @Put(':id/proxies/:groupName')
  async selectProxy(
    @Param('id') id: string,
    @Param('groupName') groupName: string,
    @Body() body: { name: string },
  ) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.selectProxy(host, groupName, body.name),
    };
  }

  @UseGuards(AuthGuard)
  @Get(':id/connections')
  async getConnections(@Param('id') id: string) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.getConnections(host),
    };
  }

  @UseGuards(AuthGuard)
  @Delete(':id/connections/:connId')
  async closeConnection(@Param('id') id: string, @Param('connId') connId: string) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.closeConnection(host, connId),
    };
  }

  @UseGuards(AuthGuard)
  @Post(':id/reload')
  async reloadConfig(@Param('id') id: string, @Body() body?: { path?: string }) {
    const host = await this.hostModel.findById(id).exec();
    if (!host) throw new NotFoundException('Host not found');
    return {
      status: 'success',
      data: await this.controllerApi.reloadConfig(host, body?.path || ''),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post(':id/setup-package')
  async generateSetupPackage(
    @Param('id') id: string,
    @Body() body: { panelBaseUrl?: string; mode?: 'full' | 'agent-only' },
    @Req() req: { protocol?: string; headers?: Record<string, string> },
  ) {
    const inferred =
      body?.panelBaseUrl ||
      getAppConfig().publicUrl ||
      `${req.headers?.['x-forwarded-proto'] || req.protocol || 'http'}://${req.headers?.host || '127.0.0.1:3020'}`;
    return {
      status: 'success',
      data: await this.hostSetup.generateSetupPackage(id, inferred, body?.mode),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post(':id/ssh-setup')
  async runSshSetup(
    @Param('id') id: string,
    @Body() body: { panelBaseUrl?: string; mode?: 'full' | 'agent-only' },
    @Req() req: { protocol?: string; headers?: Record<string, string> },
  ) {
    const inferred =
      body?.panelBaseUrl ||
      getAppConfig().publicUrl ||
      `${req.headers?.['x-forwarded-proto'] || req.protocol || 'http'}://${req.headers?.host || '127.0.0.1:3020'}`;
    return {
      status: 'success',
      data: await this.hostSetup.runSshSetup(id, inferred, body?.mode),
    };
  }
}
