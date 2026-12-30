import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Model, Types } from 'mongoose';
import { AccessService } from '../../access/access.service';
import { Company } from '../../schemas/company.schema';
import { Group } from '../../schemas/groups.schema';
import { User } from '../../schemas/user.schema';
import {
  DiscussConversation,
  type DiscussConversationDocument,
} from '../conversations/conversation.schema';
import {
  DiscussConversationMember,
  type DiscussConversationMemberDocument,
} from '../conversations/conversation-member.schema';
import { DiscussConversationType } from '../enums/discuss.enums';
import { PresenceService } from '../presence/presence.service';
import type {
  DiscussRequest,
  DiscussUserSummary,
} from '../interfaces/discuss.types';

export interface ConversationAccess {
  conversation: DiscussConversation & { _id: Types.ObjectId };
  member: DiscussConversationMember & { _id: Types.ObjectId };
  companyId: string;
}

export function companyIdFromRequest(request: DiscussRequest) {
  const raw = request.headers['x-company-id'];
  return Array.isArray(raw) ? raw[0] : raw;
}

@Injectable()
export class DiscussAuthorizationService {
  constructor(
    private readonly accessService: AccessService,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(Group.name) private readonly groupModel: Model<Group>,
    @InjectModel(Company.name) private readonly companyModel: Model<Company>,
    @InjectModel(DiscussConversation.name)
    private readonly conversationModel: Model<DiscussConversationDocument>,
    @InjectModel(DiscussConversationMember.name)
    private readonly memberModel: Model<DiscussConversationMemberDocument>,
    private readonly presence: PresenceService,
  ) {}

  /**
   * Resolves the active company and verifies the existing ERP access model:
   * active internal user, authorized company, and the `chat` menu permission
   * from an active access group scoped to that company.
   */
  async resolveCompanyContext(
    user: HydratedDocument<User>,
    rawCompanyId?: string,
  ): Promise<string> {
    if (!user || user.status === 'inactive') {
      throw new ForbiddenException('An active ERP account is required.');
    }
    if (user.accountType === 'portal') {
      throw new ForbiddenException('Portal users cannot access Discuss.');
    }

    const inferred =
      user.companyIds?.length === 1 ? String(user.companyIds[0]) : undefined;
    const companyId = rawCompanyId?.trim() || inferred;
    if (!companyId) {
      throw new BadRequestException('Select an active company to use Discuss.');
    }
    if (!Types.ObjectId.isValid(companyId)) {
      throw new BadRequestException('The selected company is invalid.');
    }
    const normalized = new Types.ObjectId(companyId).toHexString();
    const access = await this.accessService.resolveUserAccess(user, normalized);
    if (!access.menuItemIds.includes('chat')) {
      throw new ForbiddenException(
        'You do not have Discuss access in the selected company.',
      );
    }
    return normalized;
  }

  /**
   * Companies where the user has the Discuss (`chat`) menu permission through
   * an active group, scoped by normal company membership rules.
   */
  async availableCompanies(user: HydratedDocument<User>) {
    if (!user || user.status === 'inactive' || user.accountType === 'portal') {
      return { available: false, companies: [], defaultCompanyId: null };
    }
    const groups = await this.groupModel
      .find({
        _id: { $in: user.groupIds ?? [] },
        active: true,
        menuItemIds: 'chat',
      })
      .select('companyIds')
      .lean()
      .exec();
    const membership = new Set((user.companyIds ?? []).map(String));
    const allowedCompanyIds = new Set<string>();
    for (const group of groups) {
      for (const companyId of group.companyIds ?? []) {
        const id = String(companyId);
        if (user.allowedToAllCompanies || membership.has(id)) {
          allowedCompanyIds.add(id);
        }
      }
    }
    if (!allowedCompanyIds.size) {
      return { available: false, companies: [], defaultCompanyId: null };
    }
    const companies = await this.companyModel
      .find({
        _id: {
          $in: [...allowedCompanyIds].map((id) => new Types.ObjectId(id)),
        },
        active: true,
      })
      .select('name code')
      .sort({ name: 1, _id: 1 })
      .lean()
      .exec();
    const result = companies.map((company) => ({
      id: String(company._id),
      name: company.name,
      code: company.code,
    }));
    return {
      available: result.length > 0,
      companies: result,
      defaultCompanyId: result.length === 1 ? result[0].id : null,
    };
  }

  async assertConversationAccess(
    user: HydratedDocument<User>,
    conversationId: string,
    rawCompanyId?: string,
  ): Promise<ConversationAccess> {
    const companyId = await this.resolveCompanyContext(user, rawCompanyId);
    if (!Types.ObjectId.isValid(conversationId)) {
      throw new BadRequestException('The conversation identifier is invalid.');
    }
    const conversation = await this.conversationModel
      .findOne({
        _id: new Types.ObjectId(conversationId),
        companyId: new Types.ObjectId(companyId),
        isActive: true,
      })
      .lean()
      .exec();
    if (!conversation) {
      throw new NotFoundException('Conversation not found.');
    }
    const member = await this.memberModel
      .findOne({
        conversationId: conversation._id,
        userId: user._id,
        isActive: true,
      })
      .lean()
      .exec();
    if (!member) {
      throw new NotFoundException('Conversation not found.');
    }
    return { conversation, member, companyId };
  }

  assertGroupManager(access: ConversationAccess) {
    const role = access.member.role as string;
    if (
      (access.conversation.type as string) !==
        (DiscussConversationType.Group as string) ||
      (role !== 'owner' && role !== 'admin')
    ) {
      throw new ForbiddenException(
        'Only a group owner or admin can manage group membership.',
      );
    }
  }

  async findEligibleUsers(
    user: HydratedDocument<User>,
    rawCompanyId: string | undefined,
    query?: string,
  ): Promise<DiscussUserSummary[]> {
    const companyId = await this.resolveCompanyContext(user, rawCompanyId);
    const groupIds = await this.chatGroupIds(companyId);
    if (!groupIds.length) return [];

    const companyObjectId = new Types.ObjectId(companyId);
    const normalizedQuery = query?.trim().slice(0, 80);
    const conditions: Record<string, unknown>[] = [
      {
        $or: [{ allowedToAllCompanies: true }, { companyIds: companyObjectId }],
      },
    ];
    if (normalizedQuery) {
      const escaped = normalizedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'i');
      conditions.push({
        $or: [{ name: pattern }, { login: pattern }, { jobTitle: pattern }],
      });
    }

    const users = await this.userModel
      .find({
        _id: { $ne: user._id },
        status: 'active',
        accountType: { $ne: 'portal' },
        groupIds: { $in: groupIds },
        $and: conditions,
      })
      .select('name login jobTitle hasAvatar updatedAt')
      .sort({ name: 1, _id: 1 })
      .limit(25)
      .lean()
      .exec();

    return users.map((candidate) => ({
      ...this.toUserSummary(candidate),
      online: this.presence.isOnline(String(candidate._id)),
    }));
  }

  async assertEligibleUsers(
    companyId: string,
    userIds: string[],
  ): Promise<Array<DiscussUserSummary & { objectId: Types.ObjectId }>> {
    const uniqueIds = [...new Set(userIds)];
    if (!uniqueIds.length) return [];
    if (uniqueIds.some((id) => !Types.ObjectId.isValid(id))) {
      throw new BadRequestException(
        'One or more selected users are not eligible for Discuss in this company.',
      );
    }
    const objectIds = uniqueIds.map((id) => new Types.ObjectId(id));
    const groupIds = await this.chatGroupIds(companyId);
    if (!groupIds.length) {
      throw new BadRequestException(
        'One or more selected users are not eligible for Discuss in this company.',
      );
    }
    const users = await this.userModel
      .find({
        _id: { $in: objectIds },
        status: 'active',
        accountType: { $ne: 'portal' },
        groupIds: { $in: groupIds },
        $or: [
          { allowedToAllCompanies: true },
          { companyIds: new Types.ObjectId(companyId) },
        ],
      })
      .select('name login jobTitle hasAvatar updatedAt')
      .lean()
      .exec();

    if (users.length !== objectIds.length) {
      throw new BadRequestException(
        'One or more selected users are not eligible for Discuss in this company.',
      );
    }
    return users.map((candidate) => ({
      ...this.toUserSummary(candidate),
      objectId: candidate._id,
    }));
  }

  async peersOf(userId: string, companyId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(companyId)) {
      return [];
    }
    const memberships = await this.memberModel
      .find({ userId: new Types.ObjectId(userId), isActive: true })
      .select('conversationId')
      .lean()
      .exec();
    if (!memberships.length) return [];
    const conversations = await this.conversationModel
      .find({
        _id: { $in: memberships.map((item) => item.conversationId) },
        companyId: new Types.ObjectId(companyId),
        isActive: true,
      })
      .select('_id')
      .lean()
      .exec();
    if (!conversations.length) return [];
    const peers = await this.memberModel
      .find({
        conversationId: { $in: conversations.map((item) => item._id) },
        userId: { $ne: new Types.ObjectId(userId) },
        isActive: true,
      })
      .distinct('userId')
      .exec();
    return peers.map((peerId) => String(peerId));
  }

  toUserSummary(candidate: {
    _id: unknown;
    name?: string;
    login?: string;
    jobTitle?: string;
    hasAvatar?: boolean;
    updatedAt?: Date;
  }): DiscussUserSummary {
    return {
      id: String(candidate._id),
      name: candidate.name?.trim() || candidate.login || 'ERP user',
      login: candidate.login ?? '',
      ...(candidate.jobTitle ? { jobTitle: candidate.jobTitle } : {}),
      hasAvatar: Boolean(candidate.hasAvatar),
      ...(candidate.updatedAt ? { updatedAt: candidate.updatedAt } : {}),
    };
  }

  private async chatGroupIds(companyId: string): Promise<Types.ObjectId[]> {
    const groups = await this.groupModel
      .find({
        active: true,
        companyIds: new Types.ObjectId(companyId),
        menuItemIds: 'chat',
      })
      .select('_id')
      .lean()
      .exec();
    // All active groups granting Discuss access in this company define the
    // eligible member pool for that company.
    return groups.map((group) => group._id);
  }
}
