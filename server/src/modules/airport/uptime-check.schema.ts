import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UptimeCheckDocument = HydratedDocument<UptimeCheck>;

@Schema({ collection: 'uptime_checks' })
export class UptimeCheck {
  @Prop({ required: true, index: true })
  targetType: 'host' | 'line' | 'node';

  @Prop({ required: true, index: true })
  targetId: string;

  @Prop({ default: '' })
  targetName: string;

  @Prop({ required: true })
  ok: boolean;

  @Prop({ default: 0 })
  latencyMs: number;

  @Prop({ default: '' })
  error: string;

  @Prop({ type: Date, default: () => new Date(), index: { expires: '30d' } })
  checkedAt: Date;
}

export const UptimeCheckSchema = SchemaFactory.createForClass(UptimeCheck);
UptimeCheckSchema.index({ targetId: 1, checkedAt: -1 });
