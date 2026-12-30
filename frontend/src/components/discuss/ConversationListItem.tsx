"use client";

import { useMemo } from "react";
import { BellOff, Pin } from "lucide-react";
import type { DiscussConversation } from "@/lib/discuss";
import { cn } from "@/lib/utils";
import { conversationUnreadCount, formatConversationTimestamp } from "@/lib/discuss-format";
import { DiscussAvatar } from "./DiscussAvatar";
import { UnreadBadge } from "./UnreadBadge";

export interface ConversationDisplay {
  title: string;
  otherMember?: DiscussConversation["members"][number];
  online: boolean;
}

export function useConversationDisplay(
  conversation: DiscussConversation,
  currentUserId: string | null,
  presenceByUser: Record<string, boolean>,
): ConversationDisplay {
  return useMemo(() => {
    if (conversation.type === "direct") {
      const other = conversation.members.find(
        (member) => member.id !== currentUserId,
      );
      return {
        title: other?.name?.trim() || other?.login || "Direct message",
        otherMember: other,
        online: other
          ? (presenceByUser[other.id] ?? other.online)
          : false,
      };
    }
    return {
      title: conversation.name?.trim() || "Private group",
      online: false,
    };
  }, [conversation, currentUserId, presenceByUser]);
}

export function ConversationListItem({
  conversation,
  selected,
  currentUserId,
  presenceByUser,
  onSelect,
}: {
  conversation: DiscussConversation;
  selected: boolean;
  currentUserId: string | null;
  presenceByUser: Record<string, boolean>;
  onSelect: (conversationId: string) => void;
}) {
  const display = useConversationDisplay(
    conversation,
    currentUserId,
    presenceByUser,
  );
  const last = conversation.lastMessage;
  const ownLast =
    last && currentUserId && last.senderId === currentUserId
      ? "You: "
      : last && conversation.type === "group"
        ? `${last.senderName.split(" ")[0]}: `
        : "";
  const preview = last
    ? `${ownLast}${last.preview}`
    : conversation.type === "group"
      ? "Private channel"
      : "No messages yet";
  const count = conversationUnreadCount(conversation);
  const unread = count > 0;
  const timestamp = formatConversationTimestamp(
    conversation.lastMessageAt ?? conversation.createdAt,
  );

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={selected ? "true" : undefined}
      aria-label={`${display.title}${unread ? `, ${count} unread` : ""}${conversation.isPinned ? ", pinned" : ""}${conversation.isMuted ? ", muted" : ""}`}
      className={cn(
        "group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "bg-accent text-accent-foreground"
          : "hover:bg-muted/70 focus-visible:bg-muted/70",
      )}
    >
      <DiscussAvatar
        user={display.otherMember}
        isGroup={conversation.type === "group"}
        size="md"
        online={display.online}
        showPresence={conversation.type === "direct"}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-sm",
              unread ? "font-semibold text-foreground" : "font-medium",
            )}
          >
            {display.title}
          </span>
          {conversation.isPinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />}
          {conversation.isMuted && <BellOff className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {timestamp}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs",
              unread ? "text-foreground/80" : "text-muted-foreground",
            )}
          >
            {preview}
          </span>
          <UnreadBadge count={count} className="shrink-0" />
        </span>
      </span>
    </button>
  );
}
