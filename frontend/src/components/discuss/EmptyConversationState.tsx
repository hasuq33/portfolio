"use client";

import { MessageSquarePlus, MessagesSquare, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";

export function EmptyConversationState({
  onNewMessage,
  onCreateGroup,
}: {
  onNewMessage: () => void;
  onCreateGroup: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-muted/20 px-6 py-10 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
        <MessagesSquare className="size-7" aria-hidden="true" />
      </div>
      <div className="max-w-sm space-y-1.5">
        <h2 className="text-lg font-semibold text-foreground">
          Welcome to Discuss
        </h2>
        <p className="text-sm text-muted-foreground">
          Select a conversation to read and reply, or start a new direct message
          or private channel with your colleagues.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" onClick={onNewMessage} className="gap-2">
          <MessageSquarePlus className="size-4" aria-hidden="true" />
          New Message
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCreateGroup}
          className="gap-2"
        >
          <UsersRound className="size-4" aria-hidden="true" />
          Create Private Channel
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Direct messages are private to the two participants. Private channels
        are visible only to their members.
      </p>
    </div>
  );
}
