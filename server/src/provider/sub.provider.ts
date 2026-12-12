import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Sub } from 'src/schema/sub.schema';
import { SubQuery } from 'src/common/clash-generator';
import { makeRandomString } from 'src/common/crypto.util';
@Injectable()
export class SubProvider {
  constructor(@InjectModel(Sub.name) private nodeModel: Model<Sub>) {}

  async create(createDto: Sub): Promise<Sub> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async createCustomSub(createDto: Partial<Sub>): Promise<Sub> {
    const pathname = makeRandomString(64);
    const createdCat = new this.nodeModel({
      ...createDto,
      pathname,
    });
    return createdCat.save();
  }

  async getAllCustomSub(): Promise<Sub[]> {
    const arr = await this.nodeModel
      .find({ hide: { $ne: true } })
      .sort({ _id: -1 })
      .exec();
    // 把 subType 为 all 的排列到最上面
    const allSub = arr.filter((item) => item.subType === 'all');
    const customSub = arr.filter((item) => item.subType !== 'all');
    return [...allSub, ...customSub];
  }

  async findAll(): Promise<Sub[]> {
    return this.nodeModel.find().exec();
  }

  async deleteById(id: string) {
    return this.nodeModel.deleteOne({ _id: id }).exec();
  }

  async updateOneById(id: string, dto: Partial<Sub>) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }

  async getSubByPath(path: string) {
    return await this.nodeModel.findOne({ pathname: path }).exec();
  }

  async getSub(subConfig: SubQuery) {
    const item = await this.nodeModel.findOne(subConfig).exec();
    if (item) {
      return item;
    } else {
      return null;
    }
  }
}
