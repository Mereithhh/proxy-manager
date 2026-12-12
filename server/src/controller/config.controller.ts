import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { ConfigProvider } from 'src/provider/config.provider';
import { ConfigType } from 'src/schema/config.schema';

@UseGuards(AuthGuard)
@Controller('/api/config')
export class ConfigController {
  constructor(private readonly configProvider: ConfigProvider) {}

  @Get(':type')
  async getAll(@Param('type') configType: ConfigType) {
    return {
      data: await this.configProvider.getByType(configType),
      status: 'success',
    };
  }

  @Put(':type')
  async update(@Param('type') configType: ConfigType, @Body() body: any) {
    return {
      data: await this.configProvider.updateOneByType(configType, body),
      status: 'success',
    };
  }
}
