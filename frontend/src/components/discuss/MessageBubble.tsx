"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock3,
  Reply,
  RotateCw,
} from "lucide-react";
import { useDiscuss, type UiMessage } from "@/context/DiscussContext";
import { deleteDiscussMessage, editDiscussMessage, setDiscussReaction, setDiscussStar, type DiscussMember, type DiscussMessage } from "@/lib/discuss";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  formatMessageExcerpt,
  formatMessageTime,
  ownMessageReadState,
} from "@/lib/discuss-format";
import { copyTextToClipboard } from "@/lib/discuss-clipboard";
import { DiscussAvatar } from "./DiscussAvatar";
import { MessageActions, QUICK_REACTIONS } from "./MessageActions";

export function MessageBubble({
  message,
  conversationId,
  isOwn,
  isGroup,
  showAvatar,
  showSenderName,
  isContinuation,
  members,
  currentUserId,
  highlighted,
  onReply,
  onJumpToReply,
}: {
  message: UiMessage;
  conversationId: string;
  isOwn: boolean;
  isGroup: boolean;
  showAvatar: boolean;
  showSenderName: boolean;
  isContinuation: boolean;
  members: DiscussMember[];
  currentUserId: string;
  highlighted: boolean;
  onReply: (message: UiMessage) => void;
  onJumpToReply: (messageId: string) => void;
}) {
  const { notify, retryMessage, companyId, reconcileMessages, invalidateStars } = useDiscuss();
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [edit, setEdit] = useState<{ text: string; revision: number } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState<string>();
  const inFlight = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const isSystem = message.messageType === "system";
  const canCopy = !isSystem && !message.isDeleted && message.content.length > 0;
  const canReply = !isSystem && !message.isDeleted && !message.pending && !message.failed;

  async function mutate(operation: (company: string) => Promise<DiscussMessage>, inline: boolean, done?: () => void) {
    if (!companyId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMutationError(undefined);
    try {
      const result = await operation(companyId);
      reconcileMessages(companyId, conversationId, [result]);
      done?.();
    } catch (error) {
      const note = error instanceof Error ? error.message : "Message could not be updated.";
      if (inline) setMutationError(note);
      else notify(note, "error");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function react(emoji: string) {
    void mutate((company) => setDiscussReaction(company, conversationId, message.id, emoji,
      !message.reactions?.find((item) => item.emoji === emoji)?.mine), false);
  }

  useEffect(() => {
    if (!highlighted) return;
    const element = bubbleRef.current;
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "center", behavior: reduced ? "instant" : "smooth" });
    element.focus({ preventScroll: true });
  }, [highlighted]);

  const handleCopy = useCallback(async () => {
    try {
      await copyTextToClipboard(message.content);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
      notify("Message copied", "success");
    } catch {
      notify("Could not copy the message. Please copy it manually.", "error");
    }
  }, [message.content, notify]);

  const handleReply = useCallback(() => {
    if (canReply) onReply(message);
  }, [canReply, message, onReply]);

  if (isSystem) {
    return (
      <div className="my-2 flex justify-center px-4">
        <p className="max-w-full break-words rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {message.content}
        </p>
      </div>
    );
  }

  const reply = message.replyTo;
  const showReadState = isOwn && canReply;
  const readState = showReadState
    ? ownMessageReadState(message.id, currentUserId, members)
    : "sent";

  return (
    <div
      ref={bubbleRef}
      tabIndex={-1}
      className={cn(
        "group relative flex w-full gap-2 px-1 focus:outline-none sm:px-0",
        isOwn ? "justify-end" : "justify-start",
        isContinuation ? "mt-0.5" : "mt-4",
      )}
      data-message-id={message.id}
    >
      {!isOwn && (
        <div className="mt-auto w-7 shrink-0">
          {showAvatar && (
            <DiscussAvatar user={message.sender} size="sm" />
          )}
        </div>
      )}
      <div
        className={cn(
          "flex min-w-0 max-w-[82%] flex-col sm:max-w-[75%] [@media(hover:none)]:max-w-[74%]",
          isOwn ? "items-end" : "items-start",
        )}
      >
        {showSenderName && !isContinuation && (
          <span className="mb-1 px-1 text-xs font-medium text-muted-foreground">
            {message.sender.name}
          </span>
        )}
        <div
          className={cn(
            "relative rounded-2xl px-3.5 py-2 text-sm shadow-sm transition-shadow",
            isOwn
              ? "rounded-br-md bg-primary text-primary-foreground"
              : "rounded-bl-md border border-border bg-card text-card-foreground",
            message.pending && "opacity-80",
            message.failed && "ring-1 ring-destructive/60",
            highlighted && "ring-2 ring-ring ring-offset-2 ring-offset-background",
          )}
        >
          {!message.isDeleted && reply && (
            <ReplyQuote
              reply={reply}
              isOwn={isOwn}
              onJumpToReply={onJumpToReply}
            />
          )}
          {edit && !message.isDeleted ? (
            <form
              className="w-[min(22rem,54vw)] space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (busy || !edit.text.trim() || edit.text.length > 8000) return;
                void mutate((company) => editDiscussMessage(company, conversationId, message.id, edit.text, edit.revision), true, () => setEdit(null));
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) {
                  event.stopPropagation();
                  setEdit(null);
                  bubbleRef.current?.focus();
                }
              }}
            >
              <Textarea autoFocus aria-label="Edit message text" value={edit.text} rows={3}
                className="resize-y bg-background text-foreground"
                onChange={(event) => setEdit({ ...edit, text: event.target.value })} />
              {mutationError && <p role="alert" className="text-xs">{mutationError}</p>}
              {edit.text.length > 8000 && <p role="alert" className="text-xs">Use at most 8,000 characters.</p>}
              <div className="flex justify-end gap-1">
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setEdit(null)}>Cancel</Button>
                <Button type="submit" size="sm" variant="secondary" disabled={busy || !edit.text.trim() || edit.text.length > 8000}>Save</Button>
              </div>
            </form>
          ) : (
            <p className={cn("whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]", message.isDeleted && "italic opacity-80")}>
              {message.isDeleted ? "This message was deleted" : message.content}
            </p>
          )}
          <div
            className={cn(
              "mt-1 flex items-center justify-end gap-1 text-[10px] leading-none",
              isOwn ? "text-primary-foreground/75" : "text-muted-foreground",
            )}
          >
            {message.editedAt && !message.isDeleted && <span title={new Date(message.editedAt).toLocaleString()}>Edited ·</span>}
            <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
            {message.pending && (
              <span className="inline-flex items-center" title="Sending" aria-label="Sending">
                <Clock3 className="size-3" aria-hidden="true" />
              </span>
            )}
            {message.failed && (
              <span className="inline-flex items-center" title="Not sent" aria-label="Not sent">
                <AlertCircle className="size-3" aria-hidden="true" />
              </span>
            )}
            {showReadState && (
              <span
                className="inline-flex items-center"
                title={readState === "read" ? "Read by everyone" : "Sent"}
                aria-label={readState === "read" ? "Read" : "Sent"}
              >
                {readState === "read" ? (
                  <CheckCheck className="size-3.5" aria-hidden="true" />
                ) : (
                  <Check className="size-3" aria-hidden="true" />
                )}
              </span>
            )}
          </div>
          {!edit && (canCopy || canReply) && <div className={cn("discuss-action-anchor absolute inset-x-0 -top-7", isOwn && "discuss-action-anchor--own")}>
            <MessageActions
              canReply={canReply}
              canCopy={canCopy}
              onReply={handleReply}
              onCopy={() => void handleCopy()}
              copied={copied}
              own={isOwn}
              onReact={canReply && !busy ? react : undefined}
              starred={message.starred}
              onStar={canReply && !busy ? () => void mutate(
                (company) => setDiscussStar(company, conversationId, message.id, !message.starred),
                false,
                invalidateStars,
              ) : undefined}
              onEdit={canReply && isOwn && !busy ? () => {
                setMutationError(undefined);
                setEdit({ text: message.content, revision: message.revision ?? 0 });
              } : undefined}
              onDelete={canReply && isOwn && !busy ? () => {
                setMutationError(undefined);
                setDeleting(true);
              } : undefined}
            />
          </div>}
        </div>
        {canReply && !!message.reactions?.length && (
          <div aria-label="Message reactions" className="mt-1 flex max-w-full flex-wrap gap-1">
            {message.reactions.map((item) => {
              const label = QUICK_REACTIONS.find(([emoji]) => emoji === item.emoji)?.[1] ?? item.emoji;
              return <DropdownMenu key={item.emoji}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant={item.mine ? "secondary" : "outline"} size="sm"
                    aria-label={`${label}, ${item.count} reactions`} className="h-7 gap-1 rounded-full px-2 text-xs">
                    <span aria-hidden="true">{item.emoji}</span>{item.count}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="max-h-64 max-w-[min(18rem,85vw)] overflow-y-auto bg-popover">
                  <DropdownMenuLabel className="whitespace-normal">
                    {item.participants.map((participant) => participant.name).join(", ")}
                    {item.count > item.participants.length && ` and ${item.count - item.participants.length} more`}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={busy} onSelect={() => react(item.emoji)}>
                    {item.mine ? "Remove your reaction" : "Add your reaction"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>;
            })}
          </div>
        )}
        {message.failed && (
          <div className="mt-1 flex items-center gap-2 px-1 text-xs text-destructive" role="alert">
            <span className="break-words">{message.error || "Not sent"}</span>
            <button
              type="button"
              onClick={() => void retryMessage(conversationId, message.id)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCw className="size-3" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}
      </div>

      {deleting && !message.isDeleted && (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setDeleting(false); }}>
          <DialogContent showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>Delete this message?</DialogTitle>
              <DialogDescription>The message will be replaced with a notice for everyone in this conversation.</DialogDescription>
            </DialogHeader>
            {mutationError && <p role="alert" className="text-sm text-destructive">{mutationError}</p>}
            <DialogFooter>
              <Button autoFocus variant="outline" disabled={busy} onClick={() => setDeleting(false)}>Cancel</Button>
              <Button variant="destructive" disabled={busy} onClick={() => void mutate(
                (company) => deleteDiscussMessage(company, conversationId, message.id), true, () => setDeleting(false),
              )}>Delete message</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ReplyQuote({
  reply,
  isOwn,
  onJumpToReply,
}: {
  reply: NonNullable<UiMessage["replyTo"]>;
  isOwn: boolean;
  onJumpToReply: (messageId: string) => void;
}) {
  const tone = isOwn
    ? "border-primary-foreground/45 text-primary-foreground/85"
    : "border-primary/60 text-muted-foreground";
  const excerpt = reply.unavailable
    ? "Original message unavailable"
    : reply.excerpt
      ? formatMessageExcerpt(reply.excerpt)
      : "Original message unavailable";
  const label = reply.unavailable
    ? excerpt
    : `${reply.senderName ?? "Unknown sender"}: ${excerpt}`;

  if (reply.unavailable) {
    return (
      <div
        className={cn(
          "mb-1.5 block w-full rounded-md border-l-2 bg-black/5 px-2 py-1 text-left text-xs dark:bg-white/10",
          tone,
        )}
      >
        <span className="block break-words [overflow-wrap:anywhere]">{label}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onJumpToReply(reply.id);
      }}
      title="Jump to original message"
      aria-label={`Jump to original message from ${reply.senderName ?? "unknown sender"}`}
      className={cn(
        "mb-1.5 block w-full cursor-pointer rounded-md border-l-2 bg-black/5 px-2 py-1 text-left text-xs transition-colors hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/10 dark:hover:bg-white/15",
        tone,
      )}
    >
      <span className="block truncate text-[11px] font-semibold">
        {reply.senderName ?? "Unknown sender"}
      </span>
      <span className="mt-0.5 line-clamp-2 break-words [overflow-wrap:anywhere]">
        {excerpt}
      </span>
    </button>
  );
}
