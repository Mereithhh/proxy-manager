import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RedeemCodeDocument = HydratedDocument<RedeemCode>;

export interface RedeemUsageRecord {
  userId: string;
  username: string;
  subId: string;
  usedAt: Date;
}

@Schema({ timestamps: true, collection: 'redeem_codes' })
export class RedeemCode {
  @Prop({ required: true, unique: true, index: true })
  code: string;

  @Prop({ default: '' })
  planId: string;

  @Prop({ default: '' })
  planName: string;

  /** Direct traffic bonus bytes (overrides or adds to plan traffic when planId is empty) */
  @Prop({ default: 0 })
  trafficBonusBytes: number;

  /** Direct duration extension in days */
  @Prop({ default: 0 })
  extendDays: number;

  @Prop({ default: 1 })
  maxUses: number;

  @Prop({ default: 0 })
  usedCount: number;

  @Prop({ type: [Object], default: [] })
  usedBy: RedeemUsageRecord[];

  @Prop({ type: Date, default: null })
  expireAt: Date | null;

  @Prop({ default: '' })
  note: string;

  @Prop({ default: true })
  enabled: boolean;
}

export const RedeemCodeSchema = SchemaFactory.createForClass(RedeemCode);
