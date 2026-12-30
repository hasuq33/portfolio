import { apiFetch } from "@/lib/orm_service";

export class DiscussApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "DiscussApiError";
  }
}

export interface DiscussCompany {
  id: string;
  name: string;
  code: string;
}

export interface DiscussContextInfo {
  available: boolean;
  companies: DiscussCompany[];
  defaultCompanyId: string | null;
}

export interface DiscussUser {
  id: string;
  name: string;
  login: string;
  jobTitle?: string;
  hasAvatar: boolean;
  updatedAt?: string;
  online?: boolean;
}

export interface DiscussMember extends DiscussUser {
  role: "owner" | "admin" | "member";
  joinedAt: string;
  lastReadMessageId?: string;
  lastReadAt?: string;
  online: boolean;
}

export interface DiscussReplyPreview {
  id: string;
  senderId?: string;
  senderName?: string;
  excerpt?: string;
  createdAt?: string;
  unavailable?: boolean;
}

export interface DiscussMessage {
  id: string;
  conversationId: string;
  clientMessageId: string;
  messageType: "text" | "system" | string;
  content: string;
  sender: DiscussUser;
  replyTo?: DiscussReplyPreview | null;
  createdAt: string;
  updatedAt: string;
  revision?: number;
  editedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  starred?: boolean;
  reactions?: Array<{
    emoji: string;
    count: number;
    mine: boolean;
    participants: Array<{ id: string; name: string }>;
  }>;
}

export interface DiscussConversation {
  id: string;
  type: "direct" | "group";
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
    createdAt: string;
  };
  lastMessageAt?: string;
  members: DiscussMember[];
  unreadCount: number;
  isPinned?: boolean;
  isMuted?: boolean;
  markedUnread?: boolean;
  preferencesVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscussPreferences {
  conversationId: string;
  isPinned: boolean;
  isMuted: boolean;
  markedUnread: boolean;
  preferencesVersion: number;
}

export interface StarredMessage {
  id: string;
  conversationId: string;
  conversationName?: string;
  sender: DiscussUser;
  createdAt: string;
  preview: string;
}

export interface DiscussMessagesPage {
  messages: DiscussMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface DiscussMessageContextPage extends DiscussMessagesPage {
  hasNewer: boolean;
  targetMessageId: string;
}

export interface DiscussUnreadSummary {
  total: number;
  conversations: Array<{ conversationId: string; unreadCount: number }>;
}

export interface DiscussReadResult {
  conversationId: string;
  userId: string;
  lastReadMessageId?: string;
  lastReadAt?: string;
  unreadCount: number;
}

export interface DiscussSendResult {
  message: DiscussMessage;
  created: boolean;
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  companyId?: string;
};

async function discussFetch<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const hasBody = options.body !== undefined;
  const response = await apiFetch({
    url: path,
    method: options.method ?? "GET",
    payload: hasBody ? JSON.stringify(options.body) : undefined,
    headers: {
      Accept: "application/json",
      ...(hasBody && { "Content-Type": "application/json" }),
      ...(options.companyId && { "X-Company-Id": options.companyId }),
    },
    suppressGlobalError: true,
  });
  if (!response) {
    throw new DiscussApiError(
      "The server is unavailable. Please try again.",
      0,
    );
  }
  const data = (await response.json().catch(() => null)) as
    | (T & { message?: string | string[]; error?: string })
    | null;
  if (!response.ok) {
    const rawMessage = data?.message;
    const message = Array.isArray(rawMessage)
      ? rawMessage.join(" ")
      : typeof rawMessage === "string" && rawMessage.trim()
        ? rawMessage
        : "The Discuss request could not be completed.";
    throw new DiscussApiError(message, response.status);
  }
  return data as T;
}

export function getDiscussContext() {
  return discussFetch<DiscussContextInfo>("/discuss/context");
}

function messagePath(conversationId: string, messageId?: string) {
  const base = `/discuss/conversations/${encodeURIComponent(conversationId)}/messages`;
  return messageId ? `${base}/${encodeURIComponent(messageId)}` : base;
}

export function snapshotDiscussMessages(companyId: string, conversationId: string, ids: string[]) {
  return discussFetch<DiscussMessage[]>(`${messagePath(conversationId)}/snapshot`, {
    companyId, method: "POST", body: { ids },
  });
}

export function editDiscussMessage(companyId: string, conversationId: string, messageId: string, content: string, revision: number) {
  return discussFetch<DiscussMessage>(messagePath(conversationId, messageId), {
    companyId, method: "PATCH", body: { content, revision },
  });
}

export function deleteDiscussMessage(companyId: string, conversationId: string, messageId: string) {
  return discussFetch<DiscussMessage>(messagePath(conversationId, messageId), { companyId, method: "DELETE" });
}

export function setDiscussReaction(companyId: string, conversationId: string, messageId: string, emoji: string, active: boolean) {
  return discussFetch<DiscussMessage>(`${messagePath(conversationId, messageId)}/reaction`, {
    companyId, method: "POST", body: { emoji, active },
  });
}

export function setDiscussStar(companyId: string, conversationId: string, messageId: string, active: boolean) {
  return discussFetch<DiscussMessage>(`${messagePath(conversationId, messageId)}/star`, {
    companyId, method: "POST", body: { active },
  });
}

export function getStarredDiscussMessages(companyId: string, before?: string) {
  return discussFetch<{ messages: StarredMessage[]; nextCursor: string | null }>(
    `/discuss/starred${before ? `?before=${encodeURIComponent(before)}` : ""}`, { companyId },
  );
}

export function setDiscussPreferences(companyId: string, id: string, changes: Partial<Pick<DiscussPreferences, "isPinned" | "isMuted" | "markedUnread">>) {
  return discussFetch<DiscussPreferences>(`/discuss/conversations/${encodeURIComponent(id)}/preferences`, {
    companyId, method: "PATCH", body: changes,
  });
}

export function getDiscussConversations(companyId: string) {
  return discussFetch<DiscussConversation[]>("/discuss/conversations", {
    companyId,
  });
}

export function getDiscussConversation(
  companyId: string,
  conversationId: string,
) {
  return discussFetch<DiscussConversation>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}`,
    { companyId },
  );
}

export function createDirectConversation(
  companyId: string,
  participantId: string,
) {
  return discussFetch<DiscussConversation>("/discuss/conversations/direct", {
    method: "POST",
    companyId,
    body: { participantId },
  });
}

export function createGroupConversation(
  companyId: string,
  input: { name: string; description?: string; memberIds: string[] },
) {
  return discussFetch<DiscussConversation>("/discuss/conversations/group", {
    method: "POST",
    companyId,
    body: input,
  });
}

export function getDiscussConversationMembers(
  companyId: string,
  conversationId: string,
) {
  return discussFetch<DiscussMember[]>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/members`,
    { companyId },
  );
}

export function addDiscussGroupMembers(
  companyId: string,
  conversationId: string,
  userIds: string[],
) {
  return discussFetch<DiscussMember[]>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/members`,
    { companyId, method: "POST", body: { userIds } },
  );
}

export function removeDiscussGroupMember(
  companyId: string,
  conversationId: string,
  userId: string,
) {
  return discussFetch<{ removed: true }>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(userId)}`,
    { companyId, method: "DELETE" },
  );
}

export function getDiscussMessages(
  companyId: string,
  conversationId: string,
  options: { limit?: number; before?: string; after?: string } = {},
) {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.before) params.set("before", options.before);
  if (options.after) params.set("after", options.after);
  const query = params.toString();
  return discussFetch<DiscussMessagesPage>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/messages${query ? `?${query}` : ""}`,
    { companyId },
  );
}

export function getDiscussMessageContext(
  companyId: string,
  conversationId: string,
  messageId: string,
) {
  return discussFetch<DiscussMessageContextPage>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/context`,
    { companyId },
  );
}

export function sendDiscussMessage(
  companyId: string,
  conversationId: string,
  input: { content: string; clientMessageId: string; replyToMessageId?: string },
) {
  return discussFetch<DiscussSendResult>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/messages`,
    { companyId, method: "POST", body: input },
  );
}

export function markDiscussConversationRead(
  companyId: string,
  conversationId: string,
  messageId: string,
) {
  return discussFetch<DiscussReadResult>(
    `/discuss/conversations/${encodeURIComponent(conversationId)}/read`,
    { companyId, method: "POST", body: { messageId } },
  );
}

export function getDiscussEligibleUsers(companyId: string, query?: string) {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim().slice(0, 80));
  const suffix = params.toString();
  return discussFetch<DiscussUser[]>(
    `/discuss/users${suffix ? `?${suffix}` : ""}`,
    { companyId },
  );
}

export function getDiscussUnread(companyId: string) {
  return discussFetch<DiscussUnreadSummary>("/discuss/unread", { companyId });
}

export function buildDiscussSocketUrl(companyId: string): string {
  const base = process.env.NEXT_PUBLIC_BACKEND_URL || window.location.origin;
  const url = new URL("/discuss/live", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("companyId", companyId);
  return url.toString();
}

export function createDiscussClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2);
  return `msg-${Date.now().toString(36)}-${random}`.slice(0, 64);
}
