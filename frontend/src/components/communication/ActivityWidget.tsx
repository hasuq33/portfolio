"use client";
import { useContext, useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  Check,
  Clock3,
  Loader2,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useUser } from "@/context/UserContext";
import { recordApi } from "@/lib/record-api";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { ActivityFeedContext } from "./ActivityFeed";
import {
  ActivityDialog,
  type ActivityAction,
  type ActivityContext,
} from "./ActivityDialog";
import { ActivityIcon, DueDate } from "./activity-icons";
import { useLive } from "./live";

export function ActivityWidget({
  recordId,
  name,
  disabled = false,
}: {
  recordId: string;
  name: string;
  disabled?: boolean;
}) {
  const feed = useContext(ActivityFeedContext);
  const subscribe = feed?.subscribe;
  useEffect(() => subscribe?.(recordId), [subscribe, recordId]);
  const summary = feed?.summaries[recordId];
  const { user } = useUser();
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ActivityContext>();
  const [error, setError] = useState("");
  const [action, setAction] = useState<ActivityAction>();
  const queuedAction = useRef<ActivityAction | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Wait for Radix to release the menu's focus scope before moving focus
  // into the editor. Otherwise the menu can reclaim it while the user types.
  const choose = (next: ActivityAction) => {
    queuedAction.current = next;
  };
  const sequence = useRef(0);
  const base = "/communication/thread/" + feed?.model + "/" + recordId;
  const details = async (schedule = false) => {
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const next = await recordApi<ActivityContext>(base + "/activities");
      if (sequence.current !== request) return;
      setData(next);
      if (schedule && next.permissions.schedule)
        setAction({ mode: "activity" });
      else if (schedule) {
        setOpened(true);
        feed?.refresh(recordId);
      }
    } catch (e) {
      if (sequence.current !== request) return;
      setData(undefined);
      setError((e as Error).message);
      setOpened(true);
    } finally {
      if (sequence.current === request) setLoading(false);
    }
  };
  useLive(
    feed?.model ?? "",
    recordId,
    (signal) => {
      if (signal.event === "revoked") {
        sequence.current++;
        setAction(undefined);
        queuedAction.current = undefined;
        setOpened(false);
        setData(undefined);
        setLoading(false);
        feed?.refresh(recordId);
      } else if (opened && signal.event.startsWith("chatter.activity."))
        void details();
    },
    !!feed && (opened || !!action),
  );
  if (!feed) return null;
  const trigger =
    "relative z-[1] inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default";
  if (summary === undefined)
    return (
      <span
        aria-label="Loading activities"
        className="inline-block h-5 w-20 animate-pulse rounded bg-muted"
      />
    );
  if (!summary)
    return (
      <button
        type="button"
        className={trigger}
        title="Retry loading activities"
        onClick={() => feed.refresh(recordId)}
      >
        <RefreshCw className="size-3.5" />
        Retry activities
      </button>
    );
  const { next, overdue, today, upcoming, canSchedule } = summary;
  const counts = [
    overdue && overdue + " overdue",
    today && today + " today",
    upcoming && upcoming + " upcoming",
  ]
    .filter(Boolean)
    .join(" · ");
  const label = next
    ? "Activities for " + name + ": " + counts
    : canSchedule
      ? "Schedule activity for " + name
      : "No planned activities for " + name;
  return (
    <div
      className="relative z-[1] w-fit max-w-full"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <DropdownMenu
        open={opened}
        onOpenChange={(v) => {
          if (v && !next && canSchedule && !error) {
            void details(true);
            return;
          }
          setOpened(v);
          if (v) {
            setData(undefined);
            void details();
          } else {
            sequence.current++;
            setLoading(false);
            setError("");
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            className={cn(trigger, "text-muted-foreground")}
            disabled={
              disabled || (!next && !canSchedule) || (!opened && loading)
            }
            aria-label={label}
            title={
              next
                ? next.summary + " · " + next.dueDate + " · " + counts
                : label
            }
          >
            {loading && !opened ? (
              <Loader2 className="size-4 animate-spin" />
            ) : next ? (
              <ActivityIcon
                icon={next.icon}
                className={cn(
                  "size-4 shrink-0",
                  overdue
                    ? "text-destructive"
                    : today
                      ? "text-amber-700 dark:text-amber-300"
                      : "text-emerald-700 dark:text-emerald-400",
                )}
              />
            ) : (
              <Clock3 className="size-4" />
            )}
            {next ? (
              <span className="grid min-w-0 gap-0.5">
                <span className="max-w-48 truncate font-medium text-foreground">
                  {next.summary}
                </span>
                <span className="flex flex-wrap gap-x-2 text-[11px]">
                  {overdue > 0 && (
                    <span className="font-medium text-destructive">
                      {overdue} overdue
                    </span>
                  )}
                  {today > 0 && (
                    <span className="font-medium text-amber-700 dark:text-amber-300">
                      {today} today
                    </span>
                  )}
                  {upcoming > 0 && (
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      {upcoming} upcoming
                    </span>
                  )}
                </span>
              </span>
            ) : canSchedule ? (
              "Schedule activity"
            ) : (
              "No activities"
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            if (!queuedAction.current) return;
            event.preventDefault();
            setAction(queuedAction.current);
            queuedAction.current = undefined;
          }}
          collisionPadding={12}
          className="w-[min(21rem,88vw)] bg-card text-card-foreground"
        >
          <DropdownMenuLabel className="truncate">{name}</DropdownMenuLabel>
          {loading && !data && (
            <p role="status" className="p-3 text-sm">
              Loading activities…
            </p>
          )}
          {error && (
            <>
              <p role="alert" className="p-2 text-sm text-destructive">
                {error}
              </p>
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  void details();
                }}
              >
                Retry
              </DropdownMenuItem>
            </>
          )}
          {data?.permissions.schedule && (
            <DropdownMenuItem
              className="cursor-pointer font-medium text-primary"
              onSelect={() => choose({ mode: "activity" })}
            >
              <Plus />
              Schedule Activity
            </DropdownMenuItem>
          )}
          {data && data.activities.length === 0 && (
            <p className="p-2 text-xs text-muted-foreground">
              No planned activities
            </p>
          )}
          {data?.activities.map((a) => {
            const editable =
              data.permissions.schedule &&
              (data.permissions.manageThread || a.assignedTo === user?._id);
            const person = data.people.find((p) => p._id === a.assignedTo);
            return (
              <div key={a._id}>
                <DropdownMenuSeparator />
                <div className="flex items-center gap-1">
                  <DropdownMenuItem
                    disabled={!editable}
                    className="min-w-0 flex-1 cursor-pointer data-[disabled]:opacity-100"
                    title={editable ? "Edit or reschedule" : a.summary}
                    onSelect={() => choose({ mode: "activity", item: a })}
                  >
                    <ActivityIcon icon={a.icon} />
                    <div className="min-w-0">
                      <p className="break-words font-medium">{a.summary}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.typeName} ·{" "}
                        {person?.name || person?.login || "Former participant"}
                      </p>
                      <span className="flex items-center gap-1 text-xs">
                        <DueDate date={a.dueDate} today={data.today} />
                        {editable && <CalendarClock className="size-3.5" />}
                      </span>
                    </div>
                  </DropdownMenuItem>
                  {editable && (
                    <DropdownMenuItem
                      className="cursor-pointer"
                      title="Mark done"
                      aria-label={"Mark " + a.summary + " done"}
                      onSelect={() => choose({ mode: "done", item: a })}
                    >
                      <Check />
                    </DropdownMenuItem>
                  )}
                </div>
              </div>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {action && data && (
        <ActivityDialog
          base={base}
          title={name}
          data={data}
          action={action}
          onClose={(saved) => {
            setAction(undefined);
            setData(undefined);
            requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
            if (saved) feed.refresh(recordId);
          }}
        />
      )}
    </div>
  );
}
