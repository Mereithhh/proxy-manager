import { SetMetadata } from '@nestjs/common';

export type EffectiveRole = 'admin' | 'operator' | 'user' | 'readonly';
export const ROLES_KEY = 'pm_roles';

/**
 * Declares which roles may access an endpoint.
 * Note: `readonly` API tokens are only allowed on GET endpoints when `readonly`
 * is explicitly included or when the endpoint allows `operator`/`admin` on GET.
 */
export const Roles = (...roles: EffectiveRole[]) => SetMetadata(ROLES_KEY, roles);
