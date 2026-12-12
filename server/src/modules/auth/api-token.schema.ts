import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ApiTokenRole = 'admin' | 'operator' | 'readonly';
export type ApiTokenDocument = HydratedDocument<ApiToken>;

@Schema({ timestamps: true, collection: 'api_tokens' })
export class ApiToken {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true, index: true })
  userId: string;

  @Prop({ default: '' })
  ownerUsername: string;

  @Prop({ required: true })
  prefix: string;

  @Prop({ required: true, unique: true })
  tokenHash: string;

  @Prop({ required: true, enum: ['admin', 'operator', 'readonly'], default: 'readonly' })
  role: ApiTokenRole;

  @Prop({ type: Date, default: null })
  expiresAt?: Date | null;

  @Prop({ type: Date, default: null })
  lastUsedAt?: Date | null;

  @Prop({ default: false })
  revoked: boolean;
}

export const ApiTokenSchema = SchemaFactory.createForClass(ApiToken);
