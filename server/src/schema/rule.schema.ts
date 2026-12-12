import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RuleDocument = HydratedDocument<Rule>;

@Schema()
export class Rule {
  @Prop()
  content: string;
}

export const RuleSchema = SchemaFactory.createForClass(Rule);
