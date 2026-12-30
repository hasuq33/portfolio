"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MessageSquarePlus, Search } from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import type { DiscussUser } from "@/lib/discuss";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { DiscussAvatar } from "./DiscussAvatar";
import { useDebouncedValue } from "./use-debounced-value";

export function NewConversationModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    conversations,
    currentUserId,
    companyId,
    presenceByUser,
    searchEligibleUsers,
    createDirect,
    selectConversation,
    notify,
  } = useDiscuss();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [users, setUsers] = useState<DiscussUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setError(null);
    setBusyUserId(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seq = ++requestSeqRef.current;
    let cancelled = false;
    setLoading(true);
    setError(null);
    searchEligibleUsers(debouncedQuery)
      .then((list) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setUsers(list.filter((user) => user.id !== currentUserId));
      })
      .catch(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setUsers([]);
        setError("People could not be loaded. Please try again.");
      })
      .finally(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, currentUserId, debouncedQuery, open, searchEligibleUsers]);

  const existingDirectByUser = useMemo(() => {
    const map = new Map<string, string>();
    for (const conversation of conversations) {
      if (conversation.type !== "direct") continue;
      const other = conversation.members.find(
        (member) => member.id !== currentUserId,
      );
      if (other) map.set(other.id, conversation.id);
    }
    return map;
  }, [conversations, currentUserId]);

  const handleSelect = async (user: DiscussUser) => {
    if (busyUserId) return;
    const existing = existingDirectByUser.get(user.id);
    if (existing) {
      selectConversation(existing);
      onOpenChange(false);
      return;
    }
    setBusyUserId(user.id);
    setError(null);
    try {
      const conversation = await createDirect(user.id);
      selectConversation(conversation.id);
      onOpenChange(false);
    } catch (failure) {
      const message =
        failure instanceof Error && failure.message
          ? failure.message
          : "The conversation could not be created.";
      setError(message);
      notify(message, "error");
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark:bg-gray-900 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquarePlus className="size-4" aria-hidden="true" />
            New message
          </DialogTitle>
          <DialogDescription>
            Start a private direct conversation with a colleague in this
            company.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people by name or login"
            aria-label="Search eligible people"
            className="pl-8"
          />
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <div
          className="min-h-36 max-h-72 overflow-y-auto overflow-x-hidden rounded-lg border"
          aria-busy={loading}
        >
          {loading && !users.length ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Loading people...
            </div>
          ) : loading && users.length ? (
            <div className="space-y-1 p-1.5" aria-hidden="true">
              {users.slice(0, 4).map((user) => (
                <div
                  key={user.id}
                  className="flex animate-pulse items-center gap-3 rounded-lg p-2"
                >
                  <div className="size-9 rounded-full bg-muted" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-1/2 rounded bg-muted" />
                    <div className="h-2.5 w-1/3 rounded bg-muted/70" />
                  </div>
                </div>
              ))}
            </div>
          ) : !users.length ? (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">
              {query.trim()
                ? `No eligible people match "${query.trim()}".`
                : "No other colleagues are eligible to chat in this company."}
            </p>
          ) : (
            <ul className="divide-y" aria-label="Eligible people">
              {users.map((user) => {
                const existing = existingDirectByUser.get(user.id);
                const busy = busyUserId === user.id;
                return (
                  <li key={user.id}>
                    <button
                      type="button"
                      onClick={() => void handleSelect(user)}
                      disabled={Boolean(busyUserId) || loading}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none disabled:opacity-60",
                      )}
                    >
                      <DiscussAvatar user={user} size="md" showPresence online={presenceByUser[user.id] ?? user.online ?? false} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {user.name?.trim() || user.login}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {user.jobTitle
                            ? `${user.jobTitle} · ${user.login}`
                            : user.login}
                        </span>
                      </span>
                      {busy ? (
                        <Loader2
                          className="size-4 animate-spin text-muted-foreground"
                          aria-label="Opening conversation"
                        />
                      ) : (
                        <span className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {existing ? "Open" : "Message"}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">
            Only you and the recipient can read a direct message.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
