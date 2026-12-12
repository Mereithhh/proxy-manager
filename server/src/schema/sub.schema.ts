import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { SubType } from 'src/common/clash-generator';

export type SubDocument = HydratedDocument<Sub>;

@Schema({ timestamps: true })
export class Sub {
  @Prop()
  name?: string;

  @Prop()
  subType: SubType;

  @Prop({ type: [String], default: [] })
  planeIds: string[];

  @Prop({ type: [String], default: [] })
  proxyIds: string[];

  @Prop({ default: false })
  withCorp: boolean;

  @Prop({ type: [String], default: [] })
  groupIds?: string[];

  @Prop({ type: [String], default: [] })
  proxyTags?: string[];

  @Prop({ index: true })
  pathname: string;

  @Prop({ default: false })
  overWriteSpeed: boolean;

  @Prop({ default: 0 })
  upload?: number;

  @Prop({ default: 0 })
  download?: number;

  @Prop({ default: 0 })
  delay?: number;

  @Prop()
  templateId: string;

  @Prop({ default: false })
  hide: boolean;

  @Prop({ type: [String], default: [] })
  excludeTags: string[];

  // ── v2 User-level Traffic Control & Access Telemetry (100% optional defaults) ──
  @Prop({ default: true })
  enabled?: boolean;

  /** Monthly traffic cap in bytes (0 = unlimited) */
  @Prop({ default: 0 })
  trafficLimitBytes?: number;

  @Prop({ default: 0 })
  trafficUsedUpload?: number;

  @Prop({ default: 0 })
  trafficUsedDownload?: number;

  /** Day of month (1-28) for automatic monthly traffic reset */
  @Prop({ default: 1 })
  trafficResetDay?: number;

  @Prop()
  lastTrafficResetAt?: Date;

  /** Optional subscription expiry timestamp */
  @Prop({ type: Date, default: null })
  expireAt?: Date | null;

  /** Optional per-user bandwidth rate limit in Mbps (0 = unlimited) */
  @Prop({ default: 0 })
  rateLimitMbps?: number;

  /** Optional per-user max concurrent connections (0 = unlimited) */
  @Prop({ default: 0 })
  maxConnections?: number;

  /** Optional per-user VLESS/VMess UUID for isolated accounting & revocation */
  @Prop({ default: '' })
  userUuid?: string;

  @Prop({ default: '' })
  note?: string;

  // ── Access telemetry updated automatically on GET /api/sub/:path ──
  @Prop()
  lastAccessedAt?: Date;

  @Prop({ default: 0 })
  accessCount?: number;

  @Prop({ default: '' })
  lastClientUa?: string;

  @Prop({ default: '' })
  lastClientIp?: string;
}

export const SubSchema = SchemaFactory.createForClass(Sub);
