"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Loader2,
  Search,
  Shield,
  UserMinus,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import type { DiscussMember, DiscussUser } from "@/lib/discuss";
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

const ROLE_LABEL: Record<DiscussMember["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

export function GroupMembersDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    selectedConversation,
    currentUserId,
    addMembers,
    removeMember,
    searchEligibleUsers,
    refreshSelectedConversation,
    notify,
  } = useDiscuss();
  const [mode, setMode] = useState<"list" | "add">("list");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [candidates, setCandidates] = useState<DiscussUser[]>([]);
  const [selectedAdd, setSelectedAdd] = useState<Record<string, DiscussUser>>(
    {},
  );
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const conversationId = selectedConversation?.id ?? null;
  const isGroup = selectedConversation?.type === "group";
  const members = useMemo(
    () => selectedConversation?.members ?? [],
    [selectedConversation],
  );

  useEffect(() => {
    if (!open) return;
    setMode("list");
    setQuery("");
    setSelectedAdd({});
    setConfirmRemoveId(null);
    setError(null);
    setBusyId(null);
  }, [open, conversationId]);

  const memberIds = useMemo(
    () => new Set(members.map((member) => member.id)),
    [members],
  );

  useEffect(() => {
    if (!open || mode !== "add") return;
    const seq = ++requestSeqRef.current;
    let cancelled = false;
    setLoadingCandidates(true);
    searchEligibleUsers(debouncedQuery)
      .then((list) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setCandidates(
          list.filter(
            (user) => user.id !== currentUserId && !memberIds.has(user.id),
          ),
        );
      })
      .catch(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setCandidates([]);
        setError("People could not be loaded. Please try again.");
      })
      .finally(() => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setLoadingCandidates(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUserId, debouncedQuery, memberIds, mode, open, searchEligibleUsers]);

  const currentMember = members.find((member) => member.id === currentUserId);
  const canManage =
    currentMember?.role === "owner" || currentMember?.role === "admin";

  const canRemove = (member: DiscussMember) => {
    if (!canManage || member.id === currentUserId) return false;
    if (member.role === "owner") return false;
    if (currentMember?.role === "admin" && member.role !== "member") {
      return false;
    }
    return true;
  };

  const handleRemove = async (member: DiscussMember) => {
    if (busyId) return;
    setBusyId(member.id);
    setError(null);
    try {
      await removeMember(member.id);
      setConfirmRemoveId(null);
      notify(
        `${member.name?.trim() || member.login} was removed from the channel`,
        "info",
      );
    } catch (failure) {
      const message =
        failure instanceof Error && failure.message
          ? failure.message
          : "The member could not be removed.";
      setError(message);
      notify(message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const selectedAddList = useMemo(
    () => Object.values(selectedAdd),
    [selectedAdd],
  );

  const handleAdd = async () => {
    if (!selectedAddList.length || adding) return;
    setAdding(true);
    setError(null);
    try {
      await addMembers(selectedAddList.map((user) => user.id));
      try {
        await refreshSelectedConversation();
      } catch {
        // The socket member update will refresh the list on the next event.
      }
      notify(
        `${selectedAddList.length} ${selectedAddList.length === 1 ? "member" : "members"} added`,
        "success",
      );
      setSelectedAdd({});
      setQuery("");
      setMode("list");
    } catch (failure) {
      const message =
        failure instanceof Error && failure.message
          ? failure.message
          : "The members could not be added.";
      setError(message);
      notify(message, "error");
    } finally {
      setAdding(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark:bg-gray-900 sm:max-w-md">
        {!isGroup || !selectedConversation ? (
          <>
            <DialogHeader>
              <DialogTitle>Channel members</DialogTitle>
              <DialogDescription>
                Members are only available for private channels.
              </DialogDescription>
            </DialogHeader>
          </>
        ) : mode === "list" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <UsersRound className="size-4" aria-hidden="true" />
                {selectedConversation.name || "Private channel"} members
              </DialogTitle>
              <DialogDescription>
                {members.length}{" "}
                {members.length === 1 ? "member" : "members"} can read messages
                sent while they are a member.
              </DialogDescription>
            </DialogHeader>

            {canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setError(null);
                  setMode("add");
                }}
                className="w-full justify-center gap-1.5"
              >
                <UserPlus className="size-3.5" aria-hidden="true" />
                Add members
              </Button>
            )}

            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}

            <ul
              className="max-h-80 divide-y overflow-y-auto overflow-x-hidden rounded-lg border"
              aria-label="Channel members"
            >
              {members.map((member) => {
                const name = member.name?.trim() || member.login;
                const removable = canRemove(member);
                const busy = busyId === member.id;
                return (
                  <li
                    key={member.id}
                    className="flex items-center gap-3 px-3 py-2.5"
                  >
                    <DiscussAvatar
                      user={member}
                      size="md"
                      online={member.online}
                      showPresence
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {name}
                        {member.id === currentUserId && (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            (you)
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {member.jobTitle
                          ? `${member.jobTitle} · ${member.login}`
                          : member.login}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                        member.role === "member"
                          ? "text-muted-foreground"
                          : "border-primary/30 bg-accent text-accent-foreground",
                      )}
                    >
                      {member.role !== "member" && (
                        <Shield className="size-3" aria-hidden="true" />
                      )}
                      {ROLE_LABEL[member.role]}
                    </span>
                    {confirmRemoveId === member.id ? (
                      <span className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => void handleRemove(member)}
                          disabled={busy}
                        >
                          {busy ? (
                            <Loader2
                              className="size-3 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            "Remove"
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => setConfirmRemoveId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </Button>
                      </span>
                    ) : removable ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setConfirmRemoveId(member.id)}
                        aria-label={`Remove ${name} from channel`}
                        title="Remove from channel"
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <UserMinus className="size-4" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {!canManage && (
              <p className="text-[11px] text-muted-foreground">
                Only the channel owner or an admin can add or remove members.
              </p>
            )}
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <UserPlus className="size-4" aria-hidden="true" />
                Add members
              </DialogTitle>
              <DialogDescription>
                New members only see messages sent after they join.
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
                placeholder="Search eligible people"
                aria-label="Search eligible people to add"
                className="pl-8"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}

            <div
              className="min-h-32 max-h-64 overflow-y-auto overflow-x-hidden rounded-lg border"
              aria-busy={loadingCandidates}
            >
              {loadingCandidates ? (
                <div
                  role="status"
                  className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-muted-foreground"
                >
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Loading people...
                </div>
              ) : !candidates.length ? (
                <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                  {query.trim()
                    ? `No eligible people match "${query.trim()}".`
                    : "Everyone eligible is already in this channel."}
                </p>
              ) : (
                <ul className="divide-y" aria-label="People available to add">
                  {candidates.map((user) => {
                    const isSelected = Boolean(selectedAdd[user.id]);
                    return (
                      <li key={user.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedAdd((previous) => {
                              if (previous[user.id]) {
                                const next = { ...previous };
                                delete next[user.id];
                                return next;
                              }
                              return { ...previous, [user.id]: user };
                            })
                          }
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

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setMode("list");
                  setSelectedAdd({});
                  setError(null);
                }}
                disabled={adding}
              >
                Back
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleAdd()}
                disabled={!selectedAddList.length || adding}
                className="gap-1.5"
              >
                {adding && (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                )}
                {selectedAddList.length
                  ? `Add ${selectedAddList.length} ${selectedAddList.length === 1 ? "member" : "members"}`
                  : "Add members"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
