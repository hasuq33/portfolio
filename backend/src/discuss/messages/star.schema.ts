import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'discuss_message_stars',
})
export class DiscussMessageStar {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Company', required: true })
  companyId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'DiscussMessage', required: true })
  messageId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'DiscussConversation', required: true })
  conversationId!: Types.ObjectId;
}

export const DiscussMessageStarSchema =
  SchemaFactory.createForClass(DiscussMessageStar);
DiscussMessageStarSchema.index({ userId: 1, messageId: 1 }, { unique: true });
DiscussMessageStarSchema.index({ userId: 1, companyId: 1, _id: -1 });
DiscussMessageStarSchema.index({ messageId: 1 });
