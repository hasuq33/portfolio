"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChartNoAxesColumn, MoreHorizontal, CalendarDays } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import {
  FavoriteWidget,
  PriorityWidget,
  UrgencyWidget,
} from "@/components/core/widgets/work-signals";
import {
  ActivityIcon,
  DueDate,
} from "@/components/communication/activity-icons";
import { recordApi } from "@/lib/record-api";
import { ListView } from "../shared/ListView";
import type { ListColumn } from "../shared/types";
import { modelFor, recordPath, type WorkEntity, type WorkRow } from "./types";

export interface Display {
  entity: WorkEntity;
  today: string;
  refresh: () => void;
  open: (row: WorkRow) => void;
  href: (row: WorkRow) => string;
  single: boolean;
}
type Signal = "favorite" | "priority" | "isUrgent";
async function writeSignal(
  entity: WorkEntity,
  row: WorkRow,
  key: Signal,
  value: boolean | number,
) {
  const url = recordPath(modelFor(entity), row._id);
  if (key === "favorite")
    await recordApi(url + "/favorite", { favorite: value }, "PUT");
  else await recordApi(url, { [key]: value, version: row.version }, "PUT");
}
function signals(display: Display, row: WorkRow) {
  const apply = (key: Signal) => async (value: boolean | number) => {
    try {
      await writeSignal(display.entity, row, key, value);
    } finally {
      display.refresh();
    }
  };
  return {
    favorite: (
      <FavoriteWidget value={row.favorite} onChange={apply("favorite")} />
    ),
    urgency: (
      <UrgencyWidget
        compact
        value={!!row.isUrgent}
        readonly={!row._access.write}
        onChange={apply("isUrgent")}
      />
    ),
    priority: (
      <PriorityWidget
        value={row.priority ?? 0}
        readonly={!row._access.write}
        onChange={apply("priority")}
      />
    ),
  };
}
const members = (row: WorkRow) =>
  row.members.length ? (
    <div
      className="flex -space-x-1"
      aria-label={row.members.map((x) => x.name).join(", ")}
    >
      {row.members.slice(0, 4).map((member) => (
        <Avatar
          key={member._id}
          className="size-7 border-2 border-card"
          title={member.name}
        >
          <AvatarFallback className="bg-secondary text-[11px] font-semibold">
            {member.name
              .split(" ")
              .map((s) => s[0])
              .join("")
              .toUpperCase()
              .slice(0, 2)}
          </AvatarFallback>
        </Avatar>
      ))}
      {row.members.length > 4 && (
        <span className="pl-2 text-xs">+{row.members.length - 4}</span>
      )}
    </div>
  ) : (
    <span className="text-xs text-muted-foreground">Unassigned</span>
  );
const tags = (row: WorkRow) => (
  <span className="flex flex-wrap gap-1">
    {row.tags.map((tag) => (
      <span
        key={tag._id}
        className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs"
      >
        <span
          className="size-2 rounded-full bg-primary"
          style={{ backgroundColor: tag.color }}
        />
        {tag.name}
      </span>
    ))}
  </span>
);
const activity = (row: WorkRow, today: string) =>
  row.nextActivity ? (
    <div
      className="flex items-center gap-1 text-xs"
      title={row.nextActivity.summary}
    >
      <ActivityIcon icon={row.nextActivity.icon} />
      <span className="max-w-28 truncate">{row.nextActivity.summary}</span>
      <DueDate date={row.nextActivity.dueDate} today={today} />
    </div>
  ) : null;
const due = (r: WorkRow, today: string) =>
  r.deadline ? (
    <span className="inline-flex items-center gap-1 text-xs">
      <CalendarDays className="size-3.5" />
      {r.completedAt ? (
        <time>{r.deadline}</time>
      ) : (
        <DueDate date={r.deadline} today={today} />
      )}
    </span>
  ) : null;
function progress({ counts: c }: WorkRow) {
  return (
    <div className="flex min-w-24 items-center gap-2 text-xs tabular-nums">
      <progress
        className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full accent-primary"
        value={c.done}
        max={c.total || 1}
        aria-label="Completed tasks"
      />
      {c.done}/{c.total}
    </div>
  );
}
export function WorkCard({
  row,
  display,
  tools,
}: {
  row: WorkRow;
  display: Display;
  tools?: ReactNode;
}) {
  const { favorite, priority, urgency } = signals(display, row);
  const { counts: c } = row;
  const task = !!row.projectId;
  return (
    <article
      className="flex h-full min-w-0 flex-col gap-2 rounded-xl border bg-card px-3.5 py-3 text-card-foreground shadow-xs transition-colors hover:border-primary/40"
      style={
        row.color
          ? { borderLeftColor: row.color, borderLeftWidth: 3 }
          : undefined
      }
    >
      <div className="-my-1 flex items-center gap-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {row.reference}
          {task && !display.single && " · " + row.projectName}
        </span>
        {favorite}
        {task ? (
          tools
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={"Project actions for " + row.name}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onClick={(e) => e.stopPropagation()}
            >
              <DropdownMenuItem asChild>
                <Link href={display.href(row)}>
                  {row._access.write ? "Edit project" : "Open project"}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <h3 className="text-sm font-semibold break-words">{row.name}</h3>
      {!task && (
        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">
            {row.managerName} · {row.companyName}
          </span>
          <span className="shrink-0">{row.stageName}</span>
        </div>
      )}
      {!!row.tags.length && tags(row)}
      {task ? (
        c.total > 0 && (
          <p className="text-xs text-muted-foreground">
            {c.done}/{c.total} subtasks complete
          </p>
        )
      ) : (
        <>
          {progress(row)}
          <div className="flex gap-2 text-xs text-muted-foreground">
            <span>{c.total - c.done} open</span>
            <span>{c.done} completed</span>
            {!!c.overdue && (
              <span className="text-destructive">{c.overdue} overdue</span>
            )}
            {!!c.urgent && <span>{c.urgent} urgent</span>}
          </div>
        </>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-1.5">
        {task && (
          <>
            {priority}
            {urgency}
          </>
        )}
        <div className="ml-auto">{members(row)}</div>
      </div>
      {due(row, display.today)}
      {activity(row, display.today)}
    </article>
  );
}
export function WorkList({
  rows,
  display,
}: {
  rows: WorkRow[];
  display: Display;
}) {
  const task = display.entity !== "projects";
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = rows.filter((r) => selection.includes(r._id));
  const apply = async (key: Signal, next: boolean) => {
    setBusy(true);
    setError("");
    const failed: string[] = [];
    for (const item of selected) {
      try {
        await writeSignal(display.entity, item, key, next);
      } catch {
        failed.push(item._id);
      }
    }
    if (failed.length)
      setError(
        failed.length +
          " changes could not be saved. Check permissions and versions before retrying.",
      );
    setSelection(failed);
    setBusy(false);
    display.refresh();
  };
  const col = (
    id: string,
    label: string,
    render: ListColumn<WorkRow>["render"],
    className = "",
  ): ListColumn<WorkRow> => ({ id, label, render, className });
  const columns = [
    col("selected", "Select", (r) => (
      <input
        aria-label={"Select " + r.name}
        type="checkbox"
        checked={selection.includes(r._id)}
        disabled={busy}
        onChange={(e) =>
          setSelection(
            e.target.checked
              ? [...selection, r._id]
              : selection.filter((id) => id !== r._id),
          )
        }
      />
    )),
    col("favorite", "Star", (r) => signals(display, r).favorite),
    ...(task
      ? [
          col("urgent", "Urgency", (r) => signals(display, r).urgency),
          col("priority", "Priority", (r) => signals(display, r).priority),
        ]
      : []),
    col(
      "name",
      task ? "Task" : "Project",
      (r) => (
        <>
          <p className="font-medium">{r.name}</p>
          <small className="text-muted-foreground">{r.reference}</small>
        </>
      ),
      "min-w-44",
    ),
    ...(task
      ? [
          col("project", "Project", (r) => r.projectName),
          col(
            "members",
            "Assignees",
            (r) => r.members.map((m) => m.name).join(", ") || "Unassigned",
          ),
          col("tags", "Tags", tags),
        ]
      : [
          col("manager", "Manager", (r) => r.managerName),
          col("company", "Company", (r) => r.companyName),
        ]),
    col("stage", "Stage", (r) => r.stageName),
    col(
      "deadline",
      "Deadline",
      (r) => due(r, display.today) ?? "—",
      "whitespace-nowrap",
    ),
    ...(task
      ? [col("hours", "Est. hours", (r) => r.estimatedHours)]
      : [
          col("progress", "Progress", progress),
          col("open", "Open", (r) => r.counts.total - r.counts.done),
        ]),
    col(
      "activity",
      "Next activity",
      (r) => activity(r, display.today) ?? "—",
      "whitespace-nowrap",
    ),
  ];
  return (
    <div className="min-w-0 space-y-2">
      {!!selected.length && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <ChartNoAxesColumn className="size-4" />
          {selected.length} selected
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setSelection(rows.map((r) => r._id))}
          >
            Select page
          </Button>
          {[true, false].map((v) => (
            <Button
              key={String(v)}
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void apply("favorite", v)}
            >
              {v ? "Star" : "Unstar"}
            </Button>
          ))}
          {task &&
            selected.every((r) => r._access.write) &&
            [true, false].map((v) => (
              <Button
                key={String(v)}
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void apply("isUrgent", v)}
              >
                {v ? "Mark urgent" : "Mark normal"}
              </Button>
            ))}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setSelection([])}
          >
            Clear
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ListView
        records={rows}
        columns={columns}
        getRecordId={(r) => r._id}
        onOpenRecord={display.open}
      />
    </div>
  );
}
