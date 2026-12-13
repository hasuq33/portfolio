import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'crm_sales_teams' })
export class CrmSalesTeam {
  @Prop({ required: true, trim: true, maxlength: 100 }) name!: string;
  @Prop({ maxlength: 4000 }) description?: string;
  @Prop({ default: true }) active!: boolean;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Company', required: true })
  companyId!: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  teamLeaderId!: Types.ObjectId;
  @Prop({
    type: [{ type: MongooseSchema.Types.ObjectId, ref: 'User' }],
    default: [],
  })
  memberIds!: Types.ObjectId[];
  @Prop({ default: true }) useLeads!: boolean;
  @Prop({ default: true }) useOpportunities!: boolean;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User' })
  createdBy?: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId;
}

export const CrmSalesTeamSchema = SchemaFactory.createForClass(CrmSalesTeam);
CrmSalesTeamSchema.index(
  { companyId: 1, name: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
  },
);
CrmSalesTeamSchema.index({ companyId: 1, teamLeaderId: 1, active: 1 });
