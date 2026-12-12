import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TemplateDocument = HydratedDocument<Template>;

export interface AnchorTestItem {
  url: string;
  expectGroup: string;
  note?: string;
}

@Schema({ timestamps: true })
export class Template {
  @Prop()
  name: string;

  @Prop()
  content: string;

  @Prop({ default: 'clash' })
  type: string;

  @Prop({ default: '' })
  desc: string;

  @Prop({ default: 'PROXY' })
  baseGroupName: string;

  @Prop({ default: '♻️自动测速' })
  autoTestGroupName: string;

  // ── v2 Layered Configuration fields (all optional for 100% v1 compatibility) ──
  @Prop({ enum: ['raw', 'layered'], default: 'raw' })
  mode?: 'raw' | 'layered';

  @Prop()
  parentTemplateId?: string;

  @Prop({ type: [String], default: [] })
  layerIds?: string[];

  @Prop({ type: Object, default: {} })
  targetRemaps?: Record<string, string>;

  @Prop({ type: [String], default: [] })
  extraRulesPrepend?: string[];

  @Prop({ type: [String], default: [] })
  extraRulesAppend?: string[];

  @Prop({ default: '' })
  overrideYaml?: string;

  @Prop({ type: [Object], default: [] })
  anchorTests?: AnchorTestItem[];
}

export const TemplateSchema = SchemaFactory.createForClass(Template);
