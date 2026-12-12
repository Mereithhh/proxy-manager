import { Model } from 'mongoose';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Node } from 'src/schema/node.schema';
import { GroupProvider } from './group.provider';
import * as yaml from 'js-yaml';
@Injectable()
export class NodeProvider {
  constructor(
    @InjectModel(Node.name) private nodeModel: Model<Node>,
    private readonly groupProvider: GroupProvider,
  ) {}

  async create(createDto: Node): Promise<Node> {
    const createdCat = new this.nodeModel(createDto);
    return createdCat.save();
  }

  async batchDeleteNode(body: { ids: any[] }) {
    await this.groupProvider.cleanProxiesByIds(body.ids);
    return await this.nodeModel.updateMany(
      {
        _id: {
          $in: body.ids,
        },
      },
      {
        $set: {
          deleted: true,
        },
      },
    );
  }

  async batchEditTag(body: {
    ids: any[];
    type: 'add' | 'delete';
    name: string;
  }) {
    if (body.type === 'add') {
      return await this.nodeModel.updateMany(
        {
          _id: {
            $in: body.ids,
          },
          tags: {
            $ne: body.name,
          },
        },
        {
          $addToSet: {
            tags: body.name,
          },
        },
      );
    } else if (body.type === 'delete') {
      return await this.nodeModel.updateMany(
        {
          _id: {
            $in: body.ids,
          },
          tags: body.name,
        },
        {
          $pull: {
            tags: body.name,
          },
        },
      );
    }
  }
  async batchEditNode(body: {
    ids: any[];
    download: string;
    upload: string;
    delay: string;
    note: string;
  }) {
    return await this.nodeModel.updateMany(
      {
        _id: {
          $in: body.ids,
        },
      },
      {
        $set: {
          download: Number(body.download),
          upload: Number(body.upload),
          delay: Number(body.delay),
          note: body.note,
        },
      },
    );
  }

  async findAll(onlyEnabled?: boolean): Promise<Node[]> {
    if (onlyEnabled) {
      return this.nodeModel
        .find({
          deleted: {
            $ne: true,
          },
          enabled: {
            $ne: false,
          },
        })
        .exec();
    }
    return this.nodeModel
      .find({
        deleted: {
          $ne: true,
        },
      })
      .exec();
  }

  async import(importDto: { content: string }) {
    const { content } = importDto;
    const obj = yaml.load(content) as
      | { proxies?: Array<{ name?: string; type?: string }> }
      | Array<{ name?: string; type?: string }>;
    const proxies = Array.isArray(obj) ? obj : obj?.proxies || [];
    for (const proxy of proxies) {
      if (!proxy?.name) continue;
      await this.nodeModel.create({
        name: proxy.name,
        type: proxy.type,
        clashRule: yaml.dump(proxy),
        upload: 999,
        download: 999,
        delay: 999,
      });
    }
    return { imported: proxies.length };
  }

  async findAllTags(): Promise<string[]> {
    const nodes = await this.nodeModel
      .find({
        deleted: {
          $ne: true,
        },
      })
      .exec();
    const tags = nodes.flatMap((node) => node.tags);
    return [...new Set(tags)];
  }

  async deleteById(id: string) {
    await this.groupProvider.cleanProxiesByIds([id]);
    return this.nodeModel
      .updateOne(
        { _id: id },
        {
          $set: {
            deleted: true,
          },
        },
      )
      .exec();
  }

  async updateOneById(id: string, dto: Node) {
    return this.nodeModel.updateOne({ _id: id }, dto).exec();
  }
}
