import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service';
import { type EffectiveRole, ROLES_KEY } from './roles.decorator';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.authService.extractTokenFromRequest(request);
    const principal = await this.authService.verifyRequestToken(token);
    if (!principal) {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const requiredRoles = this.reflector.getAllAndOverride<EffectiveRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Fail-closed default: endpoints without @Roles() require admin or operator
    // (or readonly API token strictly on GET requests).
    const allowed: EffectiveRole[] =
      requiredRoles && requiredRoles.length > 0 ? requiredRoles : ['admin', 'operator'];

    const method = String(request.method || 'GET').toUpperCase();
    if (principal.role === 'readonly') {
      const canRead =
        method === 'GET' &&
        (allowed.includes('readonly') || allowed.includes('operator') || allowed.includes('user'));
      if (!canRead) {
        throw new ForbiddenException('readonly API token is restricted to GET endpoints');
      }
    } else if (!allowed.includes(principal.role)) {
      throw new ForbiddenException(`role "${principal.role}" is not permitted for this operation`);
    }

    request.user = principal;
    return true;
  }
}
