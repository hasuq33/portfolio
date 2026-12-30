import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

export const DISCUSS_REACTIONS = ['👍', '❤️', '😂', '😮', '🎉', '👏'] as const;

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'discuss_message_reactions',
})
export class DiscussMessageReaction {
  @Prop({ type: Types.ObjectId, ref: 'DiscussMessage', required: true })
  messageId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, enum: [...DISCUSS_REACTIONS], required: true })
  emoji!: string;
}

export const DiscussMessageReactionSchema = SchemaFactory.createForClass(
  DiscussMessageReaction,
);
DiscussMessageReactionSchema.index(
  { messageId: 1, userId: 1, emoji: 1 },
  { unique: true },
);
