"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDiscuss } from "@/context/DiscussContext";
import { formatConversationTimestamp } from "@/lib/discuss-format";
import { getStarredDiscussMessages, setDiscussStar, type StarredMessage } from "@/lib/discuss";
import { DiscussAvatar } from "./DiscussAvatar";

export function StarredMessagesView({ companyId, onBack, onOpen }: {
  companyId: string;
  onBack: () => void;
  onOpen: (conversationId: string, messageId: string) => void;
}) {
  const { conversations, currentUserId, starredVersion, reconcileMessages, invalidateStars, notify } = useDiscuss();
  const [items, setItems] = useState<StarredMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [working, setWorking] = useState<string | null>(null);
  const [pageCursor, setPageCursor] = useState<string>();

  useEffect(() => {
    setPageCursor(undefined);
    setItems([]);
    setCursor(null);
  }, [companyId, starredVersion]);

  useEffect(() => {
    let disposed = false;
    setPending(true);
    setError(undefined);
    getStarredDiscussMessages(companyId, pageCursor)
      .then((page) => {
        if (disposed) return;
        setItems((previous) => pageCursor
          ? [...new Map([...previous, ...page.messages].map((item) => [item.id, item])).values()]
          : page.messages);
        setCursor(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (!disposed) setError(failure instanceof Error ? failure.message : "Starred messages could not be loaded.");
      })
      .finally(() => { if (!disposed) setPending(false); });
    return () => { disposed = true; };
  }, [companyId, pageCursor, retry, starredVersion]);

  const known = new Map(conversations.map((item) => [item.id, item]));
  const visible = items.filter((item) => known.has(item.conversationId));
  return (
    <>
      <header className="flex h-16 shrink-0 items-center gap-2 border-b px-3 sm:px-5">
        <Button type="button" variant="ghost" size="icon" onClick={onBack} aria-label="Back to conversations" className="md:hidden">
          <ArrowLeft className="size-5" />
        </Button>
        <Star className="size-5 text-muted-foreground" aria-hidden="true" />
        <div><h2 className="text-sm font-semibold">Starred messages</h2><p className="text-xs text-muted-foreground">Private to you</p></div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
        {error && <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
          {error}<Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Try again</Button>
        </div>}
        {!visible.length && !pending && !error && <div className="py-12 text-center text-sm text-muted-foreground">Star a message to find it here later.</div>}
        <ul className="mx-auto max-w-3xl divide-y" aria-label="Starred messages">
          {visible.map((item) => {
            const conversation = known.get(item.conversationId);
            const title = item.conversationName || conversation?.members.find((person) => person.id !== currentUserId)?.name || "Conversation";
            return <li key={item.id} className="flex items-start gap-1 py-1">
              <button type="button" onClick={() => onOpen(item.conversationId, item.id)}
                className="flex min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                <DiscussAvatar user={item.sender} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <strong>{item.sender.name}</strong>
                    <span className="text-muted-foreground">{title}</span>
                    <time className="ml-auto text-muted-foreground" dateTime={item.createdAt}>{formatConversationTimestamp(item.createdAt)}</time>
                  </span>
                  <span className="mt-1 block text-sm [overflow-wrap:anywhere]">{item.preview}</span>
                </span>
              </button>
              <Button size="icon-sm" variant="ghost" type="button" title="Unstar message" aria-label="Unstar message" disabled={Boolean(working)}
                onClick={async () => {
                  setWorking(item.id);
                  try {
                    const result = await setDiscussStar(companyId, item.conversationId, item.id, false);
                    reconcileMessages(companyId, item.conversationId, [result]);
                    setItems((previous) => previous.filter((entry) => entry.id !== item.id));
                    invalidateStars();
                  } catch (failure) {
                    notify(failure instanceof Error ? failure.message : "Message could not be unstarred.", "error");
                  } finally { setWorking(null); }
                }}><Star className="size-4 fill-current" aria-hidden="true" /></Button>
            </li>;
          })}
        </ul>
        {pending && <p role="status" className="py-4 text-center text-xs text-muted-foreground">Loading starred messages…</p>}
        {cursor && !pending && !error && <div className="mt-4 flex justify-center">
          <Button size="sm" variant="outline" onClick={() => setPageCursor(cursor)}>Load more</Button>
        </div>}
      </div>
    </>
  );
}
