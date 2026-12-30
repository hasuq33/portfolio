"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Star,
  UsersRound,
  X,
} from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { conversationUnreadCount } from "@/lib/discuss-format";
import { ConversationSection } from "./ConversationList";

export function ConversationSidebar({
  onNewMessage,
  onCreateGroup,
  onSelected,
  onOpenStarred,
  starredOpen,
}: {
  onNewMessage: () => void;
  onCreateGroup: () => void;
  onSelected?: () => void;
  onOpenStarred: () => void;
  starredOpen: boolean;
}) {
  const {
    conversations,
    conversationsLoading,
    conversationsLoaded,
    conversationsError,
    refreshConversations,
    selectedConversationId,
    selectConversation,
    presenceByUser,
    currentUserId,
    companies,
    companyId,
    switchCompany,
  } = useDiscuss();
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return conversations.filter((conversation) => {
      if (unreadOnly && !conversationUnreadCount(conversation)) return false;
      if (!needle) return true;
      if (conversation.type === "group") {
        return (
          (conversation.name ?? "").toLowerCase().includes(needle) ||
          (conversation.description ?? "").toLowerCase().includes(needle) ||
          conversation.members.some((member) =>
            `${member.name ?? ""} ${member.login ?? ""}`
              .toLowerCase()
              .includes(needle),
          ) ||
          (conversation.lastMessage?.preview ?? "")
            .toLowerCase()
            .includes(needle)
        );
      }
      const other = conversation.members.find(
        (member) => member.id !== currentUserId,
      );
      return (
        `${other?.name ?? ""} ${other?.login ?? ""}`
          .toLowerCase()
          .includes(needle) ||
        (conversation.lastMessage?.preview ?? "")
          .toLowerCase()
          .includes(needle)
      );
    });
  }, [conversations, currentUserId, query, unreadOnly]);

  const direct = useMemo(
    () => filtered.filter((conversation) => conversation.type === "direct" && !conversation.isPinned),
    [filtered],
  );
  const groups = useMemo(
    () => filtered.filter((conversation) => conversation.type === "group" && !conversation.isPinned),
    [filtered],
  );
  const pinned = filtered.filter((conversation) => conversation.isPinned);

  const handleSelect = (conversationId: string) => {
    selectConversation(conversationId);
    onSelected?.();
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshConversations(false);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-card">
      <div className="shrink-0 space-y-3 border-b px-3.5 pb-3 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Link
              href="/web"
              aria-label="Back to ERP apps"
              title="Back to apps"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight text-foreground">
                Discuss
              </h1>
              <p className="truncate text-[11px] text-muted-foreground">
                Team messages
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={onNewMessage}
            className="gap-1.5 shadow-sm"
            aria-label="Start a new direct message"
          >
            <MessageSquarePlus className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">New Message</span>
            <span className="sm:hidden">New</span>
          </Button>
        </div>

        {companies.length > 1 && companyId && (
          <Select value={companyId} onValueChange={switchCompany}>
            <SelectTrigger
              size="sm"
              className="h-8 w-full text-xs"
              aria-label="Active company for Discuss"
            >
              <SelectValue placeholder="Select company" />
            </SelectTrigger>
            <SelectContent className="dark:bg-gray-900 bg-white">
              {companies.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="h-8 bg-background pl-8 pr-7 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear conversation search"
              className="absolute right-2 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant={unreadOnly ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly((value) => !value)}
          className="h-8 text-xs"
        >
          Unread
        </Button>
        <Button type="button" size="sm" variant={starredOpen ? "secondary" : "ghost"}
          aria-current={starredOpen ? "page" : undefined} onClick={onOpenStarred} className="h-8 gap-1 text-xs">
          <Star className="size-3.5" aria-hidden="true" /> Starred
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCreateGroup}
          className="ml-auto h-8 gap-1.5 text-xs"
        >
          <UsersRound className="size-3.5" aria-hidden="true" />
          <span className="sr-only">Create </span>Private Channel
        </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 py-1.5">
        {conversationsLoading && !conversationsLoaded ? (
          <div
            className="space-y-2 p-2"
            role="status"
            aria-label="Loading conversations"
          >
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="flex animate-pulse items-center gap-3 rounded-xl p-2"
              >
                <div className="size-10 shrink-0 rounded-full bg-muted" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-3 w-2/3 rounded bg-muted" />
                  <div className="h-2.5 w-full rounded bg-muted/70" />
                </div>
              </div>
            ))}
          </div>
        ) : conversationsError && !conversations.length ? (
          <div
            role="alert"
            className="mx-2 mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive"
          >
            <p className="break-words">{conversationsError}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshConversations(false)}
              className="mt-2 h-7 gap-1.5 text-xs"
            >
              <RefreshCw
                className={cn("size-3", refreshing && "animate-spin")}
                aria-hidden="true"
              />
              Try again
            </Button>
          </div>
        ) : conversationsLoaded && !conversations.length ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <UsersRound className="size-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-foreground">
              No conversations yet
            </p>
            <p className="text-xs text-muted-foreground">
              Start a direct message or create a private channel to begin.
            </p>
          </div>
        ) : (
          <>
            {!!pinned.length && <ConversationSection
              title="Pinned"
              conversations={pinned}
              selectedConversationId={selectedConversationId}
              currentUserId={currentUserId}
              presenceByUser={presenceByUser}
              onSelect={handleSelect}
            />}
            <ConversationSection
              title="Direct Messages"
              conversations={direct}
              selectedConversationId={selectedConversationId}
              currentUserId={currentUserId}
              presenceByUser={presenceByUser}
              onSelect={handleSelect}
            />
            <ConversationSection
              title="Private Channels"
              conversations={groups}
              selectedConversationId={selectedConversationId}
              currentUserId={currentUserId}
              presenceByUser={presenceByUser}
              onSelect={handleSelect}
            />
            {(query || unreadOnly) && !filtered.length && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {query ? `No conversations match “${query.trim()}”.` : "No unread conversations."}
              </p>
            )}
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3.5 py-2 text-[11px] text-muted-foreground">
        <span>
          {conversations.length}{" "}
          {conversations.length === 1 ? "conversation" : "conversations"}
        </span>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          aria-label="Refresh conversations"
          title="Refresh conversations"
          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <RefreshCw
            className={cn("size-3.5", refreshing && "animate-spin")}
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  );
}
