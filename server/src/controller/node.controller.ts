import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { NodeProvider } from 'src/provider/node.provider';

@UseGuards(AuthGuard)
@Controller('/api/node')
export class NodeController {
  constructor(private readonly nodeProvider: NodeProvider) {}

  @Get()
  async getAll() {
    return {
      data: await this.nodeProvider.findAll(),
      status: 'success',
    };
  }

  @Get('tag')
  async getAllTags() {
    return {
      data: await this.nodeProvider.findAllTags(),
      status: 'success',
    };
  }

  @Post('tag/batch')
  async batchEditTag(@Body() body: any) {
    return {
      data: await this.nodeProvider.batchEditTag(body),
      status: 'success',
    };
  }

  @Post('delete/batch')
  async batchDeleteNode(@Body() body: any) {
    return {
      data: await this.nodeProvider.batchDeleteNode(body),
      status: 'success',
    };
  }

  @Post('edit/batch')
  async batchEditNode(@Body() body: any) {
    return {
      data: await this.nodeProvider.batchEditNode(body),
      status: 'success',
    };
  }

  @Post()
  async create(@Body() body: any) {
    return {
      data: await this.nodeProvider.create(body),
      status: 'success',
    };
  }

  @Post('import')
  async import(@Body() body: any) {
    return {
      data: await this.nodeProvider.import(body),
      status: 'success',
    };
  }

  @Delete(':id')
  async delete(@Param('id') id: any) {
    return {
      data: await this.nodeProvider.deleteById(id),
      status: 'success',
    };
  }

  @Put(':id')
  async update(@Param('id') id: any, @Body() body: any) {
    return {
      data: await this.nodeProvider.updateOneById(id, body),
      status: 'success',
    };
  }
}
