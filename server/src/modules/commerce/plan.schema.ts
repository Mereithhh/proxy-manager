import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PlanDocument = HydratedDocument<Plan>;

@Schema({ timestamps: true, collection: 'plans' })
export class Plan {
  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ required: true, unique: true })
  slug: string;

  @Prop({ enum: ['starter', 'standard', 'pro', 'vip', 'custom'], default: 'standard' })
  badge: 'starter' | 'standard' | 'pro' | 'vip' | 'custom';

  @Prop({ default: '' })
  description: string;

  /** Price in minor currency unit (e.g. cents / fen) for future self-serve / commercial display */
  @Prop({ default: 0 })
  priceCents: number;

  @Prop({ default: 'CNY' })
  currency: string;

  @Prop({ default: 30 })
  durationDays: number;

  /** Monthly or total quota bytes (0 = unlimited) */
  @Prop({ default: 100 * 1024 ** 3 })
  trafficLimitBytes: number;

  @Prop({ default: 0 })
  rateLimitMbps: number;

  @Prop({ default: 0 })
  maxConnections: number;

  /** Optional node/line tags unlocked by this plan */
  @Prop({ type: [String], default: [] })
  allowedLineTags: string[];

  @Prop({ default: '' })
  templateId: string;

  @Prop({ default: false })
  featured: boolean;

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: 100 })
  sortOrder: number;
}

export const PlanSchema = SchemaFactory.createForClass(Plan);
