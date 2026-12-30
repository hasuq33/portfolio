"use client";

import { useId, useState } from "react";
import { ChevronRight, UsersRound } from "lucide-react";
import type { DiscussConversation } from "@/lib/discuss";
import { ConversationListItem } from "./ConversationListItem";

export function ConversationList({
  conversations,
  selectedConversationId,
  currentUserId,
  presenceByUser,
  onSelect,
  emptyMessage = "No conversations match your search.",
}: {
  conversations: DiscussConversation[];
  selectedConversationId: string | null;
  currentUserId: string | null;
  presenceByUser: Record<string, boolean>;
  onSelect: (conversationId: string) => void;
  emptyMessage?: string;
}) {
  if (!conversations.length) {
    return (
      <p className="px-3 py-4 text-xs text-muted-foreground">{emptyMessage}</p>
    );
  }
  return (
    <div className="flex flex-col gap-0.5" role="list" aria-label="Conversations">
      {conversations.map((conversation) => (
        <div role="listitem" key={conversation.id}>
          <ConversationListItem
            conversation={conversation}
            selected={conversation.id === selectedConversationId}
            currentUserId={currentUserId}
            presenceByUser={presenceByUser}
            onSelect={onSelect}
          />
        </div>
      ))}
    </div>
  );
}

export function ConversationSection({
  title,
  conversations,
  selectedConversationId,
  currentUserId,
  presenceByUser,
  onSelect,
}: {
  title: string;
  conversations: DiscussConversation[];
  selectedConversationId: string | null;
  currentUserId: string | null;
  presenceByUser: Record<string, boolean>;
  onSelect: (conversationId: string) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  return (
    <section aria-label={title} className="mb-2">
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRight className={`size-3 transition-transform ${expanded ? "rotate-90" : ""}`} aria-hidden="true" />
          {title}
          <span className="ml-auto tabular-nums">{conversations.length}</span>
        </button>
      </h3>
      <div id={id} hidden={!expanded}>
      {conversations.length ? (
        <ConversationList
          conversations={conversations}
          selectedConversationId={selectedConversationId}
          currentUserId={currentUserId}
          presenceByUser={presenceByUser}
          onSelect={onSelect}
        />
      ) : (
        <p className="flex items-center gap-1.5 px-2.5 pb-1 text-xs text-muted-foreground/80">
          <UsersRound className="size-3" aria-hidden="true" />
          {title === "Direct Messages"
            ? "No direct messages yet"
            : "No private channels yet"}
        </p>
      )}
      </div>
    </section>
  );
}
