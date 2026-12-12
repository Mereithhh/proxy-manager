import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TrafficSnapshotDocument = HydratedDocument<TrafficSnapshot>;

@Schema({ collection: 'traffic_snapshots' })
export class TrafficSnapshot {
  @Prop({ type: Date, default: () => new Date(), expires: 60 * 60 * 24 * 30 })
  timestamp: Date;

  @Prop({ enum: ['fleet', 'host', 'sub'], default: 'fleet', index: true })
  scope: 'fleet' | 'host' | 'sub';

  @Prop({ default: 'fleet', index: true })
  targetId: string;

  @Prop({ default: 'fleet' })
  targetName: string;

  @Prop({ default: 0 })
  uploadBytes: number;

  @Prop({ default: 0 })
  downloadBytes: number;

  @Prop({ default: 0 })
  uploadRateBps: number;

  @Prop({ default: 0 })
  downloadRateBps: number;

  @Prop({ default: 0 })
  activeConnections: number;
}

export const TrafficSnapshotSchema = SchemaFactory.createForClass(TrafficSnapshot);
