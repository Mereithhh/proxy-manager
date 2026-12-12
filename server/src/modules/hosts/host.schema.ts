import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type HostDocument = HydratedDocument<Host>;

export interface HostSetupConfig {
  setupMode?: 'full' | 'agent-only';
  protocol: 'vless-reality' | 'hysteria2' | 'shadowsocks-2022' | 'shadowsocks';
  listenAddress?: string;
  listenPort: number;
  inboundTag?: string;
  decoyDomain: string;
  sni: string;
  publicKey?: string;
  shortId?: string;
  clashApiPort: number;
  clashApiBind: string;
  v2rayApiPort: number;
  blockPrivateIp: boolean;
  allowTailnet?: boolean;
  enableBbr: boolean;
  realmConfigPath?: string;
}

export interface HostLiveStatus {
  online: boolean;
  checkedAt?: Date;
  engineVersion?: string;
  detectedEngine?: 'sing-box' | 'mihomo' | 'unknown';
  mode?: string;
  uptimeSec?: number;
  cpuPercent?: number;
  memUsedMb?: number;
  memTotalMb?: number;
  diskPercent?: number;
  load1?: number;
  activeConnections?: number;
  uploadRateBps?: number;
  downloadRateBps?: number;
  totalUploadBytes?: number;
  totalDownloadBytes?: number;
  proxyCount?: number;
  ruleCount?: number;
  decoyCertDaysLeft?: number;
  realmActive?: boolean;
  detectedInboundTag?: string;
  error?: string;
}

@Schema({ timestamps: true, collection: 'hosts' })
export class Host {
  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ default: '' })
  region: string;

  @Prop({ required: true })
  address: string;

  @Prop({ default: 22 })
  sshPort: number;

  @Prop({ default: 'root' })
  sshUser: string;

  /** Optional ~/.ssh/config Host alias (uses local SSH config, ProxyJump, certs automatically) */
  @Prop({ default: '' })
  sshAlias: string;

  /** Optional SSH ProxyJump host (e.g. jump-host or user@ip:port) */
  @Prop({ default: '' })
  proxyJump: string;

  /** Optional download mirror prefix for GitHub release tarballs (e.g. https://gh-proxy.example.com) */
  @Prop({ default: '' })
  downloadMirror: string;

  @Prop({
    enum: ['egress', 'relay', 'router', 'gateway'],
    default: 'egress',
  })
  role: 'egress' | 'relay' | 'router' | 'gateway';

  @Prop({ enum: ['sing-box', 'mihomo'], default: 'sing-box' })
  engine: 'sing-box' | 'mihomo';

  /** Direct Clash/mihomo or sing-box experimental.clash_api base URL, e.g. http://100.64.0.1:9090 */
  @Prop({ default: '' })
  controllerUrl: string;

  /** AES-256-GCM encrypted Bearer secret for controller API */
  @Prop({ default: '' })
  controllerSecretEnc: string;

  /** SHA-256 hash of host telemetry reporter bearer token */
  @Prop({ default: '' })
  agentTokenHash: string;

  @Prop({ type: Object })
  setupConfig?: HostSetupConfig;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ default: true })
  enabled: boolean;

  /** Enable automatic SSH self-healing restart after consecutive probe failures */
  @Prop({ default: false })
  autoHeal: boolean;

  /** Enable safe atomic engine auto-upgrade (validates config before swap + rollback) */
  @Prop({ default: false })
  autoUpgrade: boolean;

  @Prop({ default: 0 })
  consecutiveFailures: number;

  @Prop({ type: Date, default: null })
  lastHealedAt?: Date | null;

  @Prop({ type: Date, default: null })
  lastUpgradedAt?: Date | null;

  @Prop({ default: '' })
  note: string;

  @Prop({ type: Object })
  lastStatus?: HostLiveStatus;
}

export const HostSchema = SchemaFactory.createForClass(Host);
