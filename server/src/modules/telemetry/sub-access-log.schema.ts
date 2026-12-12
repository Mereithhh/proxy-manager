import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SubAccessLogDocument = HydratedDocument<SubAccessLog>;

@Schema({ collection: 'sub_access_logs' })
export class SubAccessLog {
  @Prop({ required: true, index: true })
  subId: string;

  @Prop({ default: '' })
  subName: string;

  @Prop({ default: 'clash' })
  format: string;

  @Prop({ default: '' })
  clientIp: string;

  @Prop({ default: '' })
  userAgent: string;

  @Prop({ default: 200 })
  statusCode: number;

  @Prop({ default: '' })
  blockedReason: string;

  @Prop({ type: Date, default: () => new Date(), expires: 60 * 60 * 24 * 90 })
  createdAt: Date;
}

export const SubAccessLogSchema = SchemaFactory.createForClass(SubAccessLog);
