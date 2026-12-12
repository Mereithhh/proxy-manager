import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Request } from 'express';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { Roles } from 'src/modules/auth/roles.decorator';
import { AuthenticatedPrincipal, AuthService } from 'src/modules/auth/auth.service';
import { Announcement, AnnouncementDocument } from './announcement.schema';
import { Line, LineDocument } from './line.schema';
import { AutoOpsService } from './auto-ops.service';
import { CommerceService } from 'src/modules/commerce/commerce.service';

type AuthedRequest = Request & { user: AuthenticatedPrincipal };

@Controller('/api')
export class AirportController {
  constructor(
    @InjectModel(Announcement.name) private readonly announcementModel: Model<AnnouncementDocument>,
    @InjectModel(Line.name) private readonly lineModel: Model<LineDocument>,
    private readonly autoOps: AutoOpsService,
    private readonly authService: AuthService,
    private readonly commerce: CommerceService,
  ) {}

  // ── Announcements ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user', 'readonly')
  @Get('/announcements')
  async listAnnouncements(@Req() req: AuthedRequest) {
    const filter = req.user.role === 'user' ? { published: true } : {};
    const list = await this.announcementModel
      .find(filter)
      .sort({ pinned: -1, createdAt: -1 })
      .limit(50)
      .lean()
      .exec();
    return { status: 'success', data: list };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/announcements')
  async createAnnouncement(@Req() req: AuthedRequest, @Body() body: Partial<Announcement>) {
    if (!body?.title?.trim()) throw new BadRequestException('Announcement title is required');
    const created = await this.announcementModel.create({
      title: body.title.trim(),
      content: body.content || '',
      level: body.level || 'info',
      pinned: Boolean(body.pinned),
      published: body.published !== false,
      author: req.user.username,
    });
    return { status: 'success', data: created };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Put('/announcements/:id')
  async updateAnnouncement(@Param('id') id: string, @Body() body: Partial<Announcement>) {
    const updated = await this.announcementModel
      .findByIdAndUpdate(id, { $set: body }, { new: true })
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Announcement not found');
    return { status: 'success', data: updated };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Delete('/announcements/:id')
  async deleteAnnouncement(@Param('id') id: string) {
    const res = await this.announcementModel.findByIdAndDelete(id).exec();
    if (!res) throw new NotFoundException('Announcement not found');
    return { status: 'success', data: { deleted: true, id } };
  }

  // ── Lines & Uptime Catalog ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user', 'readonly')
  @Get('/lines')
  async listLines(@Req() req: AuthedRequest) {
    const filter = req.user.role === 'user' ? { enabled: true, visibleToUsers: true } : {};
    const list = await this.lineModel.find(filter).sort({ sortOrder: 1, name: 1 }).lean().exec();
    return { status: 'success', data: list };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/lines')
  async createLine(@Body() body: Partial<Line>) {
    if (!body?.name?.trim()) throw new BadRequestException('Line name is required');
    const created = await this.lineModel.create({
      ...body,
      name: body.name.trim(),
    });
    return { status: 'success', data: created };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Put('/lines/:id')
  async updateLine(@Param('id') id: string, @Body() body: Partial<Line>) {
    const updated = await this.lineModel
      .findByIdAndUpdate(id, { $set: body }, { new: true })
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Line not found');
    return { status: 'success', data: updated };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Delete('/lines/:id')
  async deleteLine(@Param('id') id: string) {
    const res = await this.lineModel.findByIdAndDelete(id).exec();
    if (!res) throw new NotFoundException('Line not found');
    return { status: 'success', data: { deleted: true, id } };
  }

  // ── Auto-Ops & Interactive Topology ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'readonly')
  @Get('/topology')
  async getTopology() {
    return { status: 'success', data: await this.autoOps.getTopology() };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/topology/sync')
  async triggerAutoOps(@Body() body?: { autoDiscover?: boolean }) {
    return {
      status: 'success',
      data: await this.autoOps.runAutoOpsCycle({ autoDiscover: body?.autoDiscover ?? true }),
    };
  }

  // ── Unified User Portal Summary (Subs + Announcements + Lines Uptime + Plans) ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user')
  @Get('/portal/summary')
  async portalSummary(@Req() req: AuthedRequest) {
    const [subs, announcements, lines, plans] = await Promise.all([
      this.authService.getMySubscriptions(req.user),
      this.announcementModel
        .find({ published: true })
        .sort({ pinned: -1, createdAt: -1 })
        .limit(10)
        .lean()
        .exec(),
      this.lineModel
        .find({ enabled: true, visibleToUsers: true })
        .sort({ sortOrder: 1, name: 1 })
        .lean()
        .exec(),
      this.commerce.listPlans(true),
    ]);

    const avgUptime24h =
      lines.length > 0
        ? Math.round((lines.reduce((a, l) => a + (l.uptime24h ?? 100), 0) / lines.length) * 100) /
          100
        : 100;

    return {
      status: 'success',
      data: {
        subs,
        announcements,
        lines,
        plans,
        overallUptime24h: avgUptime24h,
      },
    };
  }
}
