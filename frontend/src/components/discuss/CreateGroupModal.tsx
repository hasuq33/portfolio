"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, Loader2, Search, UsersRound, X } from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import type { DiscussUser } from "@/lib/discuss";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { DiscussAvatar } from "./DiscussAvatar";
import { useDebouncedValue } from "./use-debounced-value";

const MAX_NAME = 120;
const MAX_DESCRIPTION = 500;

export function CreateGroupModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    currentUserId,
    searchEligibleUsers,
    createGroup,
    selectConversation,
    notify,
  } = useDiscuss();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [results, setResults] = useState<DiscussUser[]>([]);
  const [selected, setSelected] = useState<Record<string, DiscussUser>>({});
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDescription("");
    setQuery("");
    setSelected({});
    setError(null);
    setSubmitting(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seq = ++requestSeqRef.current;
    let cancelled = false;
    setLoadingUsers(true);
    searchEligibleUsers(debouncedQuery)
      .then((list) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setResults(list.filter((user) => user.id !== currentUserId));
      })
      .catch(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setResults([]);
        setError("People could not be loaded. Please try again.");
      })
      .finally(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setLoadingUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUserId, debouncedQuery, open, searchEligibleUsers]);

  const selectedList = useMemo(() => Object.values(selected), [selected]);
  const trimmedName = name.trim();
  const nameInvalid = !trimmedName || trimmedName.length > MAX_NAME;
  const descriptionTooLong = description.length > MAX_DESCRIPTION;
  const canSubmit =
    !nameInvalid &&
    !descriptionTooLong &&
    selectedList.length >= 1 &&
    !submitting;

  const toggle = (user: DiscussUser) => {
    setSelected((previous) => {
      if (previous[user.id]) {
        const next = { ...previous };
        delete next[user.id];
        return next;
      }
      return { ...previous, [user.id]: user };
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const conversation = await createGroup({
        name: trimmedName,
        ...(description.trim() ? { description: description.trim() } : {}),
        memberIds: selectedList.map((user) => user.id),
      });
      selectConversation(conversation.id);
      notify("Private channel created", "success");
      onOpenChange(false);
    } catch (failure) {
      const message =
        failure instanceof Error && failure.message
          ? failure.message
          : "The private channel could not be created.";
      setError(message);
      notify(message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark:bg-gray-900 sm:max-w-lg">
        <form onSubmit={handleSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UsersRound className="size-4" aria-hidden="true" />
              Create private channel
            </DialogTitle>
            <DialogDescription>
              Private channels are visible only to invited members. New members
              only see messages sent after they join.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <label
              htmlFor="discuss-group-name"
              className="text-xs font-medium text-foreground"
            >
              Channel name
            </label>
            <Input
              id="discuss-group-name"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Sales coordination"
              maxLength={MAX_NAME}
              aria-invalid={name.length > MAX_NAME}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="discuss-group-description"
              className="text-xs font-medium text-foreground"
            >
              Description <span className="text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="discuss-group-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is this channel about?"
              rows={2}
              className="min-h-16"
              aria-invalid={descriptionTooLong}
            />
            <p
              className={cn(
                "text-right text-[11px] tabular-nums",
                descriptionTooLong
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {description.length}/{MAX_DESCRIPTION}
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-foreground">
              Members{" "}
              <span className="text-muted-foreground">(at least one)</span>
            </span>
            {selectedList.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Selected members">
                {selectedList.map((user) => (
                  <span
                    key={user.id}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted/60 py-0.5 pl-1 pr-1.5 text-xs text-foreground"
                  >
                    <DiscussAvatar user={user} size="sm" className="size-5 text-[9px]" />
                    <span className="truncate">
                      {user.name?.trim() || user.login}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggle(user)}
                      aria-label={`Remove ${user.name?.trim() || user.login}`}
                      className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search people to add"
                aria-label="Search people to add to the channel"
                className="pl-8"
              />
            </div>
            <div
              className="min-h-28 max-h-52 overflow-y-auto overflow-x-hidden rounded-lg border"
              aria-busy={loadingUsers}
            >
              {loadingUsers ? (
                <div
                  role="status"
                  className="flex items-center justify-center gap-2 px-4 py-6 text-xs text-muted-foreground"
                >
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Loading people...
                </div>
              ) : !results.length ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {query.trim()
                    ? `No eligible people match "${query.trim()}".`
                    : "No other colleagues are eligible to chat in this company."}
                </p>
              ) : (
                <ul className="divide-y" aria-label="Eligible people">
                  {results.map((user) => {
                    const isSelected = Boolean(selected[user.id]);
                    return (
                      <li key={user.id}>
                        <button
                          type="button"
                          onClick={() => toggle(user)}
                          aria-pressed={isSelected}
                          className={cn(
                            "flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none",
                            isSelected && "bg-accent/50",
                          )}
                        >
                          <DiscussAvatar user={user} size="sm" />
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
                          <span
                            className={cn(
                              "inline-flex size-5 shrink-0 items-center justify-center rounded border",
                              isSelected
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input text-transparent",
                            )}
                            aria-hidden="true"
                          >
                            <Check className="size-3.5" />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit} className="gap-2">
              {submitting && (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              )}
              Create channel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
