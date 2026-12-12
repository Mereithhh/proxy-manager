import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type NodeDocument = HydratedDocument<Node>;

@Schema()
export class Node {
  @Prop()
  name: string;

  @Prop()
  type: string;

  @Prop()
  link: string;

  @Prop()
  note: string;

  @Prop()
  upload: number;

  @Prop()
  download: number;

  @Prop()
  delay: number;

  @Prop()
  wireguardRule: string;

  @Prop()
  clashRule: string;

  @Prop()
  socksRule: string;

  @Prop()
  v2rayRule: string;

  @Prop()
  rest: number;

  @Prop({ default: [] })
  tags: string[];

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: false })
  deleted: boolean;
}

export const NodeSchema = SchemaFactory.createForClass(Node);
