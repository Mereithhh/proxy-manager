import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { getAppConfig } from 'src/common/config.util';
import {
  hashPassword,
  makeRandomString,
  sha256Hex,
  signToken,
  verifyPassword,
  verifyToken,
} from 'src/common/crypto.util';
import { User, type UserDocument, type UserRole } from './user.schema';
import { ApiToken, type ApiTokenDocument, type ApiTokenRole } from './api-token.schema';
import { Sub, type SubDocument } from 'src/schema/sub.schema';

const AUTH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 min
const RATE_MAX_FAILS = 10;

export interface AuthenticatedPrincipal {
  userId: string;
  username: string;
  displayName: string;
  role: 'admin' | 'operator' | 'user' | 'readonly';
  boundSubIds: string[];
  isApiToken: boolean;
  apiTokenId?: string;
}

function sanitizeUser(u: UserDocument | User) {
  const plain =
    typeof (u as UserDocument).toObject === 'function' ? (u as UserDocument).toObject() : { ...u };
  return {
    id: String((plain as { _id?: unknown })._id || ''),
    _id: (plain as { _id?: unknown })._id,
    username: plain.username,
    displayName: plain.displayName || plain.username,
    role: plain.role,
    enabled: plain.enabled !== false,
    boundSubIds: plain.boundSubIds || [],
    tokenVersion: plain.tokenVersion || 1,
    lastLoginAt: plain.lastLoginAt || null,
    lastLoginIp: plain.lastLoginIp || '',
    note: plain.note || '',
    createdAt: (plain as { createdAt?: Date }).createdAt,
  };
}

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly failBuckets = new Map<string, number[]>();

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(ApiToken.name)
    private readonly apiTokenModel: Model<ApiTokenDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
  ) {}

  async onModuleInit() {
    await this.seedBootstrapAdmins();
  }

  /**
   * Ensures every env-configured ADMIN_USERNAME exists as an admin account in MongoDB.
   * Never overwrites an existing user's password so panel password changes persist.
   */
  async seedBootstrapAdmins() {
    const cfg = getAppConfig();
    for (const rawName of cfg.adminUsernames) {
      const username = rawName.trim().toLowerCase();
      if (!username) continue;
      const existing = await this.userModel.findOne({ username }).exec();
      if (!existing) {
        await this.userModel.create({
          username,
          displayName: username,
          passwordHash: hashPassword(cfg.adminPassword),
          role: 'admin',
          enabled: true,
          boundSubIds: [],
          tokenVersion: 1,
          note: 'Bootstrap administrator',
        });
        this.logger.log(`Seeded bootstrap admin user: ${username}`);
      }
    }
  }

  private checkRateLimit(key: string) {
    const now = Date.now();
    const list = (this.failBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (list.length >= RATE_MAX_FAILS) {
      const retryAfterSec = Math.ceil((RATE_WINDOW_MS - (now - list[0])) / 1000);
      throw new HttpException(
        {
          status: 'fail',
          data: `too many failed login attempts, retry in ${retryAfterSec}s`,
          retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.failBuckets.set(key, list);
  }

  private recordFail(key: string) {
    const now = Date.now();
    const list = (this.failBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
    list.push(now);
    this.failBuckets.set(key, list);
  }

  private issueSessionToken(user: UserDocument): string {
    const cfg = getAppConfig();
    return signToken(
      {
        sub: user.username,
        uid: String(user._id),
        role: user.role,
        tv: user.tokenVersion || 1,
        purpose: 'auth',
        exp: Date.now() + AUTH_TTL_MS,
      },
      cfg.jwtSecret,
    );
  }

  async login(
    usernameRaw: string,
    password: string,
    clientIp = '',
  ): Promise<{
    ok: boolean;
    token?: string;
    user?: ReturnType<typeof sanitizeUser>;
    reason?: string;
  }> {
    const username = String(usernameRaw || '')
      .trim()
      .toLowerCase();
    const rateKey = `${clientIp}|${username}`;
    this.checkRateLimit(rateKey);

    if (!username || !password) {
      this.recordFail(rateKey);
      return { ok: false, reason: 'wrong username or password' };
    }

    const user = await this.userModel.findOne({ username }).exec();
    if (!user || !verifyPassword(password, user.passwordHash)) {
      this.recordFail(rateKey);
      return { ok: false, reason: 'wrong username or password' };
    }

    if (user.enabled === false) {
      return { ok: false, reason: 'account disabled' };
    }

    this.failBuckets.delete(rateKey);
    user.lastLoginAt = new Date();
    user.lastLoginIp = clientIp.slice(0, 64);
    await user.save();

    return {
      ok: true,
      token: this.issueSessionToken(user),
      user: sanitizeUser(user),
    };
  }

  async verifyRequestToken(rawToken: string | undefined): Promise<AuthenticatedPrincipal | null> {
    if (!rawToken) return null;

    // 1. Scoped API Token (pm_...)
    if (rawToken.startsWith('pm_')) {
      const hash = sha256Hex(rawToken);
      const record = await this.apiTokenModel
        .findOne({ tokenHash: hash, revoked: { $ne: true } })
        .exec();
      if (!record) return null;
      if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
        return null;
      }
      const owner = await this.userModel.findById(record.userId).exec();
      if (!owner || owner.enabled === false) return null;

      void this.apiTokenModel
        .updateOne({ _id: record._id }, { $set: { lastUsedAt: new Date() } })
        .exec();

      // Cap token role at owner's current role
      let effectiveRole: 'admin' | 'operator' | 'readonly' = record.role;
      if (owner.role === 'operator' && effectiveRole === 'admin') {
        effectiveRole = 'operator';
      } else if (owner.role === 'user') {
        effectiveRole = 'readonly';
      }

      return {
        userId: String(owner._id),
        username: owner.username,
        displayName: owner.displayName || owner.username,
        role: effectiveRole,
        boundSubIds: owner.boundSubIds || [],
        isApiToken: true,
        apiTokenId: String(record._id),
      };
    }

    // 2. Session HMAC token
    const cfg = getAppConfig();
    const payload = verifyToken(rawToken, cfg.jwtSecret, 'auth');
    if (!payload) return null;

    const user = payload.uid
      ? await this.userModel.findById(payload.uid).exec()
      : await this.userModel.findOne({ username: payload.sub.toLowerCase() }).exec();
    if (!user || user.enabled === false) return null;

    // Enforce instant session revocation via tokenVersion
    if (payload.tv !== undefined && (user.tokenVersion || 1) !== payload.tv) {
      return null;
    }

    return {
      userId: String(user._id),
      username: user.username,
      displayName: user.displayName || user.username,
      role: user.role,
      boundSubIds: user.boundSubIds || [],
      isApiToken: false,
    };
  }

  extractTokenFromRequest(req: {
    headers?: Record<string, string | string[] | undefined>;
    query?: Record<string, string | undefined>;
  }): string | undefined {
    const rawHeader = req.headers?.token;
    if (typeof rawHeader === 'string' && rawHeader.trim()) {
      return rawHeader.trim();
    }
    const authHeader = req.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    if (typeof req.query?.token === 'string' && req.query.token.trim()) {
      return req.query.token.trim();
    }
    return undefined;
  }

  // ── User Management (Admin) ──

  async listUsers() {
    const users = await this.userModel.find().sort({ role: 1, username: 1 }).exec();
    return users.map(sanitizeUser);
  }

  async createUser(dto: {
    username: string;
    password: string;
    displayName?: string;
    role?: UserRole;
    boundSubIds?: string[];
    note?: string;
  }) {
    const username = String(dto.username || '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9._-]{2,32}$/.test(username)) {
      throw new BadRequestException('username must be 2-32 chars (a-z, 0-9, ., _, -)');
    }
    if (!dto.password || dto.password.length < 6) {
      throw new BadRequestException('password must be at least 6 characters');
    }
    const exists = await this.userModel.exists({ username });
    if (exists) {
      throw new BadRequestException(`username "${username}" already exists`);
    }
    const created = await this.userModel.create({
      username,
      displayName: dto.displayName?.trim() || username,
      passwordHash: hashPassword(dto.password),
      role: dto.role || 'user',
      enabled: true,
      boundSubIds: Array.isArray(dto.boundSubIds) ? dto.boundSubIds : [],
      tokenVersion: 1,
      note: dto.note || '',
    });
    return sanitizeUser(created);
  }

  async updateUser(
    id: string,
    actorId: string,
    dto: {
      displayName?: string;
      role?: UserRole;
      enabled?: boolean;
      boundSubIds?: string[];
      note?: string;
    },
  ) {
    const target = await this.userModel.findById(id).exec();
    if (!target) throw new BadRequestException('User not found');

    // Protect against locking out the last active admin
    if (target.role === 'admin' && ((dto.role && dto.role !== 'admin') || dto.enabled === false)) {
      const otherAdmins = await this.userModel.countDocuments({
        _id: { $ne: target._id },
        role: 'admin',
        enabled: { $ne: false },
      });
      if (otherAdmins === 0) {
        throw new ForbiddenException('cannot demote or disable the last active admin');
      }
      if (String(target._id) === actorId && dto.enabled === false) {
        throw new ForbiddenException('cannot disable your own account');
      }
    }

    if (dto.displayName !== undefined) target.displayName = dto.displayName.trim();
    if (dto.role !== undefined) target.role = dto.role;
    if (dto.enabled !== undefined) target.enabled = dto.enabled;
    if (dto.boundSubIds !== undefined) target.boundSubIds = dto.boundSubIds;
    if (dto.note !== undefined) target.note = dto.note;
    if (dto.enabled === false) {
      target.tokenVersion = (target.tokenVersion || 1) + 1;
    }
    await target.save();
    return sanitizeUser(target);
  }

  async resetUserPassword(id: string, newPassword: string) {
    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException('password must be at least 6 characters');
    }
    const target = await this.userModel.findById(id).exec();
    if (!target) throw new BadRequestException('User not found');
    target.passwordHash = hashPassword(newPassword);
    target.tokenVersion = (target.tokenVersion || 1) + 1;
    await target.save();
    return { ok: true, username: target.username };
  }

  async revokeUserSessions(id: string) {
    const target = await this.userModel.findById(id).exec();
    if (!target) throw new BadRequestException('User not found');
    target.tokenVersion = (target.tokenVersion || 1) + 1;
    await target.save();
    return { ok: true, tokenVersion: target.tokenVersion };
  }

  async deleteUser(id: string, actorId: string) {
    if (id === actorId) {
      throw new ForbiddenException('cannot delete your own account');
    }
    const target = await this.userModel.findById(id).exec();
    if (!target) throw new BadRequestException('User not found');
    if (target.role === 'admin') {
      const otherAdmins = await this.userModel.countDocuments({
        _id: { $ne: target._id },
        role: 'admin',
        enabled: { $ne: false },
      });
      if (otherAdmins === 0) {
        throw new ForbiddenException('cannot delete the last active admin');
      }
    }
    await this.apiTokenModel.deleteMany({ userId: String(target._id) }).exec();
    await this.userModel.deleteOne({ _id: target._id }).exec();
    return { deleted: true };
  }

  async changeOwnPassword(userId: string, currentPassword: string, newPassword: string) {
    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException('new password must be at least 6 characters');
    }
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new BadRequestException('User not found');
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      throw new ForbiddenException('current password is incorrect');
    }
    user.passwordHash = hashPassword(newPassword);
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    await user.save();
    return {
      ok: true,
      token: this.issueSessionToken(user),
    };
  }

  // ── Scoped API Tokens ──

  async listApiTokens(principal: AuthenticatedPrincipal) {
    const filter = principal.role === 'admin' ? {} : { userId: principal.userId };
    const list = await this.apiTokenModel.find(filter).sort({ createdAt: -1 }).exec();
    return list.map((t) => ({
      id: String(t._id),
      name: t.name,
      ownerUsername: t.ownerUsername,
      prefix: t.prefix,
      role: t.role,
      expiresAt: t.expiresAt || null,
      lastUsedAt: t.lastUsedAt || null,
      revoked: Boolean(t.revoked),
      createdAt: (t as unknown as { createdAt?: Date }).createdAt,
    }));
  }

  async createApiToken(
    principal: AuthenticatedPrincipal,
    dto: { name: string; role?: ApiTokenRole; expireDays?: number },
  ) {
    if (principal.role === 'user' || principal.role === 'readonly') {
      throw new ForbiddenException('insufficient role to issue API tokens');
    }
    const requestedRole: ApiTokenRole = dto.role || 'readonly';
    if (principal.role === 'operator' && requestedRole === 'admin') {
      throw new ForbiddenException('operators cannot mint admin API tokens');
    }
    const rawToken = `pm_${makeRandomString(40)}`;
    const prefix = rawToken.slice(0, 12);
    const expiresAt =
      dto.expireDays && Number(dto.expireDays) > 0
        ? new Date(Date.now() + Number(dto.expireDays) * 86400 * 1000)
        : null;

    const created = await this.apiTokenModel.create({
      name: String(dto.name || 'api-token').trim(),
      userId: principal.userId,
      ownerUsername: principal.username,
      prefix,
      tokenHash: sha256Hex(rawToken),
      role: requestedRole,
      expiresAt,
      revoked: false,
    });

    return {
      id: String(created._id),
      name: created.name,
      prefix,
      role: created.role,
      expiresAt,
      token: rawToken, // returned ONCE
    };
  }

  async revokeApiToken(principal: AuthenticatedPrincipal, tokenId: string) {
    const tok = await this.apiTokenModel.findById(tokenId).exec();
    if (!tok) throw new BadRequestException('Token not found');
    if (principal.role !== 'admin' && tok.userId !== principal.userId) {
      throw new ForbiddenException('cannot revoke another user token');
    }
    tok.revoked = true;
    await tok.save();
    return { revoked: true };
  }

  // ── Self-Service User Portal (role=user only sees own bound subscriptions) ──

  async getMySubscriptions(principal: AuthenticatedPrincipal) {
    const filter =
      principal.role === 'admin'
        ? { hide: { $ne: true } }
        : { _id: { $in: principal.boundSubIds || [] }, hide: { $ne: true } };
    const subs = await this.subModel.find(filter).sort({ _id: -1 }).exec();
    const now = Date.now();
    return subs.map((s) => {
      const upload = s.trafficUsedUpload || 0;
      const download = s.trafficUsedDownload || 0;
      const used = upload + download;
      const limit = s.trafficLimitBytes || 0;
      const percent = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 0;
      return {
        id: String(s._id),
        name: s.name || '(unnamed)',
        pathname: s.pathname,
        enabled: s.enabled !== false,
        upload,
        download,
        used,
        limit,
        percent,
        overQuota: limit > 0 && used >= limit,
        expired: Boolean(s.expireAt && new Date(s.expireAt).getTime() < now),
        expireAt: s.expireAt || null,
        trafficResetDay: s.trafficResetDay || 1,
        rateLimitMbps: s.rateLimitMbps || 0,
        lastAccessedAt: s.lastAccessedAt || null,
        accessCount: s.accessCount || 0,
      };
    });
  }
}
