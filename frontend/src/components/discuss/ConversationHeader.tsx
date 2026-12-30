"use client";

import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DiscussConversation } from "@/lib/discuss";
import { DiscussAvatar } from "./DiscussAvatar";
import { PresenceIndicator } from "./PresenceIndicator";
import { ConversationActionMenu } from "./ConversationActionMenu";

export function ConversationHeader({
  conversation,
  currentUserId,
  presenceByUser,
  onOpenMembers,
  onBack,
  connectionState,
}: {
  conversation: DiscussConversation;
  currentUserId: string | null;
  presenceByUser: Record<string, boolean>;
  onOpenMembers: () => void;
  onBack?: () => void;
  connectionState: "idle" | "connecting" | "connected" | "reconnecting";
}) {
  const isDirect = conversation.type === "direct";
  const other = isDirect
    ? conversation.members.find((member) => member.id !== currentUserId)
    : undefined;
  const title = isDirect
    ? other?.name?.trim() || other?.login || "Direct message"
    : conversation.name?.trim() || "Private group";
  const online = other ? (presenceByUser[other.id] ?? other.online) : false;
  const otherCount = Math.max(0, conversation.members.length - 1);
  const subtitle = isDirect
    ? online
      ? "Online"
      : "Offline"
    : `${conversation.members.length} ${conversation.members.length === 1 ? "member" : "members"}`;

  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b bg-card/70 px-3 backdrop-blur sm:px-5">
      {onBack && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="Back to conversations"
          className="md:hidden"
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Button>
      )}
      <DiscussAvatar
        user={other}
        isGroup={!isDirect}
        size="md"
        online={online}
        showPresence={isDirect}
      />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold leading-5 text-foreground">
          {title}
        </h2>
        <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          {isDirect && (
            <PresenceIndicator online={online} className="size-2 ring-0" />
          )}
          <span className="truncate">{subtitle}</span>
        </p>
      </div>
      {connectionState !== "connected" && (
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[10px] text-muted-foreground sm:px-2 sm:text-[11px]"
          role="status"
          title={
            connectionState === "reconnecting"
              ? "Reconnecting to realtime updates"
              : "Connecting to realtime updates"
          }
        >
          <span
            className="size-1.5 animate-pulse rounded-full bg-amber-500"
            aria-hidden="true"
          />
          {connectionState === "reconnecting"
            ? "Reconnecting"
            : connectionState === "idle"
              ? "Offline"
              : "Connecting"}
        </span>
      )}
      <ConversationActionMenu conversation={conversation} onOpenMembers={onOpenMembers} />
      <span className="sr-only" aria-live="polite">
        {isDirect
          ? `${other?.name ?? "User"} is ${online ? "online" : "offline"}`
          : `${otherCount} other members`}
      </span>
    </header>
  );
}
