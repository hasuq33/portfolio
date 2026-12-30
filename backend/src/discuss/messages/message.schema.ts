import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { DiscussMessageType } from '../enums/discuss.enums';

export type DiscussMessageDocument = HydratedDocument<DiscussMessage>;

@Schema({ timestamps: true, collection: 'discuss_messages' })
export class DiscussMessage {
  @Prop({ type: Types.ObjectId, ref: 'DiscussConversation', required: true })
  conversationId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  senderId!: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: 100 })
  clientMessageId!: string;

  @Prop({
    type: String,
    enum: Object.values(DiscussMessageType),
    default: DiscussMessageType.Text,
  })
  messageType!: DiscussMessageType;

  @Prop({ type: String, required: true, select: false })
  encryptedContent!: string;

  @Prop({ type: String, required: true, select: false })
  encryptionIv!: string;

  @Prop({ type: String, required: true, select: false })
  encryptionAuthTag!: string;

  @Prop({ type: String, required: true, select: false })
  encryptionKeyVersion!: string;

  @Prop({ type: Types.ObjectId, ref: 'DiscussMessage' })
  replyToMessageId?: Types.ObjectId;

  @Prop({ type: Number, default: 0 })
  revision?: number;

  @Prop({ type: Date })
  editedAt?: Date;

  @Prop({ type: Boolean, default: false })
  isDeleted?: boolean;

  @Prop({ type: Date })
  deletedAt?: Date;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  deletedBy?: Types.ObjectId;
}

export const DiscussMessageSchema =
  SchemaFactory.createForClass(DiscussMessage);

DiscussMessageSchema.index({
  conversationId: 1,
  createdAt: -1,
  _id: -1,
});
DiscussMessageSchema.index(
  { conversationId: 1, senderId: 1, clientMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMessageId: { $type: 'string' } },
  },
);
