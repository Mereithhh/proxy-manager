import { Controller, Get, UseGuards } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthGuard } from './modules/auth/auth.guard';
import { Roles } from './modules/auth/roles.decorator';
import { Node, type NodeDocument } from './schema/node.schema';
import { Group, type GroupDocument } from './schema/group.schema';
import { Sub, type SubDocument } from './schema/sub.schema';
import { Template, type TemplateDocument } from './schema/template.schema';
import { ConfigLayer, type ConfigLayerDocument } from './modules/config-layers/config-layer.schema';

@Controller('/api')
export class AppController {
  constructor(
    @InjectModel(Node.name) private readonly nodeModel: Model<NodeDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(Sub.name) private readonly subModel: Model<SubDocument>,
    @InjectModel(Template.name)
    private readonly templateModel: Model<TemplateDocument>,
    @InjectModel(ConfigLayer.name)
    private readonly layerModel: Model<ConfigLayerDocument>,
  ) {}

  @Get('/health')
  getHealth() {
    return {
      status: 'ok',
      version: '2.0.0',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /** Admin-only backup snapshot (pathnames redacted by default for safe sharing/archiving) */
  @UseGuards(AuthGuard)
  @Roles('admin')
  @Get('/system/export')
  async exportSnapshot() {
    const [templates, layers, groups, nodes, subs] = await Promise.all([
      this.templateModel.find().lean().exec(),
      this.layerModel.find().lean().exec(),
      this.groupModel.find().lean().exec(),
      this.nodeModel
        .find({ deleted: { $ne: true } })
        .lean()
        .exec(),
      this.subModel
        .find({ hide: { $ne: true } })
        .lean()
        .exec(),
    ]);
    return {
      status: 'success',
      data: {
        exportedAt: new Date().toISOString(),
        version: '2.0.0',
        counts: {
          templates: templates.length,
          layers: layers.length,
          groups: groups.length,
          nodes: nodes.length,
          subs: subs.length,
        },
        templates,
        layers,
        groups,
        nodes,
        subs: subs.map((s) => ({
          ...s,
          pathname: s.pathname ? `${s.pathname.slice(0, 8)}...` : '',
        })),
      },
    };
  }
}
