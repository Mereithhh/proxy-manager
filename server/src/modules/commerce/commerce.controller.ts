import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { Roles } from 'src/modules/auth/roles.decorator';
import { AuthenticatedPrincipal } from 'src/modules/auth/auth.service';
import { CommerceService } from './commerce.service';
import { Plan } from './plan.schema';

type AuthedRequest = Request & { user: AuthenticatedPrincipal };

@Controller('/api')
export class CommerceController {
  constructor(private readonly commerce: CommerceService) {}

  // ── Plans ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user', 'readonly')
  @Get('/plans')
  async listPlans(@Req() req: AuthedRequest) {
    const onlyEnabled = req.user.role === 'user';
    return { status: 'success', data: await this.commerce.listPlans(onlyEnabled) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/plans')
  async createPlan(@Body() body: Partial<Plan>) {
    return { status: 'success', data: await this.commerce.createPlan(body) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Put('/plans/:id')
  async updatePlan(@Param('id') id: string, @Body() body: Partial<Plan>) {
    return { status: 'success', data: await this.commerce.updatePlan(id, body) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Delete('/plans/:id')
  async deletePlan(@Param('id') id: string) {
    return { status: 'success', data: await this.commerce.deletePlan(id) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/plans/:planId/apply/:subId')
  async applyPlanToSub(
    @Param('planId') planId: string,
    @Param('subId') subId: string,
    @Body() body: { mode?: 'replace' | 'extend' },
  ) {
    return {
      status: 'success',
      data: await this.commerce.applyPlanToSub(subId, planId, body?.mode || 'extend'),
    };
  }

  // ── Redeem Codes ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Get('/redeem-codes')
  async listCodes() {
    return { status: 'success', data: await this.commerce.listRedeemCodes() };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/redeem-codes')
  async generateCodes(
    @Body()
    body: {
      count?: number;
      prefix?: string;
      planId?: string;
      trafficBonusBytes?: number;
      extendDays?: number;
      maxUses?: number;
      expireAt?: string | null;
      note?: string;
    },
  ) {
    return { status: 'success', data: await this.commerce.createRedeemCodes(body || {}) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Delete('/redeem-codes/:id')
  async deleteCode(@Param('id') id: string) {
    return { status: 'success', data: await this.commerce.deleteRedeemCode(id) };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user')
  @Post('/portal/redeem')
  async redeem(@Req() req: AuthedRequest, @Body() body: { code: string; subId?: string }) {
    return {
      status: 'success',
      data: await this.commerce.redeemCode(req.user, body?.code, body?.subId),
    };
  }
}
