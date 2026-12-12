import {
  Body,
  Controller,
  Get,
  Headers,
  type MessageEvent,
  Post,
  Query,
  Sse,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { HostReportPayload, TelemetryService } from './telemetry.service';

@Controller('/api/telemetry')
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  @UseGuards(AuthGuard)
  @Get('overview')
  async getOverview() {
    return {
      status: 'success',
      data: await this.telemetryService.getOverview(),
    };
  }

  @UseGuards(AuthGuard)
  @Get('analytics')
  async getAnalytics(@Query('hours') hours?: string) {
    return {
      status: 'success',
      data: await this.telemetryService.getAnalytics(Number(hours) || 24),
    };
  }

  @UseGuards(AuthGuard)
  @Get('traffic')
  async getTraffic(
    @Query('scope') scope: 'fleet' | 'host' | 'sub' = 'fleet',
    @Query('hours') hours?: string,
  ) {
    return {
      status: 'success',
      data: await this.telemetryService.getTrafficSeries(scope, Number(hours) || 24),
    };
  }

  @UseGuards(AuthGuard)
  @Get('access-logs')
  async getAccessLogs(@Query('subId') subId?: string, @Query('limit') limit?: string) {
    return {
      status: 'success',
      data: await this.telemetryService.getAccessLogs(subId, Number(limit) || 100),
    };
  }

  @UseGuards(AuthGuard)
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return this.telemetryService.getStream();
  }

  /** Host heartbeat & per-user traffic report endpoint (Bearer host agentToken) */
  @Post('report')
  async report(@Headers('authorization') auth: string, @Body() body: HostReportPayload) {
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const res = await this.telemetryService.ingestHostReport(token, body || {});
    if (!res) {
      throw new UnauthorizedException('Invalid host agent token');
    }
    return { status: 'success', data: res };
  }
}
