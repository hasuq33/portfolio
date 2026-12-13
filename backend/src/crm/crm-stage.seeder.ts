import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CrmStage } from './schemas/crm-stage.schema';

@Injectable()
export class CrmStageSeeder {
  constructor(
    @InjectModel(CrmStage.name) private readonly stages: Model<CrmStage>,
  ) {}
  // Called when a company first opens its pipeline or creates a CRM record.
  // $setOnInsert never overwrites a renamed, reordered or archived stage.
  async ensureDefaults(companyId: Types.ObjectId) {
    const names = ['New', 'Qualified', 'Proposal', 'Negotiation', 'Won'];
    const seeded = new Set(
      await this.stages.distinct('seedKey', { companyId }),
    );
    if (!seeded.size && (await this.stages.exists({ companyId }))) return;
    await Promise.all(
      names.map(async (name, index) => {
        const seedKey = String(index + 1);
        if (seeded.has(seedKey)) return;
        try {
          await this.stages
            .updateOne(
              { companyId, seedKey },
              {
                $setOnInsert: {
                  name,
                  companyId,
                  seedKey,
                  sequence: (index + 1) * 10,
                  active: true,
                  fold: index === 4,
                  isWon: index === 4,
                },
              },
              { upsert: true },
            )
            .exec();
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
        }
      }),
    );
  }
}
