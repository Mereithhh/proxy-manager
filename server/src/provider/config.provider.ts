import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Config, type ConfigType } from 'src/schema/config.schema';
@Injectable()
export class ConfigProvider {
  constructor(@InjectModel(Config.name) private nodeModel: Model<Config>) {
    this.init();
  }

  async init() {
    const urlTestConfig = await this.getByType('urlTestConfig');
    if (!urlTestConfig) {
      await this.create({
        type: 'urlTestConfig',
        interval: 60 * 3,
        tolerance: 20,
      });
    }
  }

  async create(createDto: Config): Promise<Config> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async getByType(configType: ConfigType): Promise<Config> {
    return this.nodeModel.findOne({ type: configType }).exec();
  }

  async findAll(): Promise<Config[]> {
    return this.nodeModel.find().exec();
  }

  async deleteById(id: string) {
    return this.nodeModel.deleteOne({ _id: id }).exec();
  }

  async updateOneById(id: string, dto: Partial<Config>) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }

  async updateOneByType(configType: ConfigType, dto: Partial<Config>) {
    return this.nodeModel.updateOne({ type: configType }, dto).exec();
  }
}
