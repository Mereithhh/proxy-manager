import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UserRole = 'admin' | 'operator' | 'user';
export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true, collection: 'users' })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  username: string;

  @Prop({ default: '' })
  displayName: string;

  @Prop({ required: true })
  passwordHash: string;

  @Prop({ required: true, enum: ['admin', 'operator', 'user'], default: 'user' })
  role: UserRole;

  @Prop({ default: true })
  enabled: boolean;

  /** Subscription IDs visible to this user in self-service portal */
  @Prop({ type: [String], default: [] })
  boundSubIds: string[];

  /** Incremented to revoke all issued session tokens for this user */
  @Prop({ default: 1 })
  tokenVersion: number;

  @Prop()
  lastLoginAt?: Date;

  @Prop({ default: '' })
  lastLoginIp?: string;

  @Prop({ default: '' })
  note?: string;
}

export const UserSchema = SchemaFactory.createForClass(User);
