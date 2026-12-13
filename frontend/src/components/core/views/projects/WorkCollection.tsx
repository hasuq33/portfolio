"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useLive } from "@/components/communication/live";
import { useUser } from "@/context/UserContext";
import { useViewSearch } from "@/context/ViewSearchContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { recordApi } from "@/lib/record-api";
import { KanbanView } from "../shared/KanbanView";
import { PaginationControls } from "../shared/PaginationControls";
import { WorkList, WorkCard, type Display } from "./WorkCards";
import { TaskBoard } from "./TaskBoard";
import { useWork } from "./ProjectShell";
import {
  asId,
  changeQuery,
  detailPath,
  entityPath,
  modelFor,
  recordPath,
  suffix,
  workspaceRoot,
  type Choice,
  type WorkEntity,
  type WorkPage,
  type Bucket,
} from "./types";

const control =
  "h-8 min-w-0 max-w-48 cursor-pointer rounded-md border bg-card px-2 text-sm focus-visible:outline-primary";
type FetchPage = (args: object) => Promise<WorkPage>;
function SavedSearch({ name, route }: { name: string; route: string }) {
  const router = useRouter();
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    try {
      setSaved(localStorage.getItem(name));
    } catch {
      /* private browser */
    }
  }, [name]);
  return (
    <div className="flex gap-1">
      <Button
        variant="outline"
        size="icon-sm"
        title="Save this search on this device"
        aria-label="Save this search"
        onClick={() => {
          try {
            const value = location.search;
            localStorage.setItem(name, value);
            setSaved(value);
          } catch {
            window.alert("Your browser blocked local storage.");
          }
        }}
      >
        <Bookmark />
      </Button>
      {saved != null && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            router.push(route + "?" + new URLSearchParams(saved).toString())
          }
        >
          My search
        </Button>
      )}
    </div>
  );
}
function GroupRows({
  group,
  fetchPage,
  display,
  grid,
  revision,
}: {
  group: Bucket;
  fetchPage: FetchPage;
  display: Display;
  grid: boolean;
  revision: number;
}) {
  const [records, setRecords] = useState<WorkPage>();
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(12);
  const [error, setError] = useState("");
  useEffect(() => {
    let ignore = false;
    void fetchPage({ group: group.key, offset, limit, board: false })
      .then((page) => {
        if (!ignore) {
          setRecords(page);
          setError("");
        }
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [group.key, offset, limit, fetchPage, revision]);
  if (error)
    return (
      <p role="alert" className="p-2 text-sm text-destructive">
        {error}
      </p>
    );
  if (!records) return <div className="h-20 animate-pulse bg-muted" />;
  return (
    <div className="space-y-2">
      {grid ? (
        <KanbanView
          records={records.records}
          getRecordId={(r) => r._id}
          onOpenRecord={display.open}
          renderCard={(r) => <WorkCard row={r} display={display} />}
        />
      ) : (
        <WorkList rows={records.records} display={display} />
      )}
      {group.count > limit && (
        <PaginationControls
          offset={offset}
          limit={limit}
          total={records.filteredTotal}
          onOffsetChange={setOffset}
          onLimitChange={(n) => {
            setLimit(n);
            setOffset(0);
          }}
        />
      )}
    </div>
  );
}
function Group(props: Parameters<typeof GroupRows>[0]) {
  const [open, setOpen] = useState(false);
  const { label, count } = props.group;
  return (
    <details
      className="min-w-0 border-b pb-2"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer py-2 text-sm font-semibold">
        {label}{" "}
        <span className="font-normal text-muted-foreground">({count})</span>
      </summary>
      {open && <GroupRows {...props} />}
    </details>
  );
}
export function WorkCollection({ entity }: { entity: WorkEntity }) {
  const params = useSearchParams(),
    router = useRouter();
  const { state } = useViewSearch();
  const { user } = useUser();
  const { options, refresh: refreshOptions } = useWork();
  const task = entity !== "projects",
    mine = entity === "my-tasks";
  const grid = state.view === "kanban";
  const project = task ? asId(params.get("project")) : "";
  const parent = task ? asId(params.get("parent")) : "";
  const company =
    asId(params.get("company")) ||
    options.projects.find((p) => p._id === project)?.companyId ||
    "";
  const person = asId(params.get("person"));
  const rosterCompany =
    company || (options.companies.length === 1 ? options.companies[0]._id : "");
  const [people, setPeople] = useState<Choice[]>([]);
  useEffect(() => {
    if (!rosterCompany || mine) return;
    let ignore = false;
    void recordApi<Choice[]>(
      "/work/lookups/people/search",
      { order: "name asc", limit: 100 },
      "POST",
      rosterCompany,
    )
      .then((rows) => {
        if (!ignore) setPeople(rows);
      })
      .catch(() => {
        if (!ignore) setPeople([]);
      });
    return () => {
      ignore = true;
    };
  }, [rosterCompany, mine]);
  const kind = modelFor(entity),
    route = entityPath(entity);
  const query = useDebouncedValue(state.query, 250);
  const groupBy = state.groupBy || (grid && task ? "stageId" : undefined);
  const board = grid && task && groupBy === "stageId";
  const orders = {
    recent: "Recently updated",
    name: "Name",
    deadline: "Deadline",
    reference: "Reference",
    hours: "Estimated hours",
    ...(task && {
      sequence: "Manual order",
      urgent: "Urgency",
      priority: "Priority",
    }),
  };
  const order = Object.hasOwn(orders, params.get("order") ?? "")
    ? params.get("order")!
    : task
      ? "sequence"
      : "recent";
  const filters = Array.from(
    new Set([...state.filters.map((f) => f.id), ...(mine ? ["mine"] : [])]),
  );
  const serialized = JSON.stringify({
    q: query.trim(),
    filters,
    groupBy,
    board,
    order,
    project: project || undefined,
    person: person || undefined,
    parent: parent || undefined,
  });
  const fetchPage = useCallback<FetchPage>(
    (args) =>
      recordApi<WorkPage>(
        recordPath(kind, "search"),
        { ...JSON.parse(serialized), ...args },
        "POST",
        company,
      ),
    [serialized, kind, company],
  );
  const [revision, update] = useState(0);
  const refresh = useCallback(() => update((n) => n + 1), []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLive(kind, undefined, (signal) => {
    if (
      signal.event === "offline" ||
      signal.event.startsWith("chatter.message")
    )
      return;
    clearTimeout(timer.current);
    timer.current = setTimeout(refresh, 120);
    if (signal.event === "permissions.updated" || signal.event === "refresh")
      refreshOptions();
  });
  const key = serialized + company;
  const [limit, setLimit] = useState(24);
  const [position, setPosition] = useState({ key, offset: 0 });
  const offset = key === position.key ? position.offset : 0;
  const [result, setResult] = useState<{ key: string; page: WorkPage }>();
  const [error, setError] = useState("");
  const page = result?.key === key ? result.page : undefined;
  useEffect(() => {
    let ignore = false;
    void fetchPage({
      limit: board ? 16 : groupBy ? 1 : limit,
      offset: groupBy ? 0 : offset,
    })
      .then((data) => {
        if (ignore) return;
        if (!groupBy && offset && offset >= data.total)
          setPosition({ key, offset: 0 });
        setResult({ key, page: data });
        setError("");
      })
      .catch((e) => {
        if (!ignore) {
          setError(e.message);
          setResult(undefined);
        }
      });
    return () => {
      ignore = true;
    };
  }, [key, board, groupBy, limit, offset, fetchPage, revision]);

  const path = (id: string) => detailPath(entity, id) + suffix(params);
  const display: Display = {
    entity,
    today: page?.today ?? options.today,
    refresh,
    single: !!project,
    href: (r) => path(r._id),
    open: (r) =>
      router.push(
        !task &&
          grid &&
          r.active &&
          options.projects.some((p) => p._id === r._id)
          ? workspaceRoot +
              "/tasks?project=" +
              r._id +
              "&company=" +
              r.companyId
          : path(r._id),
      ),
  };
  const projects = options.projects.filter(
    (p) => !company || p.companyId === company,
  );
  const available = projects.filter(
    (p) => p.createTask && (!project || project === p._id),
  );
  const create = task
    ? available.length > 0
    : options.companies.some(
        (c) => c.canCreate && (!company || company === c._id),
      );
  const selected = projects.find((p) => p._id === project);
  const title = mine ? "My Tasks" : task ? "All Tasks" : "Projects";
  return (
    <div
      className={
        board
          ? "flex h-full min-h-[28rem] min-w-0 flex-col gap-3 p-3 sm:p-4"
          : "min-w-0 space-y-3 p-3 sm:p-4"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-1 truncate text-lg font-semibold">
          {title}{" "}
          {page && (
            <span className="text-sm font-normal text-muted-foreground">
              {page.total}
            </span>
          )}
        </h1>
        {create && (
          <Link href={path("new")} className={buttonVariants({ size: "sm" })}>
            <Plus />
            New {task ? "task" : "project"}
          </Link>
        )}
        {selected && (
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={workspaceRoot + "/" + selected._id}
          >
            Project details
          </Link>
        )}
        {parent && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => changeQuery({ parent: null })}
          >
            Subtasks ×
          </Button>
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          {options.companies.length > 1 && (
            <select
              className={control}
              aria-label="Filter by company"
              value={company}
              onChange={(e) =>
                changeQuery({
                  company: e.target.value,
                  project: null,
                  person: null,
                  parent: null,
                })
              }
            >
              <option value="">All companies</option>
              {options.companies.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {task && (
            <select
              className={control}
              aria-label="Filter by project"
              value={project}
              onChange={(e) =>
                changeQuery({ project: e.target.value, parent: null })
              }
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {!mine && rosterCompany && (
            <select
              className={control}
              aria-label={task ? "Filter by assignee" : "Filter by manager"}
              value={person}
              onChange={(e) => changeQuery({ person: e.target.value })}
            >
              <option value="">
                {task ? "All assignees" : "All managers"}
              </option>
              {people.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <select
            className={control}
            aria-label="Sort by"
            value={order}
            onChange={(e) => changeQuery({ order: e.target.value })}
          >
            {Object.entries(orders).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <SavedSearch
            name={"work:search:" + user?._id + ":" + entity}
            route={route}
          />
        </div>
      </div>
      {error ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error}</p>
          <Button variant="outline" onClick={refresh}>
            Retry
          </Button>
        </div>
      ) : !page ? (
        <div
          role="status"
          aria-label="Loading records"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {[1, 2, 3].map((i) => (
            <div className="h-44 animate-pulse rounded-lg bg-muted" key={i} />
          ))}
        </div>
      ) : board && page.stages.length ? (
        <TaskBoard
          key={key}
          page={page}
          manual={order === "sequence"}
          refresh={refresh}
          open={display.open}
          render={(row, tools) => (
            <WorkCard row={row} display={display} tools={tools} />
          )}
          heading={(stage) =>
            [
              !company &&
                options.companies.length > 1 &&
                options.companies.find((c) => c._id === stage.companyId)?.name,
              !project &&
                stage.restricted &&
                projects
                  .filter((p) => stage.projectIds.includes(p._id))
                  .map((p) => p.name)
                  .join(", "),
            ]
              .filter(Boolean)
              .join(" · ")
          }
          create={(stage) => {
            const choices = available.filter(
              (p) =>
                stage.companyId === p.companyId &&
                (!stage.restricted || stage.projectIds.includes(p._id)),
            );
            if (!choices.length) return;
            const values = new URLSearchParams(params);
            values.set("presetStage", stage._id);
            values.set("company", stage.companyId);
            if (choices.length === 1) values.set("project", choices[0]._id);
            return detailPath(entity, "new") + suffix(values);
          }}
          more={async (stage, start) => {
            const extra = await fetchPage({
              group: stage._id,
              offset: start,
              limit: 16,
              board: false,
            });
            setResult((last) => {
              if (last?.page !== page) return last;
              const ids = new Set(page.records.map((r) => r._id));
              return {
                key,
                page: {
                  ...page,
                  records: [
                    ...page.records,
                    ...extra.records.filter((r) => !ids.has(r._id)),
                  ],
                },
              };
            });
          }}
        />
      ) : groupBy && page.total > 0 ? (
        <div key={key} className="space-y-2">
          {["tagIds", "assigneeIds"].includes(groupBy) && (
            <p className="text-xs text-muted-foreground">
              Records appear in each matching group. The total counts each
              record once.
            </p>
          )}
          {page.groups
            .filter((g) => g.count)
            .map((group) => (
              <Group
                key={group.key ?? "none"}
                group={group}
                display={display}
                grid={grid}
                fetchPage={fetchPage}
                revision={revision}
              />
            ))}
        </div>
      ) : (
        <>
          {grid ? (
            <KanbanView
              records={page.records}
              getRecordId={(r) => r._id}
              onOpenRecord={display.open}
              renderCard={(r) => <WorkCard row={r} display={display} />}
            />
          ) : (
            <WorkList key={key} rows={page.records} display={display} />
          )}
          {page.total > 0 && (
            <PaginationControls
              offset={offset}
              limit={limit}
              total={page.total}
              onOffsetChange={(n) => setPosition({ key, offset: n })}
              onLimitChange={(n) => {
                setPosition({ key, offset: 0 });
                setLimit(n);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
