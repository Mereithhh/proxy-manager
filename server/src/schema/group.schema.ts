import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { GroupType } from 'src/common/clash-generator';

export type GroupDocument = HydratedDocument<Group>;

@Schema()
export class Group {
  @Prop()
  name: string;

  @Prop()
  type: GroupType;

  @Prop()
  strategy?: 'consistent-hashing' | 'round-robin';

  @Prop()
  proxies: string[];

  @Prop()
  use: string[];

  @Prop()
  tags: string[];

  @Prop()
  filter: string;

  @Prop({
    default: 0,
  })
  sort: number;
}

export const GroupSchema = SchemaFactory.createForClass(Group);
