"use client";

import { useRouter } from "next/navigation";
import { BellOff, MessageCircle, MessagesSquare } from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { conversationUnreadCount, formatConversationTimestamp, formatMessagePreview } from "@/lib/discuss-format";
import { DiscussAvatar } from "./DiscussAvatar";
import { UnreadBadge } from "./UnreadBadge";

export function DiscussNotificationMenu() {
  const router = useRouter();
  const {
    available,
    loadingContext,
    unreadTotal,
    unreadConversations,
    currentUserId,
    presenceByUser,
    selectConversation,
  } = useDiscuss();

  const recent = unreadConversations.slice(0, 6);
  const openDiscuss = (conversationId?: string) => {
    if (conversationId) {
      selectConversation(conversationId);
      router.push(`/web/discuss?c=${encodeURIComponent(conversationId)}`);
      return;
    }
    router.push("/web/discuss");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={
            unreadTotal > 0
              ? `Discuss, ${unreadTotal} unread ${unreadTotal === 1 ? "message" : "messages"}`
              : "Discuss"
          }
          title="Discuss"
          className="relative rounded-full"
        >
          <MessageCircle className="size-[18px]" aria-hidden="true" />
          {unreadTotal > 0 && (
            <UnreadBadge
              count={unreadTotal}
              className="absolute -right-1 -top-1 min-w-4 px-1 text-[10px] ring-2 ring-background"
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-[min(22rem,calc(100vw-1.5rem))] p-0 dark:bg-gray-900 bg-white"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <DropdownMenuLabel className="p-0 text-sm font-semibold">
            Discuss
          </DropdownMenuLabel>
          <span className="text-[11px] text-muted-foreground">
            {loadingContext
              ? "Loading..."
              : unreadTotal > 0
                ? `${unreadTotal} unread`
                : "All caught up"}
          </span>
        </div>
        <DropdownMenuSeparator className="my-0" />

        {!loadingContext && !available ? (
          <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center">
            <MessagesSquare
              className="size-5 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-xs text-muted-foreground">
              Discuss is not enabled for your account in any company.
            </p>
          </div>
        ) : recent.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 px-4 py-6 text-center">
            <BellOff className="size-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-xs text-muted-foreground">
              No unread conversations.
            </p>
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto overflow-x-hidden p-1">
            {recent.map((conversation) => {
              const isDirect = conversation.type === "direct";
              const other = isDirect
                ? conversation.members.find(
                    (member) => member.id !== currentUserId,
                  )
                : undefined;
              const title = isDirect
                ? other?.name?.trim() || other?.login || "Direct message"
                : conversation.name?.trim() || "Private channel";
              const last = conversation.lastMessage;
              return (
                <DropdownMenuItem
                  key={conversation.id}
                  onSelect={() => openDiscuss(conversation.id)}
                  className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 focus:bg-accent"
                >
                  <DiscussAvatar
                    user={other}
                    isGroup={!isDirect}
                    size="md"
                    online={
                      other
                        ? (presenceByUser[other.id] ?? other.online)
                        : undefined
                    }
                    showPresence={isDirect}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                        {title}
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                        {formatConversationTimestamp(
                          conversation.lastMessageAt ?? conversation.updatedAt,
                        )}
                      </span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {last
                          ? `${last.senderId === currentUserId ? "You: " : ""}${formatMessagePreview(last.preview, 80)}`
                          : conversation.description || "New conversation"}
                      </span>
                      <UnreadBadge count={conversationUnreadCount(conversation)} />
                    </span>
                  </span>
                </DropdownMenuItem>
              );
            })}
          </div>
        )}

        <DropdownMenuSeparator className="my-0" />
        <div className="p-1">
          <DropdownMenuItem
            onSelect={() => openDiscuss()}
            className="cursor-pointer justify-center gap-2 rounded-lg py-2 text-sm font-medium text-primary focus:bg-accent"
          >
            <MessagesSquare className="size-4" aria-hidden="true" />
            Open Discuss
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
