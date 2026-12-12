import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Template } from 'src/schema/template.schema';
import { loadDefaultTemplateYaml } from 'src/common/clash-generator';

@Injectable()
export class TemplateProvider {
  constructor(@InjectModel(Template.name) private nodeModel: Model<Template>) {
    this.init();
  }
  async init() {
    const defaultTemplate = await this.getDefaultTemplate();
    if (!defaultTemplate) {
      const yamlString = loadDefaultTemplateYaml();
      await this.createDefaultTemplate({
        content: yamlString,
        name: 'default',
        type: 'clash',
        desc: '默认模板，包含一切',
      });
    }
  }
  async create(createDto: Template): Promise<Template> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async findAll(): Promise<Template[]> {
    return this.nodeModel.find().exec();
  }

  async deleteById(id: string) {
    return this.nodeModel.deleteOne({ _id: id }).exec();
  }

  async updateOneById(id: string, dto: Template) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }

  async getDefaultTemplate() {
    return this.nodeModel.findOne({ name: 'default' });
  }
  async createDefaultTemplate(dto: Partial<Template>) {
    return (await this.nodeModel.create({ ...dto, name: 'default' })).save();
  }
  async createTemplate(dto: Partial<Template>) {
    return (await this.nodeModel.create({ ...dto })).save();
  }
  async getTemplateByName(name: string) {
    return this.nodeModel.findOne({ name });
  }
  async getTemplateById(id: string) {
    return this.nodeModel.findOne({ _id: id });
  }
  async createTemplateByName(name: string, dto: Partial<Template>) {
    return (await this.nodeModel.create({ ...dto, name })).save();
  }
}
