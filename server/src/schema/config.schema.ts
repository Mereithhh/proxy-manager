import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ConfigDocument = HydratedDocument<Config>;
export type ConfigType = 'urlTestConfig';
@Schema()
export class Config {
  @Prop()
  type: ConfigType;

  @Prop()
  interval: number;

  @Prop()
  tolerance: number;
}

export const ConfigSchema = SchemaFactory.createForClass(Config);
