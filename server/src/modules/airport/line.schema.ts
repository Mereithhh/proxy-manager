import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type LineDocument = HydratedDocument<Line>;

export interface UptimeBucket {
  ts: string;
  ok: boolean;
  latencyMs: number;
}

@Schema({ timestamps: true, collection: 'lines' })
export class Line {
  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ default: 'SG' })
  region: string;

  @Prop({ enum: ['standard', 'pro', 'iepl', 'ai', 'home'], default: 'standard' })
  tier: 'standard' | 'pro' | 'iepl' | 'ai' | 'home';

  @Prop({ default: 'vless-reality' })
  protocol: string;

  /** Billing / quota traffic multiplier, e.g. 0.5x, 1.0x, 2.0x */
  @Prop({ default: 1.0 })
  multiplier: number;

  /** Linked managed host ID for automatic metrics & topology wiring */
  @Prop({ default: '' })
  hostId: string;

  /** Linked proxy node ID for automatic subscription & latency probing */
  @Prop({ default: '' })
  nodeId: string;

  @Prop({ default: '' })
  endpointHost: string;

  @Prop({ default: 443 })
  endpointPort: number;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ default: '' })
  description: string;

  @Prop({ enum: ['online', 'degraded', 'offline', 'maintenance'], default: 'online' })
  status: 'online' | 'degraded' | 'offline' | 'maintenance';

  @Prop({ default: 0 })
  latencyMs: number;

  @Prop({ default: 100 })
  uptime24h: number;

  @Prop({ default: 100 })
  uptime7d: number;

  @Prop({ default: 100 })
  uptime30d: number;

  /** Rolling latest 30 probe results for instant pixel heartbeat strip */
  @Prop({ type: [Object], default: [] })
  recentChecks: UptimeBucket[];

  @Prop({ type: Date, default: null })
  lastCheckedAt: Date | null;

  @Prop({ default: true })
  visibleToUsers: boolean;

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: 100 })
  sortOrder: number;
}

export const LineSchema = SchemaFactory.createForClass(Line);
