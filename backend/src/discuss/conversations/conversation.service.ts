import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Model, Types } from 'mongoose';
import { User } from '../../schemas/user.schema';
import { DiscussAuthorizationService } from '../authorization/discuss-authorization.service';
import { DiscussRateLimitService } from '../common/discuss-rate-limit.service';
import { MessageEncryptionService } from '../encryption/message-encryption.service';
import { DiscussGateway } from '../gateway/discuss.gateway';
import {
  DiscussConversationType,
  DiscussMemberRole,
} from '../enums/discuss.enums';
import type {
  DiscussConversationSummary,
  DiscussMemberSummary,
  DiscussUserSummary,
} from '../interfaces/discuss.types';
import {
  DiscussMessage,
  type DiscussMessageDocument,
} from '../messages/message.schema';
import { PresenceService } from '../presence/presence.service';
import {
  AddGroupMembersDto,
  ConversationPreferencesDto,
  CreateDirectConversationDto,
  CreateGroupConversationDto,
} from './dto/conversation.dto';
import {
  DiscussConversation,
  type DiscussConversationDocument,
} from './conversation.schema';
import {
  DiscussConversationMember,
  type DiscussConversationMemberDocument,
} from './conversation-member.schema';

type ConversationRecord = DiscussConversation & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
type MemberRecord = DiscussConversationMember & { _id: Types.ObjectId };
type MessageRecord = DiscussMessage & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
type UserRecord = User & { _id: Types.ObjectId; updatedAt?: Date };

@Injectable()
export class ConversationService {
  constructor(
    private readonly authz: DiscussAuthorizationService,
    private readonly encryption: MessageEncryptionService,
    private readonly rateLimit: DiscussRateLimitService,
    private readonly presence: PresenceService,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(DiscussConversation.name)
    private readonly conversationModel: Model<DiscussConversationDocument>,
    @InjectModel(DiscussConversationMember.name)
    private readonly memberModel: Model<DiscussConversationMemberDocument>,
    @InjectModel(DiscussMessage.name)
    private readonly messageModel: Model<DiscussMessageDocument>,
    @Inject(forwardRef(() => DiscussGateway))
    private readonly gateway: DiscussGateway,
  ) {}

  async listConversations(
    user: HydratedDocument<User>,
    rawCompanyId: string | undefined,
    query?: string,
  ): Promise<DiscussConversationSummary[]> {
    const companyId = await this.authz.resolveCompanyContext(
      user,
      rawCompanyId,
    );
    const memberships = await this.memberModel
      .find({ userId: user._id, isActive: true })
      .select('conversationId')
      .lean()
      .exec();
    if (!memberships.length) return [];
    const conversationIds = memberships.map(
      (membership) => membership.conversationId,
    );
    const conversations = (await this.conversationModel
      .find({
        _id: { $in: conversationIds },
        companyId: new Types.ObjectId(companyId),
        isActive: true,
      })
      .sort({ lastMessageAt: -1, updatedAt: -1, _id: -1 })
      .lean()
      .exec()) as unknown as ConversationRecord[];
    return this.buildSummaries(
      conversations,
      companyId,
      String(user._id),
      query,
    );
  }

  async getConversation(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
  ): Promise<DiscussConversationSummary> {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    const [summary] = await this.buildSummaries(
      [access.conversation as ConversationRecord],
      access.companyId,
      String(user._id),
    );
    if (!summary) throw new NotFoundException('Conversation not found.');
    return summary;
  }

  async unread(user: HydratedDocument<User>, rawCompanyId: string | undefined) {
    const conversations = await this.listConversations(user, rawCompanyId);
    return {
      total: conversations.reduce((sum, item) => sum + item.unreadCount, 0),
      conversations: conversations
        .filter((item) => item.unreadCount > 0)
        .map((item) => ({
          conversationId: item.id,
          unreadCount: item.unreadCount,
        })),
    };
  }

  async setPreferences(
    user: HydratedDocument<User>,
    conversationId: string,
    company: string | undefined,
    input: ConversationPreferencesDto,
  ) {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      company,
    );
    const changes = Object.fromEntries(
      (['isPinned', 'isMuted', 'markedUnread'] as const)
        .filter((key) => typeof input[key] === 'boolean')
        .map((key) => [key, input[key]]),
    );
    if (!Object.keys(changes).length)
      throw new BadRequestException(
        'Choose a conversation preference to update.',
      );
    const member = await this.memberModel
      .findOneAndUpdate(
        {
          _id: access.member._id,
          isActive: true,
          joinedAt: access.member.joinedAt,
        },
        { $set: changes, $inc: { preferencesVersion: 1 } },
        { new: true },
      )
      .lean()
      .exec();
    if (!member) throw new NotFoundException('Conversation not found.');
    const result = {
      conversationId: String(access.conversation._id),
      isPinned: Boolean(member.isPinned),
      isMuted: Boolean(member.isMuted),
      markedUnread: Boolean(member.markedUnread),
      preferencesVersion: member.preferencesVersion ?? 0,
    };
    this.gateway.emitToUsers(
      access.companyId,
      [String(user._id)],
      'discuss:conversation:preferences',
      result,
    );
    return result;
  }

  async createDirect(
    user: HydratedDocument<User>,
    rawCompanyId: string | undefined,
    dto: CreateDirectConversationDto,
  ): Promise<DiscussConversationSummary> {
    const companyId = await this.authz.resolveCompanyContext(
      user,
      rawCompanyId,
    );
    this.rateLimit.consume(String(user._id), 'conversation');
    const selfId = String(user._id);
    if (dto.participantId === selfId) {
      throw new BadRequestException(
        'Direct conversations require another user.',
      );
    }
    const [participant] = await this.authz.assertEligibleUsers(companyId, [
      dto.participantId,
    ]);
    if (!participant) {
      throw new BadRequestException('The selected user is unavailable.');
    }

    const sortedIds = [selfId, String(participant.objectId)].sort();
    const directKey = `direct:${companyId}:${sortedIds.join(':')}`;
    let created = false;
    try {
      const result = await this.conversationModel
        .updateOne(
          { directKey },
          {
            $setOnInsert: {
              type: DiscussConversationType.Direct,
              companyId: new Types.ObjectId(companyId),
              createdBy: user._id,
              directKey,
              isActive: true,
            },
          },
          { upsert: true },
        )
        .exec();
      created = result.upsertedCount === 1;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }

    const conversation = await this.conversationModel
      .findOne({ directKey })
      .lean()
      .exec();
    if (!conversation || !conversation.isActive) {
      throw new ConflictException(
        'The direct conversation could not be created.',
      );
    }
    if (conversation.type !== DiscussConversationType.Direct) {
      throw new ConflictException('The conversation type is inconsistent.');
    }

    const now = new Date();
    await this.memberModel.bulkWrite([
      {
        updateOne: {
          filter: { conversationId: conversation._id, userId: user._id },
          update: {
            $setOnInsert: {
              conversationId: conversation._id,
              userId: user._id,
              role: DiscussMemberRole.Member,
              joinedAt: now,
              isMuted: false,
              isPinned: false,
              markedUnread: false,
              isArchived: false,
              isActive: true,
            },
          },
          upsert: true,
        },
      },
      {
        updateOne: {
          filter: {
            conversationId: conversation._id,
            userId: participant.objectId,
          },
          update: {
            $setOnInsert: {
              conversationId: conversation._id,
              userId: participant.objectId,
              role: DiscussMemberRole.Member,
              joinedAt: now,
              isMuted: false,
              isArchived: false,
              isActive: true,
            },
          },
          upsert: true,
        },
      },
    ]);

    if (created) {
      this.gateway.notifyConversationChanged(
        companyId,
        [selfId, String(participant.objectId)],
        {
          conversationId: String(conversation._id),
          reason: 'created',
        },
      );
    }
    return this.getConversation(user, String(conversation._id), companyId);
  }

  async createGroup(
    user: HydratedDocument<User>,
    rawCompanyId: string | undefined,
    dto: CreateGroupConversationDto,
  ): Promise<DiscussConversationSummary> {
    const companyId = await this.authz.resolveCompanyContext(
      user,
      rawCompanyId,
    );
    this.rateLimit.consume(String(user._id), 'conversation');
    const selfId = String(user._id);
    const requestedIds = [...new Set(dto.memberIds)].filter(
      (memberId) => memberId !== selfId,
    );
    if (!requestedIds.length) {
      throw new BadRequestException(
        'Select at least one other eligible member for the group.',
      );
    }
    const eligible = await this.authz.assertEligibleUsers(
      companyId,
      requestedIds,
    );
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Enter a group name.');

    const conversation = await this.conversationModel.create({
      type: DiscussConversationType.Group,
      name,
      ...(dto.description?.trim()
        ? { description: dto.description.trim() }
        : {}),
      companyId: new Types.ObjectId(companyId),
      createdBy: user._id,
      isActive: true,
    });
    const joinedAt = new Date();
    try {
      await this.memberModel.insertMany([
        {
          conversationId: conversation._id,
          userId: user._id,
          role: DiscussMemberRole.Owner,
          joinedAt,
          isMuted: false,
          isArchived: false,
          isActive: true,
        },
        ...eligible.map((member) => ({
          conversationId: conversation._id,
          userId: member.objectId,
          role: DiscussMemberRole.Member,
          joinedAt,
          isMuted: false,
          isArchived: false,
          isActive: true,
        })),
      ]);
    } catch (error) {
      await this.conversationModel.deleteOne({ _id: conversation._id }).exec();
      throw error;
    }
    const memberIds = [selfId, ...eligible.map((member) => member.id)];
    this.gateway.notifyConversationChanged(companyId, memberIds, {
      conversationId: String(conversation._id),
      reason: 'created',
    });
    return this.getConversation(user, String(conversation._id), companyId);
  }

  async getMembers(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
  ): Promise<DiscussMemberSummary[]> {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    const members = await this.memberModel
      .find({ conversationId: access.conversation._id, isActive: true })
      .lean()
      .exec();
    return this.mapMembers(members);
  }

  async addMembers(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    dto: AddGroupMembersDto,
  ): Promise<DiscussMemberSummary[]> {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    this.authz.assertGroupManager(access);

    const existing = await this.memberModel
      .find({
        conversationId: access.conversation._id,
        isActive: true,
      })
      .select('userId')
      .lean()
      .exec();
    const activeIds = new Set(existing.map((member) => String(member.userId)));
    const newIds = [...new Set(dto.userIds)].filter((id) => !activeIds.has(id));
    if (!newIds.length)
      return this.getMembers(user, conversationId, rawCompanyId);
    const eligible = await this.authz.assertEligibleUsers(
      access.companyId,
      newIds,
    );
    const joinedAt = new Date();
    await this.memberModel.bulkWrite(
      eligible.map((member) => ({
        updateOne: {
          filter: {
            conversationId: access.conversation._id,
            userId: member.objectId,
          },
          update: {
            $set: {
              role: DiscussMemberRole.Member,
              joinedAt,
              isMuted: false,
              isPinned: false,
              markedUnread: false,
              isArchived: false,
              isActive: true,
            },
            $unset: { lastReadMessageId: 1, lastReadAt: 1 },
            $setOnInsert: {
              conversationId: access.conversation._id,
              userId: member.objectId,
            },
          },
          upsert: true,
        },
      })),
    );
    const remaining = await this.memberModel
      .find({ conversationId: access.conversation._id, isActive: true })
      .select('userId')
      .lean()
      .exec();
    this.gateway.notifyConversationChanged(
      access.companyId,
      remaining.map((member) => String(member.userId)),
      { conversationId: String(access.conversation._id), reason: 'members' },
    );
    return this.getMembers(user, conversationId, rawCompanyId);
  }

  async removeMember(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId: string | undefined,
    targetUserId: string,
  ): Promise<{ removed: true }> {
    const access = await this.authz.assertConversationAccess(
      user,
      conversationId,
      rawCompanyId,
    );
    this.authz.assertGroupManager(access);
    if (!Types.ObjectId.isValid(targetUserId)) {
      throw new BadRequestException('The member identifier is invalid.');
    }
    if (targetUserId === String(user._id)) {
      throw new BadRequestException(
        'You cannot remove yourself from the group.',
      );
    }
    const target = await this.memberModel
      .findOne({
        conversationId: access.conversation._id,
        userId: new Types.ObjectId(targetUserId),
        isActive: true,
      })
      .lean()
      .exec();
    if (!target) {
      throw new NotFoundException('Group member not found.');
    }
    if (target.role === DiscussMemberRole.Owner) {
      throw new BadRequestException('The group owner cannot be removed.');
    }
    if (
      access.member.role === DiscussMemberRole.Admin &&
      target.role !== DiscussMemberRole.Member
    ) {
      throw new BadRequestException('Admins can only remove ordinary members.');
    }
    await this.memberModel
      .updateOne(
        { _id: target._id, isActive: true },
        { $set: { isActive: false, isArchived: true } },
      )
      .exec();

    this.gateway.revokeConversationAccess(
      access.companyId,
      targetUserId,
      String(access.conversation._id),
    );
    const remaining = await this.memberModel
      .find({ conversationId: access.conversation._id, isActive: true })
      .select('userId')
      .lean()
      .exec();
    this.gateway.notifyConversationChanged(
      access.companyId,
      remaining.map((member) => String(member.userId)),
      { conversationId: String(access.conversation._id), reason: 'members' },
    );
    return { removed: true };
  }

  async activeMemberIds(conversationId: Types.ObjectId): Promise<string[]> {
    const members = await this.memberModel
      .find({ conversationId, isActive: true })
      .select('userId')
      .lean()
      .exec();
    return members.map((member) => String(member.userId));
  }

  async updateLastMessage(
    conversationId: Types.ObjectId,
    messageId: Types.ObjectId,
    createdAt: Date,
  ) {
    await this.conversationModel
      .updateOne(
        {
          _id: conversationId,
          $or: [
            { lastMessageAt: { $exists: false } },
            { lastMessageAt: { $lt: createdAt } },
            {
              lastMessageAt: createdAt,
              lastMessageId: { $lt: messageId },
            },
          ],
        },
        { $set: { lastMessageId: messageId, lastMessageAt: createdAt } },
      )
      .exec();
  }

  /** Decrypts a message record only after the caller has established access. */
  decrypt(record: MessageRecord): string {
    const ciphertext = record.encryptedContent;
    const iv = record.encryptionIv;
    const authTag = record.encryptionAuthTag;
    const keyVersion = record.encryptionKeyVersion;
    if (!ciphertext || !iv || !authTag || !keyVersion) {
      throw new Error('Encrypted message metadata is incomplete.');
    }
    return this.encryption.decrypt(
      { ciphertext, iv, authTag, keyVersion },
      this.encryption.buildAad(
        String(record._id),
        String(record.conversationId),
        String(record.senderId),
      ),
    );
  }

  private async buildSummaries(
    conversations: ConversationRecord[],
    companyId: string,
    currentUserId: string,
    query?: string,
  ): Promise<DiscussConversationSummary[]> {
    if (!conversations.length) return [];
    const conversationIds = conversations.map((item) => item._id);
    const [allMembers, userRows, lastMessages] = await Promise.all([
      this.memberModel
        .find({ conversationId: { $in: conversationIds }, isActive: true })
        .lean()
        .exec() as Promise<MemberRecord[]>,
      this.userModel
        .find({
          _id: {
            $in: (
              await this.memberModel
                .find({
                  conversationId: { $in: conversationIds },
                  isActive: true,
                })
                .select('userId')
                .lean()
                .exec()
            ).map((member) => member.userId),
          },
        })
        .select('name login jobTitle hasAvatar updatedAt')
        .lean()
        .exec() as Promise<UserRecord[]>,
      this.messageModel
        .find({
          _id: {
            $in: conversations
              .map((item) => item.lastMessageId)
              .filter((id): id is Types.ObjectId => Boolean(id)),
          },
        })
        .select(
          '+encryptedContent +encryptionIv +encryptionAuthTag +encryptionKeyVersion',
        )
        .lean()
        .exec() as unknown as Promise<MessageRecord[]>,
    ]);

    const usersById = new Map(userRows.map((row) => [String(row._id), row]));
    const membersByConversation = new Map<string, MemberRecord[]>();
    for (const member of allMembers) {
      const key = String(member.conversationId);
      const list = membersByConversation.get(key) ?? [];
      list.push(member);
      membersByConversation.set(key, list);
    }
    const lastMessagesById = new Map(
      lastMessages.map((message) => [String(message._id), message]),
    );
    const currentMemberByConversation = new Map(
      allMembers
        .filter((member) => String(member.userId) === currentUserId)
        .map((member) => [String(member.conversationId), member]),
    );

    const normalizedQuery = query?.trim().toLowerCase();
    const summaries: DiscussConversationSummary[] = [];
    for (const conversation of conversations) {
      const currentMember = currentMemberByConversation.get(
        String(conversation._id),
      );
      if (!currentMember) continue;
      const members = (
        membersByConversation.get(String(conversation._id)) ?? []
      ).map((member) =>
        this.toMemberSummary(member, usersById.get(String(member.userId))),
      );
      const otherMember =
        conversation.type === DiscussConversationType.Direct
          ? members.find((member) => member.id !== currentUserId)
          : undefined;
      const name =
        conversation.type === DiscussConversationType.Direct
          ? (otherMember?.name ?? 'Direct message')
          : (conversation.name ?? 'Private group');
      if (
        normalizedQuery &&
        !name.toLowerCase().includes(normalizedQuery) &&
        !(conversation.description ?? '')
          .toLowerCase()
          .includes(normalizedQuery)
      ) {
        continue;
      }

      const unreadCount = await this.countUnread(
        conversation._id,
        currentMember,
        currentUserId,
      );
      const lastMessageRecord = conversation.lastMessageId
        ? lastMessagesById.get(String(conversation.lastMessageId))
        : undefined;
      const lastMessageVisible =
        lastMessageRecord &&
        new Date(lastMessageRecord.createdAt).getTime() >=
          new Date(currentMember.joinedAt).getTime();
      const sender = lastMessageRecord
        ? usersById.get(String(lastMessageRecord.senderId))
        : undefined;
      const lastMessage = lastMessageVisible
        ? {
            id: String(lastMessageRecord._id),
            senderId: String(lastMessageRecord.senderId),
            senderName: sender?.name?.trim() || sender?.login || 'ERP user',
            preview: lastMessageRecord.isDeleted
              ? 'This message was deleted'
              : this.truncate(this.decrypt(lastMessageRecord), 160),
            createdAt: lastMessageRecord.createdAt,
          }
        : undefined;

      summaries.push({
        id: String(conversation._id),
        type: conversation.type,
        ...(conversation.type === DiscussConversationType.Group &&
        conversation.name
          ? { name }
          : {}),
        ...(conversation.description
          ? { description: conversation.description }
          : {}),
        companyId: String(conversation.companyId),
        createdBy: String(conversation.createdBy),
        ...(conversation.directKey
          ? { directKey: conversation.directKey }
          : {}),
        ...(lastMessage ? { lastMessage } : {}),
        ...(lastMessageVisible && conversation.lastMessageAt
          ? { lastMessageAt: conversation.lastMessageAt }
          : {}),
        members,
        unreadCount,
        ...(currentMember.isPinned ? { isPinned: true } : {}),
        ...(currentMember.isMuted ? { isMuted: true } : {}),
        ...(currentMember.markedUnread ? { markedUnread: true } : {}),
        ...(currentMember.preferencesVersion
          ? { preferencesVersion: currentMember.preferencesVersion }
          : {}),
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
      });
    }
    return summaries;
  }

  private async countUnread(
    conversationId: Types.ObjectId,
    member: MemberRecord,
    currentUserId: string,
  ) {
    const filter: Record<string, unknown> = {
      conversationId,
      senderId: { $ne: new Types.ObjectId(currentUserId) },
      createdAt: { $gte: new Date(member.joinedAt) },
    };
    if (member.lastReadMessageId) {
      filter._id = { $gt: member.lastReadMessageId };
    }
    return this.messageModel.countDocuments(filter).exec();
  }

  private async mapMembers(
    members: MemberRecord[],
  ): Promise<DiscussMemberSummary[]> {
    if (!members.length) return [];
    const users = (await this.userModel
      .find({ _id: { $in: members.map((member) => member.userId) } })
      .select('name login jobTitle hasAvatar updatedAt')
      .lean()
      .exec()) as UserRecord[];
    const usersById = new Map(users.map((user) => [String(user._id), user]));
    return members
      .map((member) =>
        this.toMemberSummary(member, usersById.get(String(member.userId))),
      )
      .sort((left, right) => {
        const rank = { owner: 0, admin: 1, member: 2 } as Record<
          string,
          number
        >;
        return (
          (rank[left.role] ?? 3) - (rank[right.role] ?? 3) ||
          left.name.localeCompare(right.name)
        );
      });
  }

  private toMemberSummary(
    member: MemberRecord,
    user?: UserRecord,
  ): DiscussMemberSummary {
    const userId = String(member.userId);
    const base: DiscussUserSummary = this.authz.toUserSummary({
      _id: member.userId,
      ...(user ?? {}),
    });
    return {
      ...base,
      role: member.role,
      joinedAt: member.joinedAt,
      ...(member.lastReadMessageId
        ? { lastReadMessageId: String(member.lastReadMessageId) }
        : {}),
      ...(member.lastReadAt ? { lastReadAt: member.lastReadAt } : {}),
      online: this.presence.isOnline(userId),
    };
  }

  private truncate(value: string, maxLength: number) {
    return value.length > maxLength
      ? `${value.slice(0, Math.max(0, maxLength - 1))}…`
      : value;
  }
}
