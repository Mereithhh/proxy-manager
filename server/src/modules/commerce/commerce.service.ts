import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes, randomUUID } from 'crypto';
import { Plan, PlanDocument } from './plan.schema';
import { RedeemCode, RedeemCodeDocument } from './redeem-code.schema';
import { Sub, SubDocument } from 'src/schema/sub.schema';
import { User, UserDocument } from 'src/modules/auth/user.schema';
import { Template, TemplateDocument } from 'src/schema/template.schema';
import { AuthenticatedPrincipal } from 'src/modules/auth/auth.service';
import { makeRandomString } from 'src/common/crypto.util';

function generateCodeString(prefix = 'PM'): string {
  const raw = randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

@Injectable()
export class CommerceService implements OnModuleInit {
  constructor(
    @InjectModel(Plan.name) private readonly planModel: Model<PlanDocument>,
    @InjectModel(RedeemCode.name) private readonly redeemModel: Model<RedeemCodeDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Template.name) private readonly templateModel: Model<TemplateDocument>,
  ) {}

  async onModuleInit() {
    const count = await this.planModel.countDocuments().exec();
    if (count === 0) {
      await this.planModel.insertMany([
        {
          name: 'Starter',
          slug: 'starter',
          badge: 'starter',
          description: 'Lightweight personal plan for daily browsing, messaging and docs.',
          priceCents: 1500,
          currency: 'CNY',
          durationDays: 30,
          trafficLimitBytes: 100 * 1024 ** 3,
          rateLimitMbps: 150,
          maxConnections: 120,
          allowedLineTags: ['standard'],
          featured: false,
          enabled: true,
          sortOrder: 10,
        },
        {
          name: 'Pro',
          slug: 'pro',
          badge: 'pro',
          description: 'Low-latency SG/JP/HK lines with dedicated AI routing and higher speed cap.',
          priceCents: 3500,
          currency: 'CNY',
          durationDays: 30,
          trafficLimitBytes: 300 * 1024 ** 3,
          rateLimitMbps: 500,
          maxConnections: 300,
          allowedLineTags: ['standard', 'pro', 'ai'],
          featured: true,
          enabled: true,
          sortOrder: 20,
        },
        {
          name: 'VIP Unlimited',
          slug: 'vip-unlimited',
          badge: 'vip',
          description:
            'Full IEPL + AI + streaming access with 1 TB monthly quota and priority support.',
          priceCents: 6800,
          currency: 'CNY',
          durationDays: 30,
          trafficLimitBytes: 1024 * 1024 ** 3,
          rateLimitMbps: 1000,
          maxConnections: 500,
          allowedLineTags: ['standard', 'pro', 'iepl', 'ai'],
          featured: false,
          enabled: true,
          sortOrder: 30,
        },
      ]);
    }
  }

  // ── Plans ──

  async listPlans(onlyEnabled = false) {
    const filter = onlyEnabled ? { enabled: true } : {};
    return this.planModel.find(filter).sort({ sortOrder: 1, createdAt: 1 }).lean().exec();
  }

  async createPlan(dto: Partial<Plan>) {
    if (!dto.name?.trim()) throw new BadRequestException('Plan name is required');
    const slug =
      dto.slug?.trim() ||
      dto.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `plan-${Date.now()}`;
    return this.planModel.create({
      ...dto,
      name: dto.name.trim(),
      slug,
    });
  }

  async updatePlan(id: string, dto: Partial<Plan>) {
    const updated = await this.planModel
      .findByIdAndUpdate(id, { $set: dto }, { new: true })
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Plan not found');
    return updated;
  }

  async deletePlan(id: string) {
    const res = await this.planModel.findByIdAndDelete(id).exec();
    if (!res) throw new NotFoundException('Plan not found');
    return { deleted: true, id };
  }

  // ── Redeem Codes ──

  async listRedeemCodes() {
    return this.redeemModel.find().sort({ createdAt: -1 }).limit(200).lean().exec();
  }

  async createRedeemCodes(dto: {
    count?: number;
    prefix?: string;
    planId?: string;
    trafficBonusBytes?: number;
    extendDays?: number;
    maxUses?: number;
    expireAt?: string | null;
    note?: string;
  }) {
    const count = Math.min(50, Math.max(1, Number(dto.count || 1)));
    let planName = '';
    if (dto.planId) {
      const plan = await this.planModel.findById(dto.planId).lean().exec();
      if (!plan) throw new NotFoundException('Selected plan not found');
      planName = plan.name;
    } else if (!dto.trafficBonusBytes && !dto.extendDays) {
      throw new BadRequestException('Provide either a planId or trafficBonusBytes / extendDays');
    }

    const prefix =
      (dto.prefix || 'PM')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 6) || 'PM';
    const docs = [];
    for (let i = 0; i < count; i++) {
      docs.push({
        code: generateCodeString(prefix),
        planId: dto.planId || '',
        planName,
        trafficBonusBytes: Math.max(0, Number(dto.trafficBonusBytes || 0)),
        extendDays: Math.max(0, Number(dto.extendDays || 0)),
        maxUses: Math.max(1, Number(dto.maxUses || 1)),
        usedCount: 0,
        usedBy: [],
        expireAt: dto.expireAt ? new Date(dto.expireAt) : null,
        note: dto.note || '',
        enabled: true,
      });
    }
    return this.redeemModel.insertMany(docs);
  }

  async deleteRedeemCode(id: string) {
    const res = await this.redeemModel.findByIdAndDelete(id).exec();
    if (!res) throw new NotFoundException('Redeem code not found');
    return { deleted: true, id };
  }

  /**
   * Assign a plan directly to a subscription (admin commercial quota allocation)
   */
  async applyPlanToSub(subId: string, planId: string, mode: 'replace' | 'extend' = 'extend') {
    const [sub, plan] = await Promise.all([
      this.subModel.findById(subId).exec(),
      this.planModel.findById(planId).lean().exec(),
    ]);
    if (!sub) throw new NotFoundException('Subscription not found');
    if (!plan) throw new NotFoundException('Plan not found');

    const now = Date.now();
    const baseExpire =
      mode === 'extend' && sub.expireAt && new Date(sub.expireAt).getTime() > now
        ? new Date(sub.expireAt).getTime()
        : now;
    const nextExpire =
      plan.durationDays > 0 ? new Date(baseExpire + plan.durationDays * 86400 * 1000) : null;

    const nextLimit =
      mode === 'extend' && sub.trafficLimitBytes > 0 && plan.trafficLimitBytes > 0
        ? sub.trafficLimitBytes + plan.trafficLimitBytes
        : plan.trafficLimitBytes;

    const update: Record<string, unknown> = {
      enabled: true,
      trafficLimitBytes: nextLimit,
      expireAt: nextExpire,
      rateLimitMbps: plan.rateLimitMbps || sub.rateLimitMbps || 0,
      maxConnections: plan.maxConnections || sub.maxConnections || 0,
    };
    if (plan.templateId) {
      update.templateId = plan.templateId;
    }
    if (!sub.userUuid) {
      update.userUuid = randomUUID();
    }

    const updated = await this.subModel
      .findByIdAndUpdate(sub._id, { $set: update }, { new: true })
      .lean()
      .exec();
    return { sub: updated, plan };
  }

  /**
   * User self-service redeem code activation (atomically claims code & upgrades/creates bound subscription)
   */
  async redeemCode(principal: AuthenticatedPrincipal, rawCode: string, targetSubId?: string) {
    const normalized = String(rawCode || '')
      .trim()
      .toUpperCase();
    if (!normalized) throw new BadRequestException('Please enter a redeem code');

    // Peek first to validate expiration & duplicate user claim before atomic increment
    const existing = await this.redeemModel.findOne({ code: normalized, enabled: true }).exec();
    if (!existing) throw new NotFoundException('Redeem code not found or disabled');
    if (existing.expireAt && new Date(existing.expireAt).getTime() < Date.now()) {
      throw new BadRequestException('Redeem code has expired');
    }
    if (existing.usedCount >= existing.maxUses) {
      throw new BadRequestException('Redeem code has reached its redemption limit');
    }
    if (existing.usedBy?.some((u) => u.userId === principal.userId)) {
      throw new BadRequestException('You have already redeemed this code');
    }

    const plan = existing.planId
      ? await this.planModel.findById(existing.planId).lean().exec()
      : null;

    // Resolve or auto-create user's personal subscription
    const userDoc = await this.userModel.findById(principal.userId).exec();
    let sub: SubDocument | null = null;
    if (targetSubId) {
      const allowed =
        principal.role === 'admin' ||
        (userDoc?.boundSubIds || []).map(String).includes(String(targetSubId));
      if (!allowed) throw new BadRequestException('Subscription is not bound to your account');
      sub = await this.subModel.findById(targetSubId).exec();
    } else if (userDoc?.boundSubIds?.length) {
      sub = await this.subModel.findById(userDoc.boundSubIds[0]).exec();
    }

    if (!sub) {
      const defaultTpl =
        (plan?.templateId && (await this.templateModel.findById(plan.templateId).lean().exec())) ||
        (await this.templateModel.findOne({ name: 'default' }).lean().exec()) ||
        (await this.templateModel.findOne().lean().exec());
      sub = await this.subModel.create({
        name: `${principal.username}-personal`,
        pathname: makeRandomString(24),
        subType: 'custom',
        templateId: defaultTpl ? String(defaultTpl._id) : '',
        enabled: true,
        userUuid: randomUUID(),
        trafficLimitBytes: 0,
        trafficUsedUpload: 0,
        trafficUsedDownload: 0,
        trafficResetDay: 1,
        note: `Auto-provisioned via redeem code ${normalized}`,
      });
      if (userDoc) {
        await this.userModel
          .updateOne({ _id: userDoc._id }, { $addToSet: { boundSubIds: String(sub._id) } })
          .exec();
      }
    }

    // Atomically claim the code (guards against concurrent double-redemption)
    const claimed = await this.redeemModel
      .findOneAndUpdate(
        {
          _id: existing._id,
          enabled: true,
          $expr: { $lt: ['$usedCount', '$maxUses'] },
        },
        {
          $inc: { usedCount: 1 },
          $push: {
            usedBy: {
              userId: principal.userId,
              username: principal.username,
              subId: String(sub._id),
              usedAt: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!claimed) {
      throw new BadRequestException('Redeem code was just claimed by another request');
    }

    const addTraffic = (plan?.trafficLimitBytes || 0) + (existing.trafficBonusBytes || 0);
    const addDays = (plan?.durationDays || 0) + (existing.extendDays || 0);
    const now = Date.now();
    const baseExpire =
      sub.expireAt && new Date(sub.expireAt).getTime() > now
        ? new Date(sub.expireAt).getTime()
        : now;
    const nextExpire = addDays > 0 ? new Date(baseExpire + addDays * 86400 * 1000) : sub.expireAt;
    const nextLimit =
      addTraffic > 0 ? (sub.trafficLimitBytes || 0) + addTraffic : sub.trafficLimitBytes;

    const patch: Record<string, unknown> = {
      enabled: true,
      trafficLimitBytes: nextLimit,
      expireAt: nextExpire,
    };
    if (plan?.rateLimitMbps) patch.rateLimitMbps = plan.rateLimitMbps;
    if (plan?.maxConnections) patch.maxConnections = plan.maxConnections;
    if (!sub.userUuid) patch.userUuid = randomUUID();

    const updatedSub = await this.subModel
      .findByIdAndUpdate(sub._id, { $set: patch }, { new: true })
      .lean()
      .exec();

    return {
      code: normalized,
      planName: plan?.name || 'Quota Top-up',
      addedTrafficBytes: addTraffic,
      addedDays: addDays,
      subscription: updatedSub,
    };
  }
}
