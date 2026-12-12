import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { ConfigLayersService } from './config-layers.service';
import { TemplateProvider } from 'src/provider/template.provider';
import { ConfigLayer } from './config-layer.schema';
import { Template } from 'src/schema/template.schema';

@UseGuards(AuthGuard)
@Controller('/api')
export class ConfigLayersController {
  constructor(
    private readonly configLayersService: ConfigLayersService,
    private readonly templateProvider: TemplateProvider,
  ) {}

  // ── v2 Config Layers CRUD ──

  @Get('layers')
  async listLayers() {
    return {
      status: 'success',
      data: await this.configLayersService.findAllLayers(),
    };
  }

  @Post('layers')
  async createLayer(@Body() body: Partial<ConfigLayer>) {
    return {
      status: 'success',
      data: await this.configLayersService.createLayer(body),
    };
  }

  @Put('layers/:id')
  async updateLayer(@Param('id') id: string, @Body() body: Partial<ConfigLayer>) {
    return {
      status: 'success',
      data: await this.configLayersService.updateLayer(id, body),
    };
  }

  @Delete('layers/:id')
  async deleteLayer(@Param('id') id: string) {
    return {
      status: 'success',
      data: await this.configLayersService.deleteLayer(id),
    };
  }

  // ── Template endpoints (100% legacy compatible + v2 layered endpoints) ──

  @Get('template')
  async getDefault() {
    return {
      data: await this.templateProvider.getDefaultTemplate(),
      status: 'success',
    };
  }

  @Get('template/all')
  async getAll() {
    return {
      data: await this.templateProvider.findAll(),
      status: 'success',
    };
  }

  @Post('template/preview')
  async preview(@Body() body: Partial<Template>) {
    return {
      data: await this.configLayersService.previewTemplate(body),
      status: 'success',
    };
  }

  @Post('template/route-test')
  async routeTest(@Body() body: { templateId?: string; yamlString?: string; urls: string[] }) {
    return {
      data: await this.configLayersService.testRoutes(body, body.urls || []),
      status: 'success',
    };
  }

  @Post('template/:id/validate')
  async validateTemplate(@Param('id') id: string) {
    return {
      data: await this.configLayersService.validateTemplate(id),
      status: 'success',
    };
  }

  @Get('template/:name')
  async getByName(@Param('name') name: string) {
    return {
      data: await this.templateProvider.getTemplateByName(name),
      status: 'success',
    };
  }

  @Post('template')
  async create(@Body() body: Partial<Template>) {
    if (body.mode === 'layered' && !body.content) {
      const composed = await this.configLayersService.resolveTemplateYaml(body as Template);
      body.content = composed.yamlString;
    }
    return {
      data: await this.templateProvider.createTemplate(body),
      status: 'success',
    };
  }

  @Put('template/:id')
  async update(@Param('id') id: string, @Body() body: Partial<Template>) {
    if (body.mode === 'layered') {
      const composed = await this.configLayersService.resolveTemplateYaml({
        ...(body as Template),
        _id: id,
      });
      body.content = composed.yamlString;
    }
    return {
      data: await this.templateProvider.updateOneById(id, body as Template),
      status: 'success',
    };
  }

  @Delete('template/:id')
  async delete(@Param('id') id: string) {
    return {
      data: await this.templateProvider.deleteById(id),
      status: 'success',
    };
  }
}
