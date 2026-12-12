import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Plane } from 'src/schema/plane.schema';
import { GroupProvider } from './group.provider';

const PLANE_EMOJI_PREFIX = '✈️';
const SELECT_SUFFIX = '⚙️';
const URL_TEST_SUFFIX = '♻️';

@Injectable()
export class PlaneProvider {
  constructor(
    @InjectModel(Plane.name) private planeModel: Model<Plane>,
    private readonly groupProvider: GroupProvider,
  ) {}

  getGroupName(name: string) {
    return `${PLANE_EMOJI_PREFIX}${name}`;
  }

  async create(createDto: Plane): Promise<Plane> {
    const createdPlane = new this.planeModel(createDto);
    return createdPlane.save();
  }

  async createWithDefaultGroups(createDto: Plane): Promise<Plane> {
    const result = await this.create(createDto);
    const id = (result as any)._id.toString();
    const groupBaseName = this.getGroupName(createDto.name);
    await this.groupProvider.create({
      name: groupBaseName + SELECT_SUFFIX,
      type: 'select',
      use: [id],
    });
    await this.groupProvider.create({
      name: groupBaseName + URL_TEST_SUFFIX,
      type: 'url-test',
      use: [id],
    });
    return result;
  }

  async findAll(): Promise<Plane[]> {
    return this.planeModel.find().exec();
  }

  async deleteById(id: string) {
    const toDelete = await this.planeModel.findOne({ _id: id });
    await this.groupProvider.deleteByName(this.getGroupName(toDelete.name));
    await this.groupProvider.cleanUseByIds([id]);
    return this.planeModel.deleteOne({ _id: id }).exec();
  }

  async deleteByName(name: string) {
    return this.planeModel.deleteOne({ name }).exec();
  }
  async updateByName(name: string, dto: Plane) {
    return this.planeModel.updateOne({ name }, dto).exec();
  }
  async getByName(name: string) {
    return this.planeModel.findOne({ name }).exec();
  }

  async updateOneById(id: string, dto: Plane) {
    return this.planeModel.updateOne({ _id: id }, dto).exec();
  }
}
