"use client";

import { useState } from "react";
import { Bell, BellOff, Ellipsis, Mail, Pin, PinOff, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useDiscuss } from "@/context/DiscussContext";
import type { DiscussConversation } from "@/lib/discuss";

export function ConversationActionMenu({ conversation, onOpenMembers }: {
  conversation: DiscussConversation;
  onOpenMembers: () => void;
}) {
  const { selectConversation, updatePreferences } = useDiscuss();
  const [busy, setBusy] = useState(false);
  const update = async (changes: Parameters<typeof updatePreferences>[1]) => {
    setBusy(true);
    try {
      if (await updatePreferences(conversation.id, changes) && changes.markedUnread) selectConversation(null);
    } finally { setBusy(false); }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label="Conversation actions" title="Conversation actions">
          <Ellipsis className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44 bg-popover">
        <DropdownMenuItem onSelect={() => void update({ isPinned: !conversation.isPinned })}>
          {conversation.isPinned ? <PinOff /> : <Pin />}{conversation.isPinned ? "Unpin conversation" : "Pin conversation"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void update({ isMuted: !conversation.isMuted })}>
          {conversation.isMuted ? <Bell /> : <BellOff />}{conversation.isMuted ? "Unmute conversation" : "Mute conversation"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void update({ markedUnread: true })}><Mail />Mark as unread</DropdownMenuItem>
        {conversation.type === "group" &&
          <DropdownMenuItem onSelect={onOpenMembers}><UsersRound />View group members</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
