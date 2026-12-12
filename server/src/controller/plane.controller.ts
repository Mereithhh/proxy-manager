import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/modules/auth/auth.guard';
import { PlaneProvider } from 'src/provider/plane.provider';

@UseGuards(AuthGuard)
@Controller('/api/plane')
export class PlaneController {
  constructor(private readonly planeProvider: PlaneProvider) {}

  @Get()
  async getAll() {
    return {
      data: await this.planeProvider.findAll(),
      status: 'success',
    };
  }

  @Get(':name')
  async getByName(@Param('name') name: string) {
    return {
      data: await this.planeProvider.getByName(name),
      status: 'success',
    };
  }

  @Post()
  async create(@Body() body: any) {
    return {
      data: await this.planeProvider.createWithDefaultGroups(body),
      status: 'success',
    };
  }

  @Delete(':id')
  async delete(@Param('id') id: any) {
    return {
      data: await this.planeProvider.deleteById(id),
      status: 'success',
    };
  }

  @Put(':id')
  async update(@Param('id') id: any, @Body() body: any) {
    return {
      data: await this.planeProvider.updateOneById(id, body),
      status: 'success',
    };
  }
}
