"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Loader2,
  MessageCircleOff,
  RefreshCw,
} from "lucide-react";
import { useDiscuss, type UiMessage } from "@/context/DiscussContext";
import { Button } from "@/components/ui/button";
import {
  ConversationSidebar,
} from "./ConversationSidebar";
import { ConversationHeader } from "./ConversationHeader";
import { EmptyConversationState } from "./EmptyConversationState";
import { MessageComposer, type ComposerReplyTarget } from "./MessageComposer";
import { MessageList } from "./MessageList";
import { NewConversationModal } from "./NewConversationModal";
import { CreateGroupModal } from "./CreateGroupModal";
import { GroupMembersDialog } from "./GroupMembersDialog";
import { StarredMessagesView } from "./StarredMessagesView";

export function DiscussWorkspace() {
  const {
    loadingContext,
    available,
    contextError,
    retryContext,
    companyId,
    conversations,
    conversationsLoaded,
    selectedConversationId,
    selectedConversation,
    selectConversation,
    presenceByUser,
    currentUserId,
    connectionState,
    notify,
    messagesByConversation,
  } = useDiscuss();

  const searchParams = useSearchParams();
  const initialConversationRef = useRef<string | null>(searchParams.get("c"));
  const [initialResolved, setInitialResolved] = useState(
    !initialConversationRef.current,
  );
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ComposerReplyTarget | null>(
    null,
  );
  const viewportRef = useRef<HTMLDivElement | null>(null);

  // Some mobile browsers resize only the visual viewport for the keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    const workspace = viewportRef.current;
    if (!viewport || !workspace || !available || !companyId) return;
    const resize = () => {
      if (viewport.scale === 1 && window.innerHeight - viewport.height > 80) {
        workspace.style.setProperty("--discuss-keyboard-height", `${viewport.height}px`);
      } else workspace.style.removeProperty("--discuss-keyboard-height");
    };
    viewport.addEventListener("resize", resize);
    resize();
    return () => {
      viewport.removeEventListener("resize", resize);
      workspace.style.removeProperty("--discuss-keyboard-height");
    };
  }, [available, companyId, loadingContext]);

  // Apply an initial ?c=<conversationId> deep link once conversations load.
  useEffect(() => {
    if (initialResolved || !conversationsLoaded) return;
    const requestedId = initialConversationRef.current;
    if (requestedId) {
      const exists = conversations.some(
        (conversation) => conversation.id === requestedId,
      );
      if (exists) {
        selectConversation(requestedId);
      } else {
        notify(
          "That conversation is not available in the selected company.",
          "info",
        );
      }
    }
    setInitialResolved(true);
  }, [
    conversations,
    conversationsLoaded,
    initialResolved,
    notify,
    selectConversation,
  ]);

  // If the selected conversation disappears (removed / company switch), clear state.
  useEffect(() => {
    if (!selectedConversationId || !conversationsLoaded) return;
    const exists = conversations.some(
      (conversation) => conversation.id === selectedConversationId,
    );
    if (!exists) selectConversation(null);
  }, [conversations, conversationsLoaded, selectConversation, selectedConversationId]);

  // Keep the URL in sync with the active conversation for shareable deep links.
  useEffect(() => {
    if (!initialResolved || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (selectedConversationId) {
      url.searchParams.set("c", selectedConversationId);
    } else {
      url.searchParams.delete("c");
    }
    const next = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) {
      window.history.replaceState(null, "", next);
    }
  }, [initialResolved, selectedConversationId]);

  useEffect(() => {
    setReplyTarget(null);
    setMembersOpen(false);
    if (selectedConversationId) setStarredOpen(false);
  }, [selectedConversationId]);

  useEffect(() => {
    setStarredOpen(false);
    setNewMessageOpen(false);
    setCreateGroupOpen(false);
  }, [companyId]);

  const handleReply = useCallback((message: UiMessage) => {
    setReplyTarget({
      id: message.id,
      senderId: message.senderId,
      senderName: message.sender.name?.trim() || message.sender.login || "User",
      excerpt: message.content,
    });
  }, []);

  const handleCancelReply = useCallback(() => setReplyTarget(null), []);

  const handleBack = useCallback(() => {
    setStarredOpen(false);
    selectConversation(null);
  }, [selectConversation]);

  if (loadingContext) {
    return (
      <div
        data-workspace
        className="discuss-root flex h-full min-h-0 items-center justify-center bg-background text-foreground"
        role="status"
        aria-label="Loading Discuss"
      >
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  if (contextError) {
    return (
      <div
        data-workspace
        className="discuss-root flex h-full min-h-0 flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground"
      >
        <p role="alert" className="max-w-sm text-sm text-destructive">
          {contextError}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={retryContext}
            className="gap-1.5"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
          <Button asChild variant="ghost">
            <Link href="/web">Back to apps</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!available || !companyId) {
    return (
      <div
        data-workspace
        className="discuss-root flex h-full min-h-0 flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground"
      >
        <div className="flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <MessageCircleOff className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold">Discuss is not available</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Your account does not have Discuss access in any active company. Ask
          your administrator to enable the Discuss app for one of your access
          groups, then try again.
        </p>
        <Button asChild variant="outline" className="gap-1.5">
          <Link href="/web">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to apps
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      data-workspace
      className="discuss-root flex h-[var(--discuss-keyboard-height,100%)] min-h-0 w-full overflow-hidden bg-background text-foreground"
    >
      <aside
        className={`min-h-0 w-full shrink-0 border-r md:flex md:w-[320px] lg:w-[340px] ${
          selectedConversationId || starredOpen ? "hidden md:flex" : "flex"
        }`}
      >
        <ConversationSidebar
          onNewMessage={() => setNewMessageOpen(true)}
          onCreateGroup={() => setCreateGroupOpen(true)}
          onSelected={() => setStarredOpen(false)}
          starredOpen={starredOpen}
          onOpenStarred={() => { selectConversation(null); setStarredOpen(true); }}
        />
      </aside>

      <section
        className={`min-h-0 min-w-0 flex-1 flex-col ${
          selectedConversationId || starredOpen ? "flex" : "hidden md:flex"
        }`}
      >
        {starredOpen ? (
          <StarredMessagesView key={companyId} companyId={companyId} onBack={handleBack}
            onOpen={(id, messageId) => { setStarredOpen(false); selectConversation(id, messageId); }} />
        ) : selectedConversation ? (
          <>
            <ConversationHeader
              conversation={selectedConversation}
              currentUserId={currentUserId}
              presenceByUser={presenceByUser}
              onOpenMembers={() => setMembersOpen(true)}
              onBack={handleBack}
              connectionState={connectionState}
            />
            <MessageList
              key={selectedConversation.id}
              conversation={selectedConversation}
              onReply={handleReply}
            />
            <MessageComposer
              key={`composer:${selectedConversation.id}`}
              conversationId={selectedConversation.id}
              replyTarget={replyTarget && !messagesByConversation[selectedConversation.id]?.items.some(
                (item) => item.id === replyTarget.id && item.isDeleted,
              ) ? replyTarget : null}
              onCancelReply={handleCancelReply}
            />
          </>
        ) : (
          <EmptyConversationState
            onNewMessage={() => setNewMessageOpen(true)}
            onCreateGroup={() => setCreateGroupOpen(true)}
          />
        )}
      </section>

      <NewConversationModal open={newMessageOpen} onOpenChange={setNewMessageOpen} />
      <CreateGroupModal open={createGroupOpen} onOpenChange={setCreateGroupOpen} />
      <GroupMembersDialog open={membersOpen} onOpenChange={setMembersOpen} />
    </div>
  );
}
