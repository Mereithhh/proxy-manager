import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { GroupProvider } from 'src/provider/group.provider';

@UseGuards(AuthGuard)
@Controller('/api/group')
export class GroupController {
  constructor(private readonly groupProvider: GroupProvider) {}

  @Get()
  async getAll() {
    return {
      data: await this.groupProvider.findAll(),
      status: 'success',
    };
  }

  @Post()
  async create(@Body() body: any) {
    return {
      data: await this.groupProvider.create(body),
      status: 'success',
    };
  }

  @Delete(':id')
  async delete(@Param('id') id: any) {
    return {
      data: await this.groupProvider.deleteById(id),
      status: 'success',
    };
  }

  @Put(':id')
  async update(@Param('id') id: any, @Body() body: any) {
    return {
      data: await this.groupProvider.updateOneById(id, body),
      status: 'success',
    };
  }
}
