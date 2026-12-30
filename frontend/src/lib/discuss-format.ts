export interface CursorSource {
  id: string;
  createdAt: string | Date;
}

export interface OrderableMessage {
  id: string;
  clientMessageId: string;
  sender: { id: string };
  createdAt: string | Date;
  pending?: boolean;
  failed?: boolean;
  revision?: number;
}

export interface ReadableMember {
  id: string;
  lastReadMessageId?: string;
}

const OBJECT_ID = /^[0-9a-f]{24}$/i;

export function conversationUnreadCount(conversation: { unreadCount: number; markedUnread?: boolean }) {
  return Math.max(conversation.unreadCount, conversation.markedUnread ? 1 : 0);
}

export function firstUnreadMessage(
  messages: OrderableMessage[],
  currentUserId: string | null,
  unreadCount: number,
): string | undefined {
  if (unreadCount <= 0) return;
  const incoming = messages.filter(
    (message) => message.sender.id !== currentUserId && !message.pending && !message.failed,
  );
  return incoming[Math.max(0, incoming.length - unreadCount)]?.id;
}

/** Mirrors the backend cursor format: base64url(JSON({ createdAt, id })). */
export function encodeDiscussCursor(message: CursorSource): string {
  const payload = JSON.stringify({
    createdAt: new Date(message.createdAt).toISOString(),
    id: message.id,
  });
  return btoa(payload)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** ObjectIds are monotonically ordered by creation, matching the backend cursor. */
export function hasReadThrough(
  lastReadMessageId: string | undefined,
  messageId: string,
): boolean {
  if (
    !lastReadMessageId ||
    !OBJECT_ID.test(lastReadMessageId) ||
    !OBJECT_ID.test(messageId)
  ) {
    return false;
  }
  return lastReadMessageId.toLowerCase() >= messageId.toLowerCase();
}

export function compareMessages(
  left: Pick<OrderableMessage, "id" | "createdAt">,
  right: Pick<OrderableMessage, "id" | "createdAt">,
): number {
  const delta =
    new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
  if (delta !== 0) return delta;
  return left.id.localeCompare(right.id);
}

/**
 * Merges persisted messages and optimistic local messages without duplicates.
 * A server message replaces the local optimistic message that shares the same
 * sender and clientMessageId (the idempotency key).
 */
export function mergeMessageList<T extends OrderableMessage>(
  existing: T[],
  incoming: T | T[],
): T[] {
  const nextItems = Array.isArray(incoming) ? incoming : [incoming];
  let result = [...existing];
  for (const next of nextItems) {
    const current = result.find((item) => item.id === next.id);
    if (current && (current.revision ?? 0) > (next.revision ?? 0)) continue;
    const nextIsLocal = Boolean(next.pending || next.failed);
    result = result.filter((item) => {
      if (item.id === next.id) return false;
      const sameClientKey =
        item.clientMessageId === next.clientMessageId &&
        item.sender.id === next.sender.id;
      if (!sameClientKey) return true;
      if (nextIsLocal) return false;
      // Server copy always replaces a local pending/failed copy or stale copy.
      return false;
    });
    result.push(next);
  }
  result.sort(compareMessages);
  return result;
}

export function formatMessagePreview(value: string, maxLength = 160): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function formatMessageExcerpt(value: string, maxLength = 200): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1))}…`;
}

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

const fullDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

const dayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function formatMessageTime(value: string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return timeFormatter.format(date);
}

export function isSameCalendarDay(
  left: string | Date,
  right: string | Date,
): boolean {
  const a = new Date(left);
  const b = new Date(right);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function startOfLocalDay(value: string | Date): Date {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatDaySeparator(
  value: string | Date,
  now: string | Date = new Date(),
): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = startOfLocalDay(now);
  const day = startOfLocalDay(date);
  const diffDays = Math.round(
    (today.getTime() - day.getTime()) / 86_400_000,
  );
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (date.getFullYear() === today.getFullYear()) return dayFormatter.format(date);
  return fullDateFormatter.format(date);
}

export function formatConversationTimestamp(
  value: string | Date | undefined,
  now: string | Date = new Date(),
): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = startOfLocalDay(now);
  const day = startOfLocalDay(date);
  const diffDays = Math.round(
    (today.getTime() - day.getTime()) / 86_400_000,
  );
  if (diffDays === 0) return timeFormatter.format(date);
  if (diffDays === 1) return "Yesterday";
  if (date.getFullYear() === today.getFullYear()) {
    return dateFormatter.format(date);
  }
  return fullDateFormatter.format(date);
}

export function typingSummary(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (!unique.length) return "";
  if (unique.length === 1) return `${unique[0]} is typing...`;
  if (unique.length === 2) {
    return `${unique[0]} and ${unique[1]} are typing...`;
  }
  return "Several people are typing...";
}

export function ownMessageReadState(
  messageId: string,
  currentUserId: string,
  members: ReadableMember[],
): "read" | "sent" {
  const others = members.filter((member) => member.id !== currentUserId);
  if (
    others.length > 0 &&
    others.every((member) => hasReadThrough(member.lastReadMessageId, messageId))
  ) {
    return "read";
  }
  return "sent";
}
