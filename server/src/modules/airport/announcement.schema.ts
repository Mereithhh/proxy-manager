import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AnnouncementDocument = HydratedDocument<Announcement>;

@Schema({ timestamps: true, collection: 'announcements' })
export class Announcement {
  @Prop({ required: true })
  title: string;

  @Prop({ default: '' })
  content: string;

  @Prop({ enum: ['info', 'maintenance', 'warning', 'release'], default: 'info' })
  level: 'info' | 'maintenance' | 'warning' | 'release';

  @Prop({ default: false })
  pinned: boolean;

  @Prop({ default: true })
  published: boolean;

  @Prop({ default: 'admin' })
  author: string;
}

export const AnnouncementSchema = SchemaFactory.createForClass(Announcement);
