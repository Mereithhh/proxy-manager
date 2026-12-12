import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PortForwardDocument = HydratedDocument<PortForward>;

@Schema({ timestamps: true, collection: 'port_forwards' })
export class PortForward {
  @Prop({ required: true })
  name: string;

  /** Source relay host ID */
  @Prop({ required: true, index: true })
  hostId: string;

  @Prop({ default: '0.0.0.0' })
  listenAddress: string;

  @Prop({ required: true })
  listenPort: number;

  /** Optional linked target managed host ID (used for live multi-hop Topology edges!) */
  @Prop({ default: '' })
  targetHostId: string;

  @Prop({ required: true })
  remoteHost: string;

  @Prop({ required: true })
  remotePort: number;

  @Prop({ enum: ['tcp+udp', 'tcp', 'udp'], default: 'tcp+udp' })
  protocol: 'tcp+udp' | 'tcp' | 'udp';

  @Prop({ enum: ['realm', 'sing-box'], default: 'realm' })
  engine: 'realm' | 'sing-box';

  @Prop({ default: true })
  enabled: boolean;

  @Prop({ default: '' })
  note: string;

  @Prop({ type: Date, default: null })
  lastSyncedAt?: Date | null;
}

export const PortForwardSchema = SchemaFactory.createForClass(PortForward);
