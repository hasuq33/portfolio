"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { DurationWidget } from "@/components/core/widgets/duration";
import { formatDuration } from "@/lib/duration";
import { recordApi } from "@/lib/record-api";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useLive } from "@/components/communication/live";
import { useViewSearch } from "@/context/ViewSearchContext";
import type { ViewSearchConfig } from "@/components/web/search-status-bar.types";
import { ListView } from "../shared/ListView";
import { PaginationControls } from "../shared/PaginationControls";
import { changeQuery } from "../projects/types";
import { employeeRoot } from "./employee";

type Entry = {
  _id: string;
  version: number;
  taskName: string;
  projectName: string;
  taskId?: string;
  projectId?: string;
  date: string;
  description: string;
  durationMinutes: number;
  canEdit: boolean;
  canVoid: boolean;
};
type Task = {
  _id: string;
  name: string;
  projectId: string;
  projectName: string;
};
type Page = {
  employeeName: string;
  today: string;
  minutes: number;
  total: number;
  canCreate: boolean;
  records: Entry[];
};
type Scope = { taskId?: string; employeeId?: string };
export const timeSearch: ViewSearchConfig = {
  placeholder: "Search timesheets by project, task, date or description…",
  defaultView: "list",
  groupByOptions: [
    { value: "projectId", label: "Project" },
    { value: "taskId", label: "Task" },
    { value: "date", label: "Date" },
  ],
};
const duration = {
  name: "durationMinutes",
  label: "Duration",
  widget: "duration" as const,
  required: true,
  helpText: "HH:MM · For example, 01:15 is 75 minutes.",
};
const select = "min-w-0 max-w-full rounded-md border bg-card px-2 h-9 text-sm";
function EntryDialog({
  employeeId,
  taskId,
  row,
  page,
  close,
}: { row?: Entry; page: Page; close: (saved?: boolean) => void } & Scope) {
  const [options, setOptions] = useState<Task[]>();
  const [project, setProject] = useState(""),
    [task, setTask] = useState(taskId || "");
  const [workDate, setDate] = useState(row?.date ?? page.today),
    [description, setDescription] = useState(row?.description ?? "");
  const [minutes, setMinutes] = useState<number | string>(
    row?.durationMinutes ?? "",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const pending = useRef(false);
  const readonly = !!row && !row.canEdit;
  useEffect(() => {
    if (row || !employeeId) return;
    let ignore = false;
    void recordApi<Task[]>("/hr/time/options/" + employeeId)
      .then((tasks) => {
        if (!ignore) setOptions(tasks);
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [employeeId, row]);
  const save = async (remove = false) => {
    if (
      pending.current ||
      (remove &&
        !confirm(
          "Void this time entry? Its duration will no longer count toward totals.",
        ))
    )
      return;
    if (
      !remove &&
      (typeof minutes !== "number" ||
        minutes <= 0 ||
        !workDate ||
        !description.trim() ||
        (!row && !task))
    ) {
      setError(
        "Select a task and date, describe the work and enter 00:01 to 24:00.",
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const data = { description, date: workDate, durationMinutes: minutes };
      if (row)
        await recordApi(
          "/hr/time/" + row._id,
          { version: row.version, ...(remove ? { void: true } : data) },
          "PUT",
        );
      else await recordApi("/hr/time", { ...data, taskId: task, requestId });
      close(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto text-sm">
        <DialogTitle>
          {row ? (readonly ? "Time entry" : "Edit time entry") : "Log time"}
        </DialogTitle>
        <DialogDescription>
          {[page.employeeName, row?.projectName, row?.taskName]
            .filter(Boolean)
            .join(" · ")}
        </DialogDescription>
        {!row && employeeId && (
          <>
            <label className="grid gap-1">
              Project
              <select
                className={select}
                disabled={busy || !options}
                value={project}
                onChange={(e) => {
                  setProject(e.target.value);
                  setTask("");
                }}
              >
                <option value="">
                  {options
                    ? options.length
                      ? "Select a project"
                      : "No eligible assignments"
                    : "Loading assignments…"}
                </option>
                {[
                  ...new Map(
                    options?.map((t) => [t.projectId, t.projectName]),
                  ).entries(),
                ].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Task
              <select
                className={select}
                disabled={busy || !project}
                value={task}
                onChange={(e) => setTask(e.target.value)}
              >
                <option value="">Select an assigned task</option>
                {options
                  ?.filter((t) => t.projectId === project)
                  .map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </label>
          </>
        )}
        <label className="grid gap-1">
          Work date
          <Input
            type="date"
            disabled={busy}
            readOnly={readonly}
            value={workDate}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="grid gap-1">
          Description
          <textarea
            className="min-h-20 rounded-lg border bg-background p-2"
            maxLength={2000}
            disabled={busy}
            readOnly={readonly}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <DurationWidget
          field={duration}
          value={minutes}
          density="compact"
          disabled={busy}
          readonly={readonly}
          onChange={setMinutes}
        />
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          {row?.canVoid && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive sm:mr-auto"
              disabled={busy}
              onClick={() => void save(true)}
            >
              Void entry
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => close()}
          >
            Close
          </Button>
          {!readonly && (
            <Button type="button" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save time"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TimesheetList({
  employeeId,
  taskId,
  onChange,
  disabled,
}: { onChange?: () => void; disabled?: boolean } & Scope) {
  const params = useSearchParams(),
    { state } = useViewSearch();
  const q = useDebouncedValue(employeeId ? state.query : ""),
    groupBy = employeeId ? state.groupBy : null;
  const [limit, setLimit] = useState(12);
  const period = employeeId ? params.get("period") || "all" : "all",
    from = params.get("from") || "",
    to = params.get("to") || "";
  const order = employeeId ? params.get("order") || "newest" : "newest";
  const query = JSON.stringify({
    q,
    groupBy,
    limit,
    order,
    period,
    from,
    to,
    employeeId,
    taskId,
  });
  const [cursor, setCursor] = useState({ query, offset: 0 });
  const offset = cursor.query === query ? cursor.offset : 0;
  const [page, setPage] = useState<Page & { request: string }>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Entry | "new">();
  const [revision, setRevision] = useState(0);
  const request = query + offset;
  useLive(
    employeeId ? "EmployeeTime" : "TaskTime",
    employeeId || taskId,
    (signal) => {
      if (signal.event === "revoked") {
        setEditing(undefined);
        setPage(undefined);
        setError("Timesheet access has changed.");
      }
      if (["ready", "timesheets.updated", "revoked"].includes(signal.event))
        setRevision((n) => n + 1);
    },
  );
  useEffect(() => {
    let ignore = false;
    void recordApi<Page>("/hr/time/search", { ...JSON.parse(query), offset })
      .then((result) => {
        if (ignore) return;
        if (!result.records.length && offset > 0)
          setCursor({ query, offset: 0 });
        setPage({ ...result, request });
        setError("");
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [query, request, offset, revision]);

  const columns = [
    {
      id: "date",
      label: "Work date",
      render: (r: Entry) => <span className="whitespace-nowrap">{r.date}</span>,
    },
    ...(employeeId
      ? [
          {
            id: "project",
            label: "Project",
            render: (r: Entry) => r.projectName,
          },
          { id: "task", label: "Task", render: (r: Entry) => r.taskName },
        ]
      : [
          {
            id: "employee",
            label: "Employee",
            render: () => page?.employeeName,
          },
        ]),
    {
      id: "description",
      label: "Description",
      render: (r: Entry) => (
        <span className="line-clamp-2 min-w-36 break-all">{r.description}</span>
      ),
    },
    {
      id: "duration",
      label: "Duration",
      render: (r: Entry) => (
        <DurationWidget
          readonly
          inline
          field={duration}
          value={r.durationMinutes}
        />
      ),
    },
    {
      id: "action",
      label: "",
      render: (r: Entry) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setEditing(r)}
        >
          {r.canEdit ? "Edit" : "View"}
        </Button>
      ),
    },
  ];
  const display = (records: Entry[]) => (
    <ListView
      records={records}
      columns={columns}
      getRecordId={(r) => r._id}
      onOpenRecord={setEditing}
      emptyTitle="No time entries"
      emptyDescription={
        page?.canCreate
          ? "Log your first entry or change the filters."
          : "There are no visible entries for this selection."
      }
    />
  );
  const group = (r: Entry) =>
    groupBy === "projectId"
      ? r.projectId
      : groupBy === "taskId"
        ? r.taskId
        : r.date;
  const name = (r: Entry) =>
    groupBy === "projectId"
      ? r.projectName
      : groupBy === "taskId"
        ? r.taskName
        : r.date;
  const back = params.get("return") || "";
  return (
    <section className="min-w-0 space-y-3 p-3 sm:p-4">
      <header className="flex flex-wrap items-center gap-2">
        {employeeId && (
          <Link
            className="flex items-center gap-2 text-sm hover:underline"
            href={
              employeeRoot +
              "/" +
              employeeId +
              (back.startsWith("?") ? back : "")
            }
          >
            <ArrowLeft className="size-4" />
            {page?.employeeName || "Employee"}
          </Link>
        )}
        <h2 className="mr-auto font-semibold">
          {employeeId ? "Timesheets" : "My entries"}
        </h2>
        {page && page.request === request && !error && (
          <span className="text-sm tabular-nums">
            Total · {formatDuration(page.minutes)}
          </span>
        )}
        {page?.canCreate && !error && (
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => setEditing("new")}
          >
            <Plus />
            Log time
          </Button>
        )}
      </header>
      {employeeId && (
        <div className="flex flex-wrap gap-2">
          <select
            className={select}
            aria-label="Work date range"
            value={period}
            onChange={(e) => changeQuery({ period: e.target.value })}
          >
            {Object.entries({
              all: "All dates",
              today: "Today",
              week: "This week",
              month: "This month",
              custom: "Custom date range",
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {period === "custom" && (
            <>
              <Input
                type="date"
                aria-label="From"
                className="w-40"
                value={from}
                onChange={(e) => changeQuery({ from: e.target.value }, true)}
              />
              <Input
                type="date"
                aria-label="To"
                className="w-40"
                value={to}
                onChange={(e) => changeQuery({ to: e.target.value }, true)}
              />
            </>
          )}
          <select
            className={select}
            aria-label="Sort timesheets"
            value={order}
            onChange={(e) => changeQuery({ order: e.target.value })}
          >
            {Object.entries({
              newest: "Newest first",
              oldest: "Oldest first",
              longest: "Longest first",
              shortest: "Shortest first",
              description: "Description",
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm">
          {error}{" "}
          <Button type="button" onClick={() => setRevision((n) => n + 1)}>
            Retry
          </Button>
        </p>
      ) : page?.request !== request ? (
        <div
          role="status"
          aria-label="Loading timesheets"
          className="h-24 animate-pulse rounded-lg bg-muted"
        />
      ) : (
        <>
          {groupBy && page.records.length
            ? [...new Set(page.records.map(group))].map((key) => {
                const rows = page.records.filter((r) => group(r) === key);
                return (
                  <details open key={key ?? "restricted"}>
                    <summary className="cursor-pointer pb-2 text-sm font-medium">
                      {name(rows[0])}
                    </summary>
                    {display(rows)}
                  </details>
                );
              })
            : display(page.records)}
          <PaginationControls
            limit={limit}
            offset={offset}
            total={page.total}
            onLimitChange={setLimit}
            onOffsetChange={(offset) => setCursor({ query, offset })}
          />
          {editing && (
            <EntryDialog
              page={page}
              employeeId={employeeId}
              taskId={taskId}
              row={editing === "new" ? undefined : editing}
              close={(saved) => {
                setEditing(undefined);
                if (saved) {
                  setRevision((n) => n + 1);
                  onChange?.();
                }
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
