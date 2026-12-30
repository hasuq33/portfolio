import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Model, Types } from 'mongoose';
import { User } from '../../schemas/user.schema';
import {
  DiscussAuthorizationService,
  type ConversationAccess,
} from '../authorization/discuss-authorization.service';
import { DiscussRateLimitService } from '../common/discuss-rate-limit.service';
import { ConversationService } from '../conversations/conversation.service';
import {
  DiscussConversationMember,
  type DiscussConversationMemberDocument,
} from '../conversations/conversation-member.schema';
import { MessageEncryptionService } from '../encryption/message-encryption.service';
import {
  DISCUSS_DEFAULT_PAGE_SIZE,
  DISCUSS_MAX_MESSAGE_LENGTH,
  DISCUSS_MAX_PAGE_SIZE,
  DiscussMessageType,
} from '../enums/discuss.enums';
import { DiscussGateway } from '../gateway/discuss.gateway';
import type {
  DiscussMessageView,
  DiscussReplyPreview,
  DiscussUserSummary,
} from '../interfaces/discuss.types';
import {
  EditMessageDto,
  ListMessagesQueryDto,
  SendMessageDto,
  SetReactionDto,
} from './dto/message.dto';
import { DiscussMessage, type DiscussMessageDocument } from './message.schema';
import { DISCUSS_REACTIONS, DiscussMessageReaction } from './reaction.schema';
import { DiscussMessageStar } from './star.schema';

type MessageRecord = DiscussMessage & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
type MemberRecord = DiscussConversationMember & { _id: Types.ObjectId };
type UserRecord = Pick<User, 'name' | 'login' | 'jobTitle' | 'hasAvatar'> & {
  _id: Types.ObjectId;
  updatedAt?: Date;
};

interface Cursor {
  createdAt: string;
  id: string;
}

export interface SendMessageResult {
  message: DiscussMessageView;
  created: boolean;
}

@Injectable()
export class MessageService {
  constructor(
    private readonly authz: DiscussAuthorizationService,
    @Inject(forwardRef(() => ConversationService))
    private readonly conversations: ConversationService,
    private readonly encryption: MessageEncryptionService,
    private readonly rateLimit: DiscussRateLimitService,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(DiscussMessage.name)
    private readonly messageModel: Model<DiscussMessageDocument>,
    @InjectModel(DiscussConversationMember.name)
    private readonly memberModel: Model<DiscussConversationMemberDocument>,
    @InjectModel(DiscussMessageReaction.name)
    private readonly reactionModel: Model<DiscussMessageReaction>,
    @InjectModel(DiscussMessageStar.name)
    private readonly starModel: Model<DiscussMessageStar>,
    @Inject(forwardRef(() => DiscussGateway))
    private readonly gateway: DiscussGateway,
  ) {}

  async listMessages(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    query: ListMessagesQueryDto,
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    if (query.before && query.after) {
      throw new BadRequestException(
        'Use either before or after pagination, not both.',
      );
    }
    const limit = Math.min(
      Math.max(query.limit ?? DISCUSS_DEFAULT_PAGE_SIZE, 1),
      DISCUSS_MAX_PAGE_SIZE,
    );
    const base: Record<string, unknown> = {
      conversationId: access.conversation._id,
      createdAt: { $gte: new Date(access.member.joinedAt) },
    };

    let records: MessageRecord[];
    let hasMore: boolean;
    let nextCursor: string | null;

    if (query.after) {
      const cursor = this.decodeCursor(query.after);
      const rows = (await this.messageModel
        .find({
          ...base,
          $or: [
            { createdAt: { $gt: cursor.createdAt } },
            {
              createdAt: cursor.createdAt,
              _id: { $gt: cursor.id },
            },
          ],
        })
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .select(this.encryptionSelect())
        .lean()
        .exec()) as unknown as MessageRecord[];
      hasMore = rows.length > limit;
      records = rows.slice(0, limit);
      nextCursor =
        hasMore && records.length
          ? this.encodeCursor(records[records.length - 1])
          : null;
    } else {
      const filter: Record<string, unknown> = { ...base };
      if (query.before) {
        const cursor = this.decodeCursor(query.before);
        filter.$or = [
          { createdAt: { $lt: cursor.createdAt } },
          {
            createdAt: cursor.createdAt,
            _id: { $lt: cursor.id },
          },
        ];
      }
      const rows = (await this.messageModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .select(this.encryptionSelect())
        .lean()
        .exec()) as unknown as MessageRecord[];
      hasMore = rows.length > limit;
      records = rows.slice(0, limit).reverse();
      nextCursor =
        hasMore && records.length ? this.encodeCursor(records[0]) : null;
    }

    const messages = await this.serializeRecords(
      records,
      new Date(access.member.joinedAt),
      String(user._id),
    );
    return { messages, nextCursor, hasMore };
  }

  async listMessageContext(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    messageId: string,
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    if (!Types.ObjectId.isValid(messageId)) {
      throw new BadRequestException('The message identifier is invalid.');
    }
    const joinedAt = new Date(access.member.joinedAt);
    const base = {
      conversationId: access.conversation._id,
      createdAt: { $gte: joinedAt },
    };
    const target = (await this.messageModel
      .findOne({ ...base, _id: new Types.ObjectId(messageId) })
      .select('_id createdAt')
      .lean()
      .exec()) as { _id: Types.ObjectId; createdAt: Date } | null;
    if (!target) throw new NotFoundException('Message not found.');

    const WINDOW = 20;
    const select = this.encryptionSelect();
    const [olderRows, newerRows] = await Promise.all([
      this.messageModel
        .find({
          ...base,
          $or: [
            { createdAt: { $lt: target.createdAt } },
            { createdAt: target.createdAt, _id: { $lt: target._id } },
          ],
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(WINDOW + 1)
        .select(select)
        .lean()
        .exec() as unknown as Promise<MessageRecord[]>,
      this.messageModel
        .find({
          ...base,
          $or: [
            { createdAt: { $gt: target.createdAt } },
            { createdAt: target.createdAt, _id: { $gte: target._id } },
          ],
        })
        .sort({ createdAt: 1, _id: 1 })
        .limit(WINDOW + 1)
        .select(select)
        .lean()
        .exec() as unknown as Promise<MessageRecord[]>,
    ]);
    const hasMoreOlder = olderRows.length > WINDOW;
    const hasMoreNewer = newerRows.length > WINDOW;
    const older = olderRows.slice(0, WINDOW).reverse();
    const newer = newerRows.slice(0, WINDOW);
    const window = [...older, ...newer];
    const messages = await this.serializeRecords(
      window,
      joinedAt,
      String(user._id),
    );
    const nextCursor =
      hasMoreOlder && older.length ? this.encodeCursor(older[0]) : null;
    return {
      messages,
      nextCursor,
      hasMore: hasMoreOlder,
      hasNewer: hasMoreNewer,
      targetMessageId: messageId,
    };
  }

  async sendMessage(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    dto: SendMessageDto,
  ): Promise<SendMessageResult> {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    this.rateLimit.consume(String(user._id), 'message');
    this.validateMessageInput(dto);

    const existing = await this.findIdempotent(
      access.conversation._id,
      user._id,
      dto.clientMessageId,
    );
    if (existing) {
      if (existing.createdAt < access.member.joinedAt)
        throw new NotFoundException('Message not found.');
      const message = await this.serializeForJoinedAt(
        existing,
        new Date(access.member.joinedAt),
      );
      return { message, created: false };
    }

    let replyToMessageId: Types.ObjectId | undefined;
    if (dto.replyToMessageId) {
      if (!Types.ObjectId.isValid(dto.replyToMessageId)) {
        throw new BadRequestException('The reply target is invalid.');
      }
      replyToMessageId = new Types.ObjectId(dto.replyToMessageId);
      const original = (await this.messageModel
        .findOne({
          _id: replyToMessageId,
          conversationId: access.conversation._id,
        })
        .select('_id createdAt messageType isDeleted')
        .lean()
        .exec()) as {
        _id: Types.ObjectId;
        createdAt: Date;
        messageType: string;
        isDeleted?: boolean;
      } | null;
      if (
        !original ||
        original.isDeleted ||
        original.messageType !== (DiscussMessageType.Text as string) ||
        new Date(original.createdAt).getTime() <
          new Date(access.member.joinedAt).getTime()
      ) {
        throw new BadRequestException(
          'The message being replied to is unavailable.',
        );
      }
    }

    const messageId = new Types.ObjectId();
    const conversationObjectId = access.conversation._id;
    const encoded = this.encryption.encrypt(
      dto.content,
      this.encryption.buildAad(
        String(messageId),
        String(conversationObjectId),
        String(user._id),
      ),
    );

    let saved: MessageRecord;
    try {
      const document = await this.messageModel.create({
        _id: messageId,
        conversationId: conversationObjectId,
        senderId: user._id,
        clientMessageId: dto.clientMessageId,
        messageType: DiscussMessageType.Text,
        encryptedContent: encoded.ciphertext,
        encryptionIv: encoded.iv,
        encryptionAuthTag: encoded.authTag,
        encryptionKeyVersion: encoded.keyVersion,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      });
      saved = document.toObject() as unknown as MessageRecord;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const duplicate = await this.findIdempotent(
          conversationObjectId,
          user._id,
          dto.clientMessageId,
        );
        if (duplicate) {
          if (duplicate.createdAt < access.member.joinedAt)
            throw new NotFoundException('Message not found.');
          const message = await this.serializeForJoinedAt(
            duplicate,
            new Date(access.member.joinedAt),
          );
          return { message, created: false };
        }
      }
      throw error;
    }

    await this.conversations.updateLastMessage(
      conversationObjectId,
      saved._id,
      new Date(saved.createdAt),
    );
    this.gateway.clearTyping(String(conversationObjectId), String(user._id));

    const members = await this.activeMembers(conversationObjectId);
    const senderView = await this.serializeForJoinedAt(
      saved,
      new Date(access.member.joinedAt),
    );
    const payloads: Array<{ userId: string; message: DiscussMessageView }> = [];
    for (const member of members) {
      if (member.joinedAt > saved.createdAt) continue;
      const userId = String(member.userId);
      payloads.push({
        userId,
        message:
          userId === String(user._id)
            ? senderView
            : await this.serializeForJoinedAt(saved, new Date(member.joinedAt)),
      });
    }
    this.gateway.publishMessageCreated(access.companyId, payloads);
    return { message: senderView, created: true };
  }

  async snapshot(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    ids: string[],
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      company,
    );
    const records = (await this.messageModel
      .find({
        _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
        conversationId: access.conversation._id,
        createdAt: { $gte: access.member.joinedAt },
      })
      .select(this.encryptionSelect())
      .lean()
      .exec()) as unknown as MessageRecord[];
    return this.serializeRecords(
      records,
      access.member.joinedAt,
      String(user._id),
    );
  }

  async edit(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    messageId: string,
    dto: EditMessageDto,
  ) {
    const { access, record } = await this.interactionTarget(
      user,
      conversationId,
      company,
      messageId,
    );
    this.assertOwner(record, user);
    this.rateLimit.consume(String(user._id), 'message');
    const encoded = this.encryption.encrypt(
      dto.content,
      this.encryption.buildAad(
        String(record._id),
        String(record.conversationId),
        String(record.senderId),
      ),
    );
    const now = new Date();
    const changed = (await this.messageModel
      .findOneAndUpdate(
        {
          _id: record._id,
          senderId: user._id,
          isDeleted: { $ne: true },
          ...(dto.revision === 0
            ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] }
            : { revision: dto.revision }),
        },
        {
          $set: {
            encryptedContent: encoded.ciphertext,
            encryptionIv: encoded.iv,
            encryptionAuthTag: encoded.authTag,
            encryptionKeyVersion: encoded.keyVersion,
            editedAt: now,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .select(this.encryptionSelect())
      .lean()
      .exec()) as unknown as MessageRecord | null;
    if (!changed)
      throw new ConflictException(
        'This message has changed. Reopen the editor and try again.',
      );
    await this.publishInteraction(access, changed, 'discuss:message:updated');
    return this.serializeForJoinedAt(
      changed,
      access.member.joinedAt,
      String(user._id),
    );
  }

  async remove(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    messageId: string,
  ) {
    const { access, record } = await this.interactionTarget(
      user,
      conversationId,
      company,
      messageId,
      true,
    );
    this.assertOwner(record, user);
    if (record.isDeleted)
      return this.serializeForJoinedAt(record, access.member.joinedAt);
    const changed = (await this.messageModel
      .findOneAndUpdate(
        {
          _id: record._id,
          senderId: user._id,
          isDeleted: { $ne: true },
        },
        {
          $set: { isDeleted: true, deletedAt: new Date(), deletedBy: user._id },
          $unset: {
            encryptedContent: 1,
            encryptionIv: 1,
            encryptionAuthTag: 1,
            encryptionKeyVersion: 1,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .lean()
      .exec()) as unknown as MessageRecord | null;
    if (!changed)
      throw new ConflictException('This message has already changed.');
    await this.publishInteraction(access, changed, 'discuss:message:deleted');
    await Promise.all([
      this.reactionModel.deleteMany({ messageId: changed._id }).exec(),
      this.starModel.deleteMany({ messageId: changed._id }).exec(),
    ]);
    return this.serializeForJoinedAt(changed, access.member.joinedAt);
  }

  async setReaction(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    messageId: string,
    dto: SetReactionDto,
  ) {
    const { access, record } = await this.interactionTarget(
      user,
      conversationId,
      company,
      messageId,
    );
    this.rateLimit.consume(String(user._id), 'message');
    const key = { messageId: record._id, userId: user._id, emoji: dto.emoji };
    let changed = false;
    if (dto.active) {
      try {
        changed =
          (
            await this.reactionModel.updateOne(
              key,
              { $setOnInsert: key },
              { upsert: true },
            )
          ).upsertedCount === 1;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    } else {
      changed = (await this.reactionModel.deleteOne(key)).deletedCount === 1;
    }
    const [view] = await this.snapshot(user, conversationId, company, [
      messageId,
    ]);
    if (!view || view.isDeleted) {
      await this.reactionModel.deleteOne(key);
      throw new NotFoundException('Message not found.');
    }
    if (changed)
      await this.publishInteraction(
        access,
        record,
        dto.active ? 'discuss:reaction:added' : 'discuss:reaction:removed',
      );
    return view;
  }

  async setStar(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    messageId: string,
    active: boolean,
  ) {
    const { access, record } = await this.interactionTarget(
      user,
      conversationId,
      company,
      messageId,
    );
    const filter = { userId: user._id, messageId: record._id };
    let changed = false;
    if (active) {
      try {
        changed =
          (
            await this.starModel.updateOne(
              filter,
              {
                $setOnInsert: {
                  ...filter,
                  conversationId: access.conversation._id,
                  companyId: new Types.ObjectId(access.companyId),
                },
              },
              { upsert: true },
            )
          ).upsertedCount === 1;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    } else {
      changed = (await this.starModel.deleteOne(filter)).deletedCount === 1;
    }
    const [view] = await this.snapshot(user, conversationId, company, [
      messageId,
    ]);
    if (!view || view.isDeleted) {
      await this.starModel.deleteOne(filter);
      throw new NotFoundException('Message not found.');
    }
    if (changed)
      this.gateway.emitToUsers(
        access.companyId,
        [String(user._id)],
        'discuss:star:updated',
        {
          conversationId: String(access.conversation._id),
          messageId: String(record._id),
        },
      );
    return view;
  }

  async listStarred(
    user: HydratedDocument<User>,
    company: string | undefined,
    before?: string,
  ) {
    const companyId = new Types.ObjectId(
      await this.authz.resolveCompanyContext(user, company),
    );
    const limit = 25;
    const rows = await this.starModel.aggregate<{
      _id: Types.ObjectId;
      message: MessageRecord;
      membership: { joinedAt: Date };
      conversation: { name?: string };
    }>([
      {
        $match: {
          userId: user._id,
          companyId,
          ...(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}),
        },
      },
      { $sort: { _id: -1 } },
      {
        $lookup: {
          from: 'discuss_conversations',
          localField: 'conversationId',
          foreignField: '_id',
          pipeline: [
            { $match: { companyId, isActive: true } },
            { $project: { name: 1 } },
          ],
          as: 'conversation',
        },
      },
      { $unwind: '$conversation' },
      {
        $lookup: {
          from: 'discuss_conversation_members',
          localField: 'conversationId',
          foreignField: 'conversationId',
          pipeline: [
            { $match: { userId: user._id, isActive: true } },
            { $project: { joinedAt: 1 } },
          ],
          as: 'membership',
        },
      },
      { $unwind: '$membership' },
      {
        $lookup: {
          from: 'discuss_messages',
          localField: 'messageId',
          foreignField: '_id',
          pipeline: [
            {
              $match: {
                isDeleted: { $ne: true },
                messageType: DiscussMessageType.Text,
              },
            },
          ],
          as: 'message',
        },
      },
      { $unwind: '$message' },
      {
        $match: {
          $expr: {
            $and: [
              { $eq: ['$message.conversationId', '$conversationId'] },
              { $gte: ['$message.createdAt', '$membership.joinedAt'] },
            ],
          },
        },
      },
      { $limit: limit + 1 },
    ]);
    const slice = rows.slice(0, limit);
    // Only decrypt authorized, live originals; never persist a preview.
    const senderIds = [
      ...new Set(slice.map(({ message }) => String(message.senderId))),
    ];
    const users = await this.userModel
      .find({ _id: { $in: senderIds.map((id) => new Types.ObjectId(id)) } })
      .select('name login jobTitle hasAvatar updatedAt')
      .lean()
      .exec();
    const senders = new Map(users.map((item) => [String(item._id), item]));
    return {
      messages: slice.map(({ message, conversation }) => ({
        id: String(message._id),
        conversationId: String(message.conversationId),
        conversationName: conversation.name,
        sender: this.toUserSummary(
          senders.get(String(message.senderId)),
          String(message.senderId),
        ),
        createdAt: message.createdAt,
        preview: this.conversations
          .decrypt(message)
          .replace(/\s+/g, ' ')
          .slice(0, 200),
      })),
      nextCursor: rows.length > limit ? String(slice.at(-1)!._id) : null,
    };
  }

  private async interactionTarget(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    messageId: string,
    includeDeleted = false,
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      company,
    );
    if (!Types.ObjectId.isValid(messageId))
      throw new BadRequestException('The message identifier is invalid.');
    const record = (await this.messageModel
      .findOne({
        _id: new Types.ObjectId(messageId),
        conversationId: access.conversation._id,
        createdAt: { $gte: access.member.joinedAt },
        messageType: DiscussMessageType.Text,
        ...(includeDeleted ? {} : { isDeleted: { $ne: true } }),
      })
      .lean()
      .exec()) as unknown as MessageRecord | null;
    if (!record) throw new NotFoundException('Message not found.');
    return { access, record };
  }

  private assertOwner(record: MessageRecord, user: HydratedDocument<User>) {
    if (!record.senderId.equals(user._id))
      throw new ForbiddenException('You can only change messages you sent.');
  }

  private async publishInteraction(
    access: ConversationAccess,
    record: MessageRecord,
    event: string,
  ) {
    const members = await this.activeMembers(record.conversationId);
    this.gateway.emitToUsers(
      access.companyId,
      members
        .filter((member) => member.joinedAt <= record.createdAt)
        .map((member) => String(member.userId)),
      event,
      {
        conversationId: String(record.conversationId),
        messageId: String(record._id),
      },
    );
  }

  async markRead(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    messageId: string,
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    if (!Types.ObjectId.isValid(messageId)) {
      throw new BadRequestException('The message identifier is invalid.');
    }
    const target = await this.messageModel
      .findOne({
        _id: new Types.ObjectId(messageId),
        conversationId: access.conversation._id,
        createdAt: { $gte: new Date(access.member.joinedAt) },
      })
      .select('_id')
      .lean()
      .exec();
    if (!target) throw new NotFoundException('Message not found.');

    const readAt = new Date();
    const update = await this.memberModel
      .updateOne(
        {
          _id: access.member._id,
          isActive: true,
          $or: [
            { lastReadMessageId: { $exists: false } },
            { lastReadMessageId: { $lt: target._id } },
          ],
        },
        { $set: { lastReadMessageId: target._id, lastReadAt: readAt } },
      )
      .exec();

    const member = await this.memberModel
      .findById(access.member._id)
      .lean()
      .exec();
    const lastReadMessageId = member?.lastReadMessageId
      ? String(member.lastReadMessageId)
      : undefined;
    const lastReadAt = member?.lastReadAt ?? undefined;
    const unreadCount = await this.messageModel
      .countDocuments({
        conversationId: access.conversation._id,
        senderId: { $ne: user._id },
        createdAt: { $gte: new Date(access.member.joinedAt) },
        ...(lastReadMessageId
          ? { _id: { $gt: new Types.ObjectId(lastReadMessageId) } }
          : {}),
      })
      .exec();

    if (update.modifiedCount === 1) {
      const memberIds = await this.conversations.activeMemberIds(
        access.conversation._id,
      );
      this.gateway.emitToUsers(
        access.companyId,
        memberIds,
        'discuss:message:read',
        {
          conversationId: String(access.conversation._id),
          userId: String(user._id),
          lastReadMessageId,
          lastReadAt,
        },
      );
      this.gateway.emitToUsers(
        access.companyId,
        [String(user._id)],
        'discuss:unread:updated',
        {
          conversationId: String(access.conversation._id),
          unreadCount,
        },
      );
    }

    return {
      conversationId: String(access.conversation._id),
      userId: String(user._id),
      lastReadMessageId,
      lastReadAt,
      unreadCount,
    };
  }

  private validateMessageInput(dto: SendMessageDto) {
    if (
      typeof dto.content !== 'string' ||
      !dto.content.trim() ||
      dto.content.length > DISCUSS_MAX_MESSAGE_LENGTH
    ) {
      throw new BadRequestException(
        `Messages must contain between 1 and ${DISCUSS_MAX_MESSAGE_LENGTH} characters.`,
      );
    }
    if (
      typeof dto.clientMessageId !== 'string' ||
      !/^[A-Za-z0-9_-]{8,100}$/.test(dto.clientMessageId)
    ) {
      throw new BadRequestException('The message identifier is invalid.');
    }
  }

  private findIdempotent(
    conversationId: Types.ObjectId,
    senderId: Types.ObjectId,
    clientMessageId: string,
  ) {
    return this.messageModel
      .findOne({ conversationId, senderId, clientMessageId })
      .select(this.encryptionSelect())
      .lean()
      .exec() as unknown as Promise<MessageRecord | null>;
  }

  private async activeMembers(
    conversationId: Types.ObjectId,
  ): Promise<MemberRecord[]> {
    return await this.memberModel
      .find({ conversationId, isActive: true })
      .lean()
      .exec();
  }

  private encryptionSelect() {
    return '+encryptedContent +encryptionIv +encryptionAuthTag +encryptionKeyVersion';
  }

  private async serializeForJoinedAt(
    record: MessageRecord,
    joinedAt: Date,
    viewerId?: string,
  ): Promise<DiscussMessageView> {
    const [view] = await this.serializeRecords([record], joinedAt, viewerId);
    if (!view) {
      throw new InternalServerErrorException('Message could not be loaded.');
    }
    return view;
  }

  private async serializeRecords(
    records: MessageRecord[],
    joinedAt: Date,
    viewerId?: string,
  ): Promise<DiscussMessageView[]> {
    if (!records.length) return [];
    const senderIds = [
      ...new Set(records.map((record) => String(record.senderId))),
    ].map((id) => new Types.ObjectId(id));
    const replyIds = records
      .map((record) => record.replyToMessageId)
      .filter((id): id is Types.ObjectId => Boolean(id));
    const [senders, replies, reactions, stars] = await Promise.all([
      this.userModel
        .find({ _id: { $in: senderIds } })
        .select('name login jobTitle hasAvatar updatedAt')
        .lean()
        .exec() as Promise<UserRecord[]>,
      replyIds.length
        ? (this.messageModel
            .find({
              _id: { $in: replyIds },
              conversationId: records[0].conversationId,
            })
            .select(this.encryptionSelect())
            .lean()
            .exec() as unknown as Promise<MessageRecord[]>)
        : Promise.resolve([] as MessageRecord[]),
      viewerId ? this.reactionSummaries(records, viewerId) : undefined,
      viewerId
        ? this.starModel
            .find({
              userId: new Types.ObjectId(viewerId),
              messageId: {
                $in: records
                  .filter((record) => !record.isDeleted)
                  .map((record) => record._id),
              },
            })
            .select('messageId')
            .lean()
            .exec()
        : undefined,
    ]);
    const starred =
      stars && new Set(stars.map(({ messageId }) => String(messageId)));
    const replySenderIds = replies.map((reply) => reply.senderId);
    const replySenders = replySenderIds.length
      ? ((await this.userModel
          .find({ _id: { $in: replySenderIds } })
          .select('name login jobTitle hasAvatar updatedAt')
          .lean()
          .exec()) as UserRecord[])
      : [];
    const usersById = new Map(
      [...senders, ...replySenders].map((user) => [String(user._id), user]),
    );
    const repliesById = new Map(
      replies.map((reply) => [String(reply._id), reply]),
    );
    const joinedAtMs = joinedAt.getTime();

    return records.map((record) => {
      const sender = this.toUserSummary(
        usersById.get(String(record.senderId)),
        String(record.senderId),
      );
      const content = record.isDeleted
        ? ''
        : this.conversations.decrypt(record);
      let replyTo: DiscussReplyPreview | undefined;
      if (!record.isDeleted && record.replyToMessageId) {
        const original = repliesById.get(String(record.replyToMessageId));
        replyTo = this.buildReplyPreview(
          String(record.replyToMessageId),
          original,
          usersById,
          joinedAtMs,
        );
      }
      return {
        id: String(record._id),
        conversationId: String(record.conversationId),
        clientMessageId: record.clientMessageId,
        messageType: record.messageType,
        content,
        sender,
        ...(replyTo ? { replyTo } : {}),
        createdAt: new Date(record.createdAt),
        updatedAt: new Date(record.updatedAt),
        ...(record.revision ? { revision: record.revision } : {}),
        ...(record.editedAt ? { editedAt: record.editedAt } : {}),
        ...(record.isDeleted
          ? { isDeleted: true, deletedAt: record.deletedAt }
          : {}),
        ...(reactions
          ? { reactions: reactions.get(String(record._id)) ?? [] }
          : {}),
        ...(starred ? { starred: starred.has(String(record._id)) } : {}),
      };
    });
  }

  private async reactionSummaries(records: MessageRecord[], viewerId: string) {
    type Summaries = NonNullable<DiscussMessageView['reactions']>;
    const result = new Map<string, Summaries>();
    const visible = new Map(
      records
        .filter((record) => !record.isDeleted)
        .map((record) => [String(record._id), record]),
    );
    if (!visible.size) return result;
    const reactions = await this.reactionModel
      .find({
        messageId: { $in: [...visible.values()].map((record) => record._id) },
      })
      .select('messageId userId emoji')
      .lean()
      .exec();
    if (!reactions.length) return result;
    const userIds = [
      ...new Set(reactions.map((reaction) => String(reaction.userId))),
    ];
    const [members, users] = await Promise.all([
      this.activeMembers(records[0].conversationId),
      this.userModel
        .find({ _id: { $in: userIds.map((id) => new Types.ObjectId(id)) } })
        .select('name login')
        .lean()
        .exec(),
    ]);
    const joinedAt = new Map(
      members.map((member) => [String(member.userId), member.joinedAt]),
    );
    const names = new Map(
      users.map((user) => [
        String(user._id),
        user.name?.trim() || user.login || 'ERP user',
      ]),
    );
    for (const reaction of reactions) {
      const id = String(reaction.messageId);
      const userId = String(reaction.userId);
      const joined = joinedAt.get(userId);
      if (!joined || joined > visible.get(id)!.createdAt) continue;
      let items = result.get(id);
      if (!items) result.set(id, (items = []));
      let item = items.find((entry) => entry.emoji === reaction.emoji);
      if (!item)
        items.push(
          (item = {
            emoji: reaction.emoji,
            count: 0,
            mine: false,
            participants: [],
          }),
        );
      item.count += 1;
      if (userId === viewerId) item.mine = true;
      if (item.participants.length < 20)
        item.participants.push({
          id: userId,
          name: names.get(userId) ?? 'ERP user',
        });
    }
    for (const items of result.values())
      items.sort((a, b) => {
        const order: readonly string[] = DISCUSS_REACTIONS;
        return order.indexOf(a.emoji) - order.indexOf(b.emoji);
      });
    return result;
  }

  private buildReplyPreview(
    replyId: string,
    original: MessageRecord | undefined,
    usersById: Map<string, UserRecord>,
    joinedAtMs: number,
  ): DiscussReplyPreview {
    if (
      !original ||
      original.isDeleted ||
      new Date(original.createdAt).getTime() < joinedAtMs ||
      original.messageType !== DiscussMessageType.Text
    ) {
      return { id: replyId, unavailable: true };
    }
    const sender = usersById.get(String(original.senderId));
    const content = this.conversations.decrypt(original);
    return {
      id: replyId,
      senderId: String(original.senderId),
      senderName: sender?.name?.trim() || sender?.login || 'ERP user',
      excerpt: content.length > 200 ? `${content.slice(0, 199)}…` : content,
      createdAt: new Date(original.createdAt),
    };
  }

  private toUserSummary(
    user: UserRecord | undefined,
    fallbackId: string,
  ): DiscussUserSummary {
    if (!user) {
      return {
        id: fallbackId,
        name: 'ERP user',
        login: '',
        hasAvatar: false,
      };
    }
    return this.authz.toUserSummary(user);
  }

  private encodeCursor(record: { createdAt: Date; _id: Types.ObjectId }) {
    const cursor: Cursor = {
      createdAt: new Date(record.createdAt).toISOString(),
      id: String(record._id),
    };
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  }

  private decodeCursor(raw: string): { createdAt: Date; id: Types.ObjectId } {
    try {
      const parsed = JSON.parse(
        Buffer.from(raw, 'base64url').toString('utf8'),
      ) as Partial<Cursor>;
      if (
        typeof parsed.createdAt !== 'string' ||
        typeof parsed.id !== 'string' ||
        !Types.ObjectId.isValid(parsed.id)
      ) {
        throw new Error('Bad cursor.');
      }
      const createdAt = new Date(parsed.createdAt);
      if (Number.isNaN(createdAt.getTime())) throw new Error('Bad cursor.');
      return { createdAt, id: new Types.ObjectId(parsed.id) };
    } catch {
      throw new BadRequestException('The pagination cursor is invalid.');
    }
  }
}
