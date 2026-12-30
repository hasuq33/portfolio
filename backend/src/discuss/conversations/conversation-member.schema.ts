import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { DiscussMemberRole } from '../enums/discuss.enums';

export type DiscussConversationMemberDocument =
  HydratedDocument<DiscussConversationMember>;

@Schema({ timestamps: true, collection: 'discuss_conversation_members' })
export class DiscussConversationMember {
  @Prop({ type: Types.ObjectId, ref: 'DiscussConversation', required: true })
  conversationId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(DiscussMemberRole),
    default: DiscussMemberRole.Member,
  })
  role!: DiscussMemberRole;

  @Prop({ type: Date, default: Date.now })
  joinedAt!: Date;

  @Prop({ type: Types.ObjectId, ref: 'DiscussMessage' })
  lastReadMessageId?: Types.ObjectId;

  @Prop({ type: Date })
  lastReadAt?: Date;

  @Prop({ type: Boolean, default: false })
  isMuted!: boolean;

  @Prop({ type: Boolean, default: false })
  isPinned?: boolean;

  @Prop({ type: Boolean, default: false })
  markedUnread?: boolean;

  @Prop({ type: Number, default: 0 })
  preferencesVersion?: number;

  @Prop({ type: Boolean, default: false })
  isArchived!: boolean;

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;
}

export const DiscussConversationMemberSchema = SchemaFactory.createForClass(
  DiscussConversationMember,
);

DiscussConversationMemberSchema.index(
  { conversationId: 1, userId: 1 },
  { unique: true },
);
DiscussConversationMemberSchema.index({
  userId: 1,
  isActive: 1,
  conversationId: 1,
});
