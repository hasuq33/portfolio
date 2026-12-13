"use client";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { recordApi } from "@/lib/record-api";
import { useLive } from "./live";

export interface ActivitySummary {
  _id: string;
  canSchedule: boolean;
  overdue: number;
  today: number;
  upcoming: number;
  next?: { icon: string; summary: string; dueDate: string };
}
type Feed = {
  model: string;
  summaries: Record<string, ActivitySummary | null>;
  subscribe: (id: string) => () => void;
  refresh: (id?: string) => void;
};
export const ActivityFeedContext = createContext<Feed | null>(null);

// One subscription and a bounded batch of visible IDs per collection, even
// when independent Kanban lanes mount or load more cards at different times.
export function ActivityFeed({
  model,
  companyId,
  children,
}: {
  model: string;
  companyId: string;
  children: ReactNode;
}) {
  const [summaries, setSummaries] = useState<Feed["summaries"]>({});
  const mounted = useRef(new Map<string, number>());
  const queue = useRef(new Set<string>());
  const latest = useRef(new Map<string, symbol>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refresh = useCallback(
    (id?: string) => {
      if (id && !mounted.current.has(id)) return;
      if (id) queue.current.add(id);
      else for (const key of mounted.current.keys()) queue.current.add(key);
      if (timer.current !== undefined) return;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        const pending = [...queue.current].filter((key) =>
          mounted.current.has(key),
        );
        queue.current.clear();
        while (pending.length) {
          const ids = pending.splice(0, 100),
            token = Symbol();
          for (const key of ids) latest.current.set(key, token);
          const commit = (rows: ActivitySummary[]) => {
            const index = new Map(rows.map((row) => [row._id, row]));
            const updates = ids
              .filter(
                (key) =>
                  latest.current.get(key) === token && mounted.current.has(key),
              )
              .map((key) => [key, index.get(key) ?? null] as const);
            if (updates.length)
              setSummaries((old) => ({
                ...old,
                ...Object.fromEntries(updates),
              }));
          };
          void recordApi<ActivitySummary[]>(
            "/communication/activities/" + model + "/summary",
            { ids },
            "POST",
            companyId,
          )
            .then(commit)
            .catch(() => commit([]));
        }
      }, 40);
    },
    [model, companyId],
  );
  const subscribe = useCallback(
    (id: string) => {
      const count = mounted.current.get(id) ?? 0;
      mounted.current.set(id, count + 1);
      if (!count) refresh(id);
      return () => {
        const remaining = (mounted.current.get(id) ?? 1) - 1;
        if (remaining > 0) {
          mounted.current.set(id, remaining);
          return;
        }
        mounted.current.delete(id);
        latest.current.delete(id);
        queue.current.delete(id);
        setSummaries((old) => {
          if (!(id in old)) return old;
          const next = { ...old };
          delete next[id];
          return next;
        });
      };
    },
    [refresh],
  );
  const offline = useRef(false);
  useLive(model, undefined, (signal) => {
    if (signal.event === "offline") offline.current = true;
    if (signal.event === "ready" && offline.current) {
      offline.current = false;
      refresh();
    }
    if (signal.event.startsWith("chatter.activity.")) refresh(signal.id);
  });
  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    // Recalculate calendar categories on long-lived boards after local midnight.
    const dayCheck = setInterval(
      () => {
        if (!document.hidden) refresh();
      },
      5 * 60 * 1000,
    );
    return () => {
      clearInterval(dayCheck);
      clearTimeout(timer.current);
      timer.current = undefined;
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  const value = useMemo(
    () => ({ model, summaries, refresh, subscribe }),
    [model, summaries, refresh, subscribe],
  );
  return (
    <ActivityFeedContext.Provider value={value}>
      {children}
    </ActivityFeedContext.Provider>
  );
}
