"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDown, MessageCircle, RefreshCw } from "lucide-react";
import { useDiscuss, type UiMessage } from "@/context/DiscussContext";
import type { DiscussConversation } from "@/lib/discuss";
import { Button } from "@/components/ui/button";
import {
  firstUnreadMessage,
  formatDaySeparator,
  isSameCalendarDay,
} from "@/lib/discuss-format";
import { cn } from "@/lib/utils";
import { MessageBubble } from "./MessageBubble";
import { TypingIndicator } from "./TypingIndicator";

const EMPTY_ITEMS: UiMessage[] = [];
const GROUP_WINDOW_MS = 5 * 60 * 1000;
const BOTTOM_THRESHOLD_PX = 80;

function captureAnchor(element: HTMLDivElement) {
  const top = element.getBoundingClientRect().top;
  const row = Array.from(element.querySelectorAll<HTMLElement>("[data-scroll-row]")).find(
    (item) => item.getBoundingClientRect().bottom > top,
  );
  return { key: row?.dataset.scrollRow, offset: row?.getBoundingClientRect().top,
    height: element.scrollHeight, top: element.scrollTop };
}

export function MessageList({
  conversation,
  onReply,
}: {
  conversation: DiscussConversation;
  onReply: (message: UiMessage) => void;
}) {
  const {
    messagesByConversation,
    loadOlderMessages,
    reloadLatestMessages,
    jumpToMessage,
    highlightMessageId,
    onViewedLatest,
    setAtBottom,
    typingByConversation,
    currentUserId,
  } = useDiscuss();

  const state = messagesByConversation[conversation.id];
  const items = state?.items ?? EMPTY_ITEMS;
  const initialized = state?.initialized ?? false;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const initialScrollDoneRef = useRef(false);
  const atBottomRef = useRef(true);
  const lastSeenIdRef = useRef<string | null>(null);
  const restoreScrollRef = useRef<{ key?: string; offset?: number; height: number; top: number } | null>(null);
  const loadingOlderRef = useRef(false);
  const pendingLatestScrollRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const [atBottom, setAtBottomState] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const [unreadId, setUnreadId] = useState<string>();
  const openingUnreadId = initialized && !initialScrollDoneRef.current && !state?.hasNewer && !highlightMessageId
    ? firstUnreadMessage(items, currentUserId, conversation.unreadCount)
    : unreadId;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : behavior,
    });
  }, []);

  const markAtBottom = useCallback(
    (next: boolean) => {
      if (atBottomRef.current === next) return;
      atBottomRef.current = next;
      setAtBottomState(next);
      setAtBottom(conversation.id, next);
      if (next) {
        setNewCount(0);
        onViewedLatest(conversation.id);
      }
    },
    [conversation.id, onViewedLatest, setAtBottom],
  );

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (loadingOlderRef.current) restoreScrollRef.current = captureAnchor(element);
    const distance =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    markAtBottom(distance <= BOTTOM_THRESHOLD_PX);
  }, [markAtBottom]);

  // Position the first page before paint, without marking unseen messages read.
  useLayoutEffect(() => {
    if (!initialized || initialScrollDoneRef.current) return;
    initialScrollDoneRef.current = true;
    const element = scrollRef.current;
    if (!element) return;
    const unread = element.querySelector<HTMLElement>("[data-unread-boundary]");
    if (unread) {
      element.scrollTop += unread.getBoundingClientRect().top - element.getBoundingClientRect().top;
      setUnreadId(openingUnreadId);
    } else if (!state?.hasNewer && !highlightMessageId) element.scrollTop = element.scrollHeight;
    const bottom = !state?.hasNewer && !highlightMessageId &&
      element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_THRESHOLD_PX;
    atBottomRef.current = bottom;
    setAtBottomState(bottom);
    setAtBottom(conversation.id, bottom);
    const last = items[items.length - 1];
    lastSeenIdRef.current = last?.id ?? null;
    if (bottom && !highlightMessageId) onViewedLatest(conversation.id);
  }, [
    conversation.id,
    highlightMessageId,
    initialized,
    items,
    onViewedLatest,
    openingUnreadId,
    setAtBottom,
    state?.hasNewer,
  ]);

  // React to appended messages (new incoming/outgoing, or history reload).
  useEffect(() => {
    if (!initialized || !initialScrollDoneRef.current) return;
    if (pendingLatestScrollRef.current && !state?.hasNewer) {
      pendingLatestScrollRef.current = false;
      scrollToBottom("auto");
      atBottomRef.current = true;
      setAtBottomState(true);
      setAtBottom(conversation.id, true);
      setNewCount(0);
      const last = items[items.length - 1];
      lastSeenIdRef.current = last?.id ?? null;
      onViewedLatest(conversation.id);
      return;
    }
    const last = items[items.length - 1];
    if (!last) return;
    if (lastSeenIdRef.current === last.id) return;
    lastSeenIdRef.current = last.id;
    const ownPending = last.senderId === currentUserId && last.pending;
    if (highlightMessageId && !ownPending) {
      // Jumped to an older message; keep the target in view instead of the bottom.
      atBottomRef.current = false;
      setAtBottomState(false);
      return;
    }
    if (atBottomRef.current || ownPending) {
      scrollToBottom("auto");
      markAtBottom(true);
      setNewCount(0);
      onViewedLatest(conversation.id);
    } else if (
      last.senderId !== currentUserId &&
      !last.pending &&
      !last.failed &&
      !state?.hasNewer
    ) {
      setNewCount((count) => count + 1);
    }
  }, [
    conversation.id,
    currentUserId,
    highlightMessageId,
    initialized,
    items,
    markAtBottom,
    onViewedLatest,
    scrollToBottom,
    setAtBottom,
    state?.hasNewer,
  ]);

  // Preserve the viewport position when older messages are prepended.
  useLayoutEffect(() => {
    const restore = restoreScrollRef.current;
    if (!restore) return;
    if (state?.loadingOlder) return;
    const element = scrollRef.current;
    restoreScrollRef.current = null;
    if (!element) return;
    const anchor = Array.from(element.querySelectorAll<HTMLElement>("[data-scroll-row]")).find(
      (item) => item.dataset.scrollRow === restore.key,
    );
    element.scrollTop = anchor && restore.offset !== undefined
      ? element.scrollTop + anchor.getBoundingClientRect().top - restore.offset
      : element.scrollHeight - restore.height + restore.top;
  }, [items, state?.loadingOlder]);

  const triggerLoadOlder = useCallback(async () => {
    if (loadingOlderRef.current) return;
    const current = latestStateRef.current;
    if (
      !current ||
      !current.initialized ||
      current.loading ||
      current.loadingOlder ||
      !current.hasMore
    ) {
      return;
    }
    const element = scrollRef.current;
    if (element) {
      restoreScrollRef.current = captureAnchor(element);
    }
    loadingOlderRef.current = true;
    try {
      await loadOlderMessages(conversation.id);
    } finally {
      loadingOlderRef.current = false;
    }
  }, [conversation.id, loadOlderMessages]);

  // Infinite scroll upward via IntersectionObserver on the top sentinel.
  useEffect(() => {
    const sentinel = topSentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || !state?.initialized || !state.hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void triggerLoadOlder();
        }
      },
      { root, rootMargin: "160px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [state?.hasMore, state?.initialized, triggerLoadOlder]);

  const jumpToLatest = useCallback(async () => {
    if (latestStateRef.current?.hasNewer) {
      pendingLatestScrollRef.current = true;
      await reloadLatestMessages(conversation.id);
      const element = scrollRef.current;
      if (element && latestStateRef.current && !latestStateRef.current.hasNewer) {
        // State updated in the same tick; the effect above also covers async commits.
        scrollToBottom("auto");
        atBottomRef.current = true;
        setAtBottomState(true);
        setAtBottom(conversation.id, true);
        setNewCount(0);
        onViewedLatest(conversation.id);
      }
      return;
    }
    scrollToBottom("smooth");
    atBottomRef.current = true;
    setAtBottomState(true);
    setAtBottom(conversation.id, true);
    setNewCount(0);
    onViewedLatest(conversation.id);
  }, [
    conversation.id,
    onViewedLatest,
    reloadLatestMessages,
    scrollToBottom,
    setAtBottom,
  ]);

  const handleJumpToReply = useCallback(
    (messageId: string) => {
      void jumpToMessage(conversation.id, messageId);
    },
    [conversation.id, jumpToMessage],
  );

  const typingNames = useMemo(() => {
    const room = typingByConversation[conversation.id];
    if (!room) return [];
    const now = Date.now();
    return Object.values(room)
      .filter((entry) => entry.expiresAt > now)
      .map((entry) => entry.name);
  }, [typingByConversation, conversation.id]);

  const isGroup = conversation.type === "group";
  const currentId = currentUserId ?? "";

  if (!initialized) {
    if (state?.error) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-muted/20 px-6 text-center">
          <p role="alert" className="max-w-sm text-sm text-destructive">
            {state.error}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reloadLatestMessages(conversation.id)}
            className="gap-1.5"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Try again
          </Button>
        </div>
      );
    }
    return (
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 bg-muted/20 p-5"
        role="status"
        aria-label="Loading messages"
      >
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className={cn(
              "flex max-w-[70%] animate-pulse flex-col gap-1.5",
              row % 2 === 0 ? "self-start" : "self-end items-end",
            )}
          >
            <div className="h-12 w-48 rounded-2xl bg-muted sm:w-64" />
            <div className="h-2 w-12 rounded bg-muted/70" />
          </div>
        ))}
      </div>
    );
  }

  const showLatestPill = state?.hasNewer || !atBottom || newCount > 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-muted/20">
      {state?.hasNewer && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-accent/60 px-4 py-1.5 text-xs text-accent-foreground">
          <span>You are viewing earlier messages.</span>
          <button
            type="button"
            onClick={() => void jumpToLatest()}
            className="rounded font-medium underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Jump to latest messages
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        tabIndex={0}
        role="log"
        aria-label="Message history"
        aria-live="polite"
        aria-relevant="additions"
        className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
      >
        {state?.hasMore && (
          <div ref={topSentinelRef} className="flex justify-center pb-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void triggerLoadOlder()}
              disabled={state.loadingOlder}
              className="h-7 gap-1.5 text-xs"
            >
              {state.loadingOlder && (
                <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
              )}
              {state.loadingOlder ? "Loading older messages..." : "Load older messages"}
            </Button>
          </div>
        )}

        {!items.length ? (
          <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
              <MessageCircle className="size-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-foreground">No messages yet</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {isGroup
                ? "Start the conversation in this private channel."
                : "Say hello and start the conversation."}
            </p>
          </div>
        ) : (
          items.map((message, index) => {
            const previous = index > 0 ? items[index - 1] : undefined;
            const newDay =
              !previous ||
              !isSameCalendarDay(previous.createdAt, message.createdAt);
            const isSystem = message.messageType === "system";
            const continuation =
              !newDay &&
              !!previous &&
              !isSystem &&
              previous.messageType !== "system" &&
              previous.senderId === message.senderId &&
              new Date(message.createdAt).getTime() -
                new Date(previous.createdAt).getTime() <
                GROUP_WINDOW_MS;
            return (
              <div
                key={message.clientMessageId ? `${message.senderId}:${message.clientMessageId}` : message.id}
                data-scroll-row={message.id}
              >
                {newDay && (
                  <div className="my-3 flex items-center gap-3" role="separator">
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                    <span className="rounded-full border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {formatDaySeparator(message.createdAt)}
                    </span>
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  </div>
                )}
                {openingUnreadId === message.id && (
                  <div data-unread-boundary role="separator" aria-label="Unread messages"
                    className="my-2 flex items-center gap-2 text-xs font-medium text-primary before:h-px before:flex-1 before:bg-primary/30 after:h-px after:flex-1 after:bg-primary/30">
                    Unread messages
                  </div>
                )}
                <MessageBubble
                  message={message}
                  conversationId={conversation.id}
                  isOwn={message.senderId === currentId}
                  isGroup={isGroup}
                  showAvatar={!continuation || openingUnreadId === message.id}
                  showSenderName={isGroup && (!continuation || openingUnreadId === message.id)}
                  isContinuation={continuation && openingUnreadId !== message.id}
                  members={conversation.members}
                  currentUserId={currentId}
                  highlighted={highlightMessageId === message.id}
                  onReply={onReply}
                  onJumpToReply={handleJumpToReply}
                />
              </div>
            );
          })
        )}
        <div className="h-2" aria-hidden="true" />
      </div>

      {showLatestPill && (
        <div className="pointer-events-none absolute inset-x-0 bottom-8 z-10 flex justify-center px-4">
          <button
            type="button"
            onClick={() => void jumpToLatest()}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={
              state?.hasNewer
                ? "Jump to latest messages"
                : newCount > 0
                  ? `${newCount} new ${newCount === 1 ? "message" : "messages"}`
                  : "Scroll to latest messages"
            }
          >
            <ArrowDown className="size-3.5" aria-hidden="true" />
            {state?.hasNewer
              ? "Jump to latest messages"
              : newCount > 0
                ? `${newCount} new ${newCount === 1 ? "message" : "messages"}`
                : "Scroll to latest"}
          </button>
        </div>
      )}

      <div className="h-6 shrink-0 bg-muted/20">
        <TypingIndicator names={typingNames} />
      </div>
    </div>
  );
}
