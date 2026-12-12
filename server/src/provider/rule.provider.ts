import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Rule } from 'src/schema/rule.schema';

@Injectable()
export class RuleProvider {
  constructor(@InjectModel(Rule.name) private nodeModel: Model<Rule>) {}

  async create(createDto: Rule): Promise<Rule> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async findAll(): Promise<Rule[]> {
    return this.nodeModel.find().exec();
  }

  async deleteById(id: string) {
    return this.nodeModel.deleteOne({ _id: id }).exec();
  }

  async updateOneById(id: string, dto: Rule) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }
}
