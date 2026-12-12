import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { MongooseModule } from '@nestjs/mongoose';
import { existsSync } from 'fs';
import { join } from 'path';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { getAppConfig } from './common/config.util';

// Core Schemas (100% v1 collection-name compatible)
import { Node, NodeSchema } from './schema/node.schema';
import { Group, GroupSchema } from './schema/group.schema';
import { Sub, SubSchema } from './schema/sub.schema';
import { Rule, RuleSchema } from './schema/rule.schema';
import { Template, TemplateSchema } from './schema/template.schema';
import { Config, ConfigSchema } from './schema/config.schema';
import { Plane, PlaneSchema } from './schema/plane.schema';

// v2 Schemas
import { User, UserSchema } from './modules/auth/user.schema';
import { ApiToken, ApiTokenSchema } from './modules/auth/api-token.schema';
import { ConfigLayer, ConfigLayerSchema } from './modules/config-layers/config-layer.schema';
import { Host, HostSchema } from './modules/hosts/host.schema';
import { SubAccessLog, SubAccessLogSchema } from './modules/telemetry/sub-access-log.schema';
import {
  TrafficSnapshot,
  TrafficSnapshotSchema,
} from './modules/telemetry/traffic-snapshot.schema';
import { Plan, PlanSchema } from './modules/commerce/plan.schema';
import { RedeemCode, RedeemCodeSchema } from './modules/commerce/redeem-code.schema';
import { Announcement, AnnouncementSchema } from './modules/airport/announcement.schema';
import { Line, LineSchema } from './modules/airport/line.schema';
import { UptimeCheck, UptimeCheckSchema } from './modules/airport/uptime-check.schema';
import { PortForward, PortForwardSchema } from './modules/automation/port-forward.schema';
import {
  AutomationConfig,
  AutomationConfigSchema,
} from './modules/automation/automation-config.schema';

// Providers & Services
import { NodeProvider } from './provider/node.provider';
import { GroupProvider } from './provider/group.provider';
import { SubProvider } from './provider/sub.provider';
import { RuleProvider } from './provider/rule.provider';
import { TemplateProvider } from './provider/template.provider';
import { ConfigProvider } from './provider/config.provider';
import { PlaneProvider } from './provider/plane.provider';
import { SubGenerationService } from './service/sub-generation.service';
import { ValidateService } from './service/validate.service';
import { SingboxConvertService } from './service/singbox-convert.service';

// v2 Domain Services & Auth
import { AuthService } from './modules/auth/auth.service';
import { AuthGuard } from './modules/auth/auth.guard';
import { AuthController } from './modules/auth/auth.controller';
import { ConfigLayersService } from './modules/config-layers/config-layers.service';
import { ConfigLayersController } from './modules/config-layers/config-layers.controller';
import { ControllerApiService } from './modules/hosts/controller-api.service';
import { HostSetupService } from './modules/hosts/host-setup.service';
import { HostsController } from './modules/hosts/hosts.controller';
import { TelemetryService } from './modules/telemetry/telemetry.service';
import { TelemetryController } from './modules/telemetry/telemetry.controller';
import { CommerceService } from './modules/commerce/commerce.service';
import { CommerceController } from './modules/commerce/commerce.controller';
import { AutoOpsService } from './modules/airport/auto-ops.service';
import { AirportController } from './modules/airport/airport.controller';
import { AutomationService } from './modules/automation/automation.service';
import { AutomationController } from './modules/automation/automation.controller';

// Existing Entity Controllers
import { NodeController } from './controller/node.controller';
import { SubController } from './controller/sub.controller';
import { GroupController } from './controller/group.controller';
import { RuleController } from './controller/rule.controller';
import { ConfigController } from './controller/config.controller';
import { PlaneController } from './controller/plane.controller';

@Module({
  imports: [
    MongooseModule.forRoot(getAppConfig().mongoUrl),
    MongooseModule.forFeature([
      { name: Node.name, schema: NodeSchema },
      { name: Group.name, schema: GroupSchema },
      { name: Sub.name, schema: SubSchema },
      { name: Rule.name, schema: RuleSchema },
      { name: Template.name, schema: TemplateSchema },
      { name: Config.name, schema: ConfigSchema },
      { name: Plane.name, schema: PlaneSchema },
      { name: User.name, schema: UserSchema },
      { name: ApiToken.name, schema: ApiTokenSchema },
      { name: ConfigLayer.name, schema: ConfigLayerSchema },
      { name: Host.name, schema: HostSchema },
      { name: SubAccessLog.name, schema: SubAccessLogSchema },
      { name: TrafficSnapshot.name, schema: TrafficSnapshotSchema },
      { name: Plan.name, schema: PlanSchema },
      { name: RedeemCode.name, schema: RedeemCodeSchema },
      { name: Announcement.name, schema: AnnouncementSchema },
      { name: Line.name, schema: LineSchema },
      { name: UptimeCheck.name, schema: UptimeCheckSchema },
      { name: PortForward.name, schema: PortForwardSchema },
      { name: AutomationConfig.name, schema: AutomationConfigSchema },
    ]),
    ServeStaticModule.forRoot({
      rootPath:
        process.env.ADMIN_DIST_DIR ||
        [
          join(process.cwd(), 'admin'),
          join(process.cwd(), 'admin', 'dist'),
          join(process.cwd(), '..', 'admin', 'dist'),
        ].find((dir) => existsSync(join(dir, 'index.html'))) ||
        join(process.cwd(), 'admin'),
      exclude: ['/api/{*path}'],
    }),
  ],
  controllers: [
    AppController,
    AuthController,
    NodeController,
    SubController,
    GroupController,
    RuleController,
    ConfigController,
    PlaneController,
    ConfigLayersController,
    HostsController,
    TelemetryController,
    CommerceController,
    AirportController,
    AutomationController,
  ],
  providers: [
    AppService,
    AuthService,
    AuthGuard,
    NodeProvider,
    GroupProvider,
    SubProvider,
    RuleProvider,
    TemplateProvider,
    ConfigProvider,
    PlaneProvider,
    SubGenerationService,
    ValidateService,
    SingboxConvertService,
    ConfigLayersService,
    ControllerApiService,
    HostSetupService,
    TelemetryService,
    CommerceService,
    AutoOpsService,
    AutomationService,
  ],
})
export class AppModule {}
