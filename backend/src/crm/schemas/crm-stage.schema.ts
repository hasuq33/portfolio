import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'crm_stages' })
export class CrmStage {
  @Prop({ required: true, trim: true, maxlength: 100 }) name!: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Company', required: true })
  companyId!: Types.ObjectId;
  @Prop({ default: 10, min: 0 }) sequence!: number;
  @Prop({ default: true }) active!: boolean;
  @Prop({ default: false }) fold!: boolean;
  // No default on disk: legacy seeded Won stages are recognized by seedKey.
  @Prop({ type: Boolean }) isWon?: boolean;
  @Prop({
    type: [{ type: MongooseSchema.Types.ObjectId, ref: 'CrmSalesTeam' }],
    default: [],
  })
  salesTeamIds!: Types.ObjectId[];
  @Prop({ min: 0, max: 100 }) probability?: number;
  @Prop({ match: /^#[0-9a-f]{6}$/i }) color?: string;
  // Prevent deletion from racing a new reference, including on standalone MongoDB.
  @Prop({ type: Boolean, select: false }) everReferenced?: boolean;
  // Stable seed identity; names and ordering remain editable.
  @Prop({ type: String, select: false }) seedKey?: string;
}
export const CrmStageSchema = SchemaFactory.createForClass(CrmStage);
CrmStageSchema.index({ companyId: 1, active: 1, sequence: 1 });
CrmStageSchema.index(
  { companyId: 1, name: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    name: 'crm_stage_company_name_ci',
  },
);
CrmStageSchema.index(
  { companyId: 1, seedKey: 1 },
  { unique: true, partialFilterExpression: { seedKey: { $type: 'string' } } },
);
