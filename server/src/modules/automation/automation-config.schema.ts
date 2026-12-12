import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AutomationConfigDocument = HydratedDocument<AutomationConfig>;

export interface AlertChannelConfig {
  id: string;
  name: string;
  kind: 'ntfy' | 'telegram' | 'webhook';
  url: string;
  topic?: string;
  chatId?: string;
  /** AES-256-GCM encrypted token/secret */
  tokenEnc?: string;
  enabled: boolean;
}

@Schema({ timestamps: true, collection: 'automation_configs' })
export class AutomationConfig {
  @Prop({ required: true, unique: true, default: 'global' })
  key: string;

  @Prop({ default: true })
  alertsEnabled: boolean;

  @Prop({ default: 30 })
  alertCooldownMinutes: number;

  @Prop({ type: [Object], default: [] })
  alertChannels: AlertChannelConfig[];

  @Prop({ default: false })
  autoHealEnabled: boolean;

  @Prop({ default: 3 })
  autoHealAfterFailures: number;

  @Prop({ default: 15 })
  autoHealCooldownMinutes: number;

  @Prop({ default: false })
  autoUpgradeEnabled: boolean;

  @Prop({ default: 14 })
  decoyCertWarnDays: number;

  @Prop({ default: 85 })
  cpuWarnPercent: number;

  @Prop({ default: 90 })
  diskWarnPercent: number;

  @Prop({ default: true })
  upstreamAutoSyncEnabled: boolean;
}

export const AutomationConfigSchema = SchemaFactory.createForClass(AutomationConfig);
