import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthenticatedPrincipal, AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { Roles } from './roles.decorator';
import { UserRole } from './user.schema';
import { ApiTokenRole } from './api-token.schema';

type AuthedRequest = Request & { user: AuthenticatedPrincipal };

@Controller('/api')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('/login')
  async login(@Req() req: Request, @Body() body: { username?: string; password?: string }) {
    const clientIp =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '';
    const result = await this.authService.login(
      body?.username || '',
      body?.password || '',
      clientIp,
    );
    if (result.ok) {
      return {
        data: result.token,
        user: result.user,
        status: 'success',
      };
    }
    return {
      data: result.reason || 'wrong username or password',
      status: 'fail',
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user', 'readonly')
  @Get('/auth/me')
  async me(@Req() req: AuthedRequest) {
    return {
      data: req.user,
      status: 'success',
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user')
  @Post('/auth/change-password')
  async changePassword(
    @Req() req: AuthedRequest,
    @Body() body: { currentPassword: string; newPassword: string },
  ) {
    return {
      status: 'success',
      data: await this.authService.changeOwnPassword(
        req.user.userId,
        body.currentPassword,
        body.newPassword,
      ),
    };
  }

  // ── Self-Service User Portal ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator', 'user')
  @Get('/portal/my-subs')
  async mySubs(@Req() req: AuthedRequest) {
    return {
      status: 'success',
      data: await this.authService.getMySubscriptions(req.user),
    };
  }

  // ── User Management (Admin Only) ──

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Get('/users')
  async listUsers() {
    return {
      status: 'success',
      data: await this.authService.listUsers(),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/users')
  async createUser(
    @Body()
    body: {
      username: string;
      password: string;
      displayName?: string;
      role?: UserRole;
      boundSubIds?: string[];
      note?: string;
    },
  ) {
    return {
      status: 'success',
      data: await this.authService.createUser(body),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Put('/users/:id')
  async updateUser(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body()
    body: {
      displayName?: string;
      role?: UserRole;
      enabled?: boolean;
      boundSubIds?: string[];
      note?: string;
    },
  ) {
    return {
      status: 'success',
      data: await this.authService.updateUser(id, req.user.userId, body),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/users/:id/reset-password')
  async resetPassword(@Param('id') id: string, @Body() body: { newPassword: string }) {
    return {
      status: 'success',
      data: await this.authService.resetUserPassword(id, body.newPassword),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Post('/users/:id/revoke-sessions')
  async revokeSessions(@Param('id') id: string) {
    return {
      status: 'success',
      data: await this.authService.revokeUserSessions(id),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin')
  @Delete('/users/:id')
  async deleteUser(@Req() req: AuthedRequest, @Param('id') id: string) {
    return {
      status: 'success',
      data: await this.authService.deleteUser(id, req.user.userId),
    };
  }

  // ── Scoped API Tokens (Admin & Operator) ──

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Get('/api-tokens')
  async listApiTokens(@Req() req: AuthedRequest) {
    return {
      status: 'success',
      data: await this.authService.listApiTokens(req.user),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Post('/api-tokens')
  async createApiToken(
    @Req() req: AuthedRequest,
    @Body() body: { name: string; role?: ApiTokenRole; expireDays?: number },
  ) {
    return {
      status: 'success',
      data: await this.authService.createApiToken(req.user, body),
    };
  }

  @UseGuards(AuthGuard)
  @Roles('admin', 'operator')
  @Delete('/api-tokens/:id')
  async revokeApiToken(@Req() req: AuthedRequest, @Param('id') id: string) {
    return {
      status: 'success',
      data: await this.authService.revokeApiToken(req.user, id),
    };
  }
}
