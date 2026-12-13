import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'crm_lost_reasons' })
export class CrmLostReason {
  @Prop({ required: true, trim: true, maxlength: 100 }) name!: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Company', required: true })
  companyId!: Types.ObjectId;
  @Prop({ default: true }) active!: boolean;
}

export const CrmLostReasonSchema = SchemaFactory.createForClass(CrmLostReason);
CrmLostReasonSchema.index(
  { companyId: 1, name: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
  },
);
