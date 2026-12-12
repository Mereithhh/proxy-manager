import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { RuleProvider } from 'src/provider/rule.provider';

@UseGuards(AuthGuard)
@Controller('/api/rule')
export class RuleController {
  constructor(private readonly ruleProvider: RuleProvider) {}

  @Get()
  async getAll() {
    return {
      data: await this.ruleProvider.findAll(),
      status: 'success',
    };
  }

  @Post()
  async create(@Body() body: any) {
    return {
      data: await this.ruleProvider.create(body),
      status: 'success',
    };
  }

  @Delete(':id')
  async delete(@Param('id') id: any) {
    return {
      data: await this.ruleProvider.deleteById(id),
      status: 'success',
    };
  }

  @Put(':id')
  async update(@Param('id') id: any, @Body() body: any) {
    return {
      data: await this.ruleProvider.updateOneById(id, body),
      status: 'success',
    };
  }
}
