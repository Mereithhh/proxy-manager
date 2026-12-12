import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Group } from 'src/schema/group.schema';
@Injectable()
export class GroupProvider {
  constructor(@InjectModel(Group.name) private nodeModel: Model<Group>) {}

  async create(createDto: Partial<Group>): Promise<Group> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async deleteByName(name: string) {
    return this.nodeModel.deleteOne({ name });
  }

  async findAll(): Promise<Group[]> {
    return this.nodeModel.find().sort({ sort: -1 }).exec();
  }

  async cleanProxiesByIds(ids: string[]) {
    const allGroup = await this.findAll();
    for (const each of allGroup) {
      const newProxies = each.proxies.filter((item: string) => !ids.includes(item));
      if (newProxies.length !== each.proxies.length) {
        await this.updateOneById((each as any)._id, { proxies: newProxies });
      }
    }
  }
  async cleanUseByIds(ids: string[]) {
    const allGroup = await this.findAll();
    for (const each of allGroup) {
      const newUses = each.use.filter((item: string) => !ids.includes(item));
      if (newUses.length !== each.use.length) {
        await this.updateOneById((each as any)._id, { use: newUses });
      }
    }
  }

  async deleteById(id: string) {
    // 先删除其他组包含这个组的
    await this.cleanProxiesByIds([id]);
    return this.nodeModel.deleteOne({ _id: id }).exec();
  }

  async updateOneById(id: string, dto: Partial<Group>) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }
}
