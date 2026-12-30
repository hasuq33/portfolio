import type { Request } from 'express';
import type { HydratedDocument } from 'mongoose';
import type { User } from '../../schemas/user.schema';

export interface DiscussRequest extends Request {
  user: HydratedDocument<User>;
}

export interface DiscussUserSummary {
  id: string;
  name: string;
  login: string;
  jobTitle?: string;
  hasAvatar: boolean;
  updatedAt?: Date;
  online?: boolean;
}

export interface DiscussMemberSummary extends DiscussUserSummary {
  role: string;
  joinedAt: Date;
  lastReadMessageId?: string;
  lastReadAt?: Date;
  online: boolean;
}

export interface DiscussReplyPreview {
  id: string;
  senderId?: string;
  senderName?: string;
  excerpt?: string;
  createdAt?: Date;
  unavailable?: boolean;
}

export interface DiscussMessageView {
  id: string;
  conversationId: string;
  clientMessageId: string;
  messageType: string;
  content: string;
  sender: DiscussUserSummary;
  replyTo?: DiscussReplyPreview | null;
  createdAt: Date;
  updatedAt: Date;
  revision?: number;
  editedAt?: Date;
  isDeleted?: boolean;
  deletedAt?: Date;
  starred?: boolean;
  reactions?: Array<{
    emoji: string;
    count: number;
    mine: boolean;
    participants: Array<{ id: string; name: string }>;
  }>;
}

export interface DiscussConversationSummary {
  id: string;
  type: 'direct' | 'group';
  name?: string;
  description?: string;
  companyId: string;
  createdBy: string;
  directKey?: string;
  lastMessage?: {
    id: string;
    senderId: string;
    senderName: string;
    preview: string;
    createdAt: Date;
  };
  lastMessageAt?: Date;
  members: DiscussMemberSummary[];
  unreadCount: number;
  isPinned?: boolean;
  isMuted?: boolean;
  markedUnread?: boolean;
  preferencesVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}
