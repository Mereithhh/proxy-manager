import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { LayerKind } from 'src/common/layer-composer';

export type ConfigLayerDocument = HydratedDocument<ConfigLayer>;

@Schema({ timestamps: true, collection: 'config_layers' })
export class ConfigLayer {
  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ required: true, enum: ['base', 'dns', 'rules', 'patch'] })
  kind: LayerKind;

  @Prop({ default: '' })
  description: string;

  @Prop({ default: '' })
  content: string;

  @Prop({ type: [String], default: [] })
  rules: string[];

  @Prop({ enum: ['prepend', 'append'], default: 'append' })
  position: 'prepend' | 'append';

  @Prop({ default: 100 })
  priority: number;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ default: false })
  builtIn: boolean;
}

export const ConfigLayerSchema = SchemaFactory.createForClass(ConfigLayer);
