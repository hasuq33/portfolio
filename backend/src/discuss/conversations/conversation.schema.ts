import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { DiscussConversationType } from '../enums/discuss.enums';

export type DiscussConversationDocument = HydratedDocument<DiscussConversation>;

@Schema({ timestamps: true, collection: 'discuss_conversations' })
export class DiscussConversation {
  @Prop({
    type: String,
    enum: Object.values(DiscussConversationType),
    required: true,
  })
  type!: DiscussConversationType;

  @Prop({ trim: true, maxlength: 120 })
  name?: string;

  @Prop({ trim: true, maxlength: 500 })
  description?: string;

  @Prop({ type: Types.ObjectId, ref: 'Company', required: true })
  companyId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;

  @Prop({ type: String })
  directKey?: string;

  @Prop({ type: Types.ObjectId, ref: 'DiscussMessage' })
  lastMessageId?: Types.ObjectId;

  @Prop({ type: Date })
  lastMessageAt?: Date;

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;
}

export const DiscussConversationSchema =
  SchemaFactory.createForClass(DiscussConversation);

DiscussConversationSchema.index({
  companyId: 1,
  isActive: 1,
  lastMessageAt: -1,
  _id: -1,
});
DiscussConversationSchema.index(
  { directKey: 1 },
  {
    unique: true,
    partialFilterExpression: { directKey: { $type: 'string' } },
  },
);
