import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PlaneDocument = HydratedDocument<Plane>;

@Schema()
export class Plane {
  @Prop()
  name: string;

  @Prop()
  link: string;

  /** Sync interval in minutes (default 360 = 6 hours) */
  @Prop({ default: 360 })
  interval: number;

  /** Enable automatic background pull & node sync */
  @Prop({ default: false })
  autoSync: boolean;

  @Prop({ type: Date, default: null })
  lastSyncedAt?: Date | null;

  @Prop({ default: '' })
  lastSyncStatus?: string;

  @Prop({ default: 0 })
  lastSyncCount?: number;
}

export const PlaneSchema = SchemaFactory.createForClass(Plane);
