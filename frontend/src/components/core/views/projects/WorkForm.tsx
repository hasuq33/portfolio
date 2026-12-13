"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowUpRight,
  Check,
  Play,
  Plus,
  RotateCcw,
  UserPlus,
} from "lucide-react";
import { useUser } from "@/context/UserContext";
import { recordApi, RecordError } from "@/lib/record-api";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  workFields,
  projectDescription,
  projectFeatures,
} from "@/config/project-models";
import { TimesheetList } from "../employees/TimesheetList";
import { TimeBudget, useBudget } from "../employees/TimeBudget";
import { Chatter } from "@/components/communication/Chatter";
import { useLive } from "@/components/communication/live";
import {
  FavoriteWidget,
  PriorityWidget,
  UrgencyWidget,
} from "@/components/core/widgets/work-signals";
import {
  FormView,
  FormViewSkeleton,
  type FormNotebookPage,
} from "../shared/FormView";
import { useWork } from "./ProjectShell";
import {
  asId,
  detailPath,
  entityPath,
  modelFor,
  recordPath,
  suffix,
  workspaceRoot,
  type Detail,
  type WorkEntity,
  type WorkPage,
} from "./types";

const draftAccess = {
  configure: false,
  time: false,
  manager: false,
  admin: false,
  write: true,
  archive: false,
  self: false,
  start: false,
  done: false,
  createTask: false,
};
function Subtasks({
  parent,
  refreshKey,
}: {
  parent: Detail;
  refreshKey: number;
}) {
  const [result, setResult] = useState<WorkPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    let ignore = false;
    void recordApi<WorkPage>(recordPath("ProjectTask", "search"), {
      project: parent.projectId,
      parent: parent._id,
      limit: 20,
    })
      .then((v) => {
        if (!ignore) setResult(v);
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [parent._id, parent.projectId, refreshKey]);
  const query = "?project=" + parent.projectId + "&parent=" + parent._id;
  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={workspaceRoot + "/tasks" + query + "&view=list"}
          className="text-sm font-medium hover:underline"
        >
          Subtasks ({result?.total ?? "…"})
        </Link>
        {parent.allowSubtasks && parent._access.createTask && (
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={workspaceRoot + "/tasks/new" + query}
          >
            <Plus /> Add subtask
          </Link>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && !result.total && (
        <p className="py-5 text-sm text-muted-foreground">No subtasks yet.</p>
      )}
      {result?.records.map((row) => (
        <Link
          key={row._id}
          href={workspaceRoot + "/tasks/" + row._id + query}
          className="flex items-center justify-between gap-2 border-t py-3 text-sm"
        >
          <span>{row.name}</span>
          <span className="text-muted-foreground">{row.stageName}</span>
        </Link>
      ))}
    </div>
  );
}
function ProjectLinks({ record }: { record: Detail }) {
  const path = workspaceRoot + "/tasks?project=" + record._id;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {[
        ["Tasks", ""],
        ["Open", "open"],
        ["Completed", "done"],
        ["Urgent", "urgent"],
      ].map(([name, filter]) => (
        <Link
          key={name}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          href={path + (filter ? "&filter=" + filter : "")}
        >
          {name}
          <ArrowUpRight />
        </Link>
      ))}
      {record.opportunityId && (
        <Link
          href={"/web/crm/opportunities/" + record.opportunityId}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Opportunity
          <ArrowUpRight />
        </Link>
      )}
    </div>
  );
}
export function WorkForm({ entity, id }: { entity: WorkEntity; id: string }) {
  const { user } = useUser();
  const { options, refresh } = useWork();
  const params = useSearchParams();
  const router = useRouter();
  const kind = modelFor(entity),
    task = kind === "ProjectTask",
    creating = id === "new";
  const route = entityPath(entity),
    url = recordPath(kind, creating ? undefined : id);
  const project = options.projects.find((p) => p._id === params.get("project"));
  const chosenCompany = options.companies.find(
    (c) =>
      c._id ===
      (project?.companyId ||
        params.get("company") ||
        user?.access.currentCompanyId),
  );
  const [initial] = useState<Detail | undefined>(() => {
    if (!creating) return;
    const companyId =
      chosenCompany?._id ??
      options.companies.find((c) => task || c.canCreate)?._id ??
      "";
    return {
      _id: "new",
      name: "",
      reference: "",
      version: 0,
      active: true,
      companyId,
      tagIds: [],
      estimatedHours: 0,
      description: "",
      stageId: asId(params.get("presetStage")) || undefined,
      favorite: false,
      _access: draftAccess,
      ...(task
        ? {
            projectId: project?._id ?? "",
            parentTaskId: project?.allowSubtasks
              ? asId(params.get("parent")) || null
              : null,
            priority: 0,
            isUrgent: false,
            taskType: "task",
            assigneeIds: entity === "my-tasks" ? [user?._id] : [],
          }
        : {
            managerId: user?._id,
            memberIds: [],
            visibility: "members",
            customerName: "",
            allowTimesheets: false,
            allowSubtasks: false,
          }),
    };
  });
  const [original, setOriginal] = useState(initial);
  const [record, setRecord] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [subRevision, setSubRevision] = useState(0);
  const pending = useRef(false);
  const edits = useRef(0);
  const savedVersion = useRef(0);
  const dirty = JSON.stringify(record) !== JSON.stringify(original);
  const manager =
    !!record &&
    (creating
      ? task
        ? !!options.projects.find((p) => p._id === record.projectId)?.manager
        : true
      : record._access.manager);
  const sameProject = !creating && original?.projectId === record?.projectId;
  const allowSubtasks = sameProject
    ? record?.allowSubtasks
    : options.projects.find((p) => p._id === record?.projectId)?.allowSubtasks;
  const historicalParent = !!record?.parentTaskId;
  const fields = useMemo(
    () =>
      workFields(task, manager, creating).flatMap((field) =>
        field.name !== "parentTaskId" || allowSubtasks
          ? [field]
          : historicalParent
            ? [{ ...field, readonly: true }]
            : [],
      ),
    [task, manager, creating, allowSubtasks, historicalParent],
  );
  const configure = creating
    ? options.companies.some((c) => c._id === record?.companyId && c.canCreate)
    : record?._access.configure;
  const settings = task
    ? []
    : projectFeatures.map((field) => ({ ...field, readonly: !configure }));
  const { budget, refresh: refreshTime } = useBudget(
    task,
    id,
    !creating && !!original?._access.time,
    revision + Number(original?.version ?? 0),
  );
  const sections = useMemo(
    () => [
      {
        id: "properties",
        fields: creating
          ? fields
          : fields.filter(
              (field) => !["priority", "isUrgent"].includes(field.name),
            ),
      },
    ],
    [fields, creating],
  );
  const listParams = new URLSearchParams(params);
  listParams.delete("presetStage");
  const back = route + suffix(listParams);
  const reset = useCallback((data: Detail) => {
    edits.current++;
    savedVersion.current = data.version;
    setOriginal(data);
    setRecord(data);
    setErrors({});
    setError("");
    setStale(false);
  }, []);
  useEffect(() => {
    if (creating) return;
    let ignore = false;
    const epoch = edits.current;
    void recordApi<Detail>(url)
      .then((v) => {
        if (ignore || pending.current) return;
        // A background refresh can finish after the user has begun typing.
        if (edits.current === epoch) reset(v);
        else if (savedVersion.current < v.version) setStale(true);
      })
      .catch((e) => {
        if (ignore) return;
        if (e instanceof RecordError && [403, 404].includes(e.status)) {
          setRecord(undefined);
          setOriginal(undefined);
        }
        setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [url, revision, creating, reset]);
  useLive(
    kind,
    id,
    (event) => {
      if (event.event === "revoked") {
        edits.current++;
        setRecord(undefined);
        setOriginal(undefined);
        setError("Your access to this record has changed.");
        return;
      }
      if (event.event === "tasks.updated") setSubRevision((n) => n + 1);
      if (
        event.event === "record.updated" &&
        event.version !== undefined &&
        event.version > (original?.version ?? 0) &&
        !pending.current
      ) {
        if (dirty) setStale(true);
        else setRevision((n) => n + 1);
      }
      if (
        ["permissions.updated", "ready"].includes(event.event) &&
        original &&
        !pending.current
      ) {
        if (dirty) setStale(true);
        else setRevision((n) => n + 1);
      }
    },
    !creating,
  );
  useLive(
    "ProjectTask",
    undefined,
    (signal) => {
      if (signal.event === "record.updated") setSubRevision((n) => n + 1);
    },
    task && !creating,
  );
  const change = (name: string, value: unknown) => {
    edits.current++;
    setRecord((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [name]: value };
      if (name === "companyId") {
        next.stageId = undefined;
        next.tagIds = [];
        if (task) next.projectId = "";
        else {
          next.managerId = user?._id;
          next.memberIds = [];
        }
      }
      if (name === "projectId" || (name === "companyId" && task)) {
        next.stageId = undefined;
        next.parentTaskId = null;
        next.assigneeIds =
          creating && entity === "my-tasks" && user ? [user._id] : [];
      }
      return next;
    });
    setError("");
    setErrors((current) => ({ ...current, [name]: "" }));
  };
  if (!record)
    return error ? (
      <div role="alert" className="m-5 space-y-3 text-sm">
        <p>{error}</p>
        <Button onClick={() => setRevision((v) => v + 1)}>Retry</Button>
      </div>
    ) : (
      <FormViewSkeleton />
    );
  const rights = record._access;
  const canCreate = task
    ? options.projects.some((p) => p.createTask)
    : options.companies.some((c) => c.canCreate);
  if (creating && !canCreate)
    return (
      <div className="p-6 text-sm">
        {task
          ? "No accessible project is available for new tasks."
          : "You cannot create a project."}
      </div>
    );
  const commit = async (action?: string) => {
    if (pending.current || (!creating && !original)) return;
    const data: Record<string, unknown> = {};
    if (!action) {
      const invalid: Record<string, string> = {};
      for (const field of [...fields, projectDescription, ...settings]) {
        const v = record[field.name];
        if (field.required && (v == null || String(v).trim() === ""))
          invalid[field.name] = field.label + " is required.";
        if (
          !creating &&
          JSON.stringify(v) === JSON.stringify(original?.[field.name])
        )
          continue;
        if (!creating && field.readonly) continue;
        if (v !== undefined)
          data[field.name] = field.widget === "number" && v === "" ? 0 : v;
      }
      if (Object.keys(invalid).length) {
        setErrors(invalid);
        return;
      }
      if (!creating) data.version = record.version;
    }
    if (
      action === "archive" &&
      !window.confirm(
        "Archive this record? It will remain available from the Archived filter.",
      )
    )
      return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const saved =
        action && action !== "archive" && action !== "restore"
          ? await recordApi<Detail>("/work/tasks/" + id + "/action", {
              action,
              version: record.version,
            })
          : await recordApi<Detail>(
              url,
              action
                ? { active: action === "restore", version: record.version }
                : data,
              creating ? "POST" : "PUT",
            );
      reset(saved);
      refresh();
      if (creating)
        router.replace(detailPath(entity, saved._id) + suffix(listParams));
    } catch (e) {
      if (e instanceof RecordError) {
        setErrors(e.fields);
        if (e.status === 409) setStale(true);
      }
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const toggle = async (star: boolean) => {
    await recordApi(url + "/favorite", { favorite: star }, "PUT");
    setRecord((current) =>
      current ? { ...current, favorite: star } : current,
    );
    setOriginal((current) =>
      current ? { ...current, favorite: star } : current,
    );
  };
  const notebooks: FormNotebookPage[] = [
    {
      id: "description",
      label: "Description",
      sections: [{ id: "body", columns: 1, fields: [projectDescription] }],
    },
  ];
  if (!task)
    notebooks.push({
      id: "settings",
      label: "Settings",
      sections: [{ id: "features", columns: 1, fields: settings }],
    });
  if (
    !creating &&
    task &&
    (record.allowSubtasks || record.hasHistoricalSubtasks)
  )
    notebooks.push({
      id: "subtasks",
      label: "Subtasks",
      sections: [],
      content: <Subtasks parent={record} refreshKey={subRevision} />,
    });
  if (!creating && task && budget)
    notebooks.push({
      id: "timesheets",
      label: "Timesheets",
      sections: [],
      content: (
        <TimesheetList
          key={budget.enabled ? "enabled" : "history"}
          taskId={id}
          disabled={!sameProject || stale}
          onChange={refreshTime}
        />
      ),
    });
  const title = task ? "Task" : "Project";
  const actionsDisabled = dirty || saving || stale;
  return (
    <div
      className={
        "grid min-w-0 items-start gap-4 p-2 sm:p-4 " +
        (creating
          ? "mx-auto max-w-6xl"
          : "xl:grid-cols-[minmax(0,1fr)_minmax(340px,32%)]")
      }
    >
      <div className="min-w-0">
        {stale && (
          <div
            className="mb-3 rounded-md border bg-card p-3 text-sm"
            role="alert"
          >
            This record may have changed. Your draft is still here.{" "}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (
                  !dirty ||
                  confirm("Discard your changes and load the newest record?")
                )
                  setRevision((n) => n + 1);
              }}
            >
              Reload record
            </Button>
          </div>
        )}
        <FormView
          data={record}
          title={creating ? "New " + title : record.name}
          description={record.reference}
          sections={sections}
          notebooks={notebooks}
          density="compact"
          allowDensityToggle
          dirty={dirty}
          saving={saving}
          readonly={!creating && !rights.write}
          onChange={change}
          onSave={() => commit()}
          onDiscard={() => {
            if (original) reset(original);
            if (stale) setRevision((n) => n + 1);
          }}
          errors={errors}
          formError={error}
          onClose={() => router.push(back)}
          breadcrumbs={[
            {
              label: task
                ? entity === "my-tasks"
                  ? "My Tasks"
                  : "All Tasks"
                : "Projects",
              href: back,
            },
            { label: creating ? "New " + title : record.name },
          ]}
          actions={
            !creating && (
              <>
                <FavoriteWidget
                  disabled={saving}
                  value={record.favorite}
                  onChange={toggle}
                />
                {rights.self && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={actionsDisabled}
                    onClick={() => void commit("assign")}
                  >
                    <UserPlus />
                    Assign to Me
                  </Button>
                )}
                {rights.start && !Boolean(record.startedAt) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={actionsDisabled}
                    onClick={() => void commit("start")}
                  >
                    <Play />
                    Start Task
                  </Button>
                )}
                {rights.done && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={actionsDisabled}
                    onClick={() => void commit("done")}
                  >
                    <Check />
                    Mark as Done
                  </Button>
                )}
                {rights.archive && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={actionsDisabled}
                    onClick={() =>
                      void commit(record.active ? "archive" : "restore")
                    }
                  >
                    {record.active ? <Archive /> : <RotateCcw />}
                    {record.active ? "Archive" : "Restore"}
                  </Button>
                )}
              </>
            )
          }
          summary={
            !creating && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
                <span className="rounded-md bg-secondary px-2.5 py-1 font-medium">
                  {record.active ? record.stageName : "Archived"}
                </span>
                {task ? (
                  <>
                    <span className="text-muted-foreground">
                      {String(record.projectName ?? "")}
                    </span>
                    <PriorityWidget
                      value={Number(record.priority)}
                      readonly={!rights.write}
                      disabled={saving}
                      onChange={(value) => change("priority", value)}
                    />
                    <UrgencyWidget
                      value={!!record.isUrgent}
                      readonly={!rights.write}
                      disabled={saving}
                      onChange={(value) => change("isUrgent", value)}
                    />
                    {record.completedAt ? (
                      <span>
                        Completed{" "}
                        {new Date(
                          String(record.completedAt),
                        ).toLocaleDateString()}
                      </span>
                    ) : record.startedAt ? (
                      <span>
                        Started{" "}
                        {new Date(
                          String(record.startedAt),
                        ).toLocaleDateString()}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <ProjectLinks record={record} />
                )}
                {budget && <TimeBudget budget={budget} />}
              </div>
            )
          }
        />
      </div>
      {!creating && (
        <Chatter model={kind} recordId={id} readonly={!record.active} />
      )}
    </div>
  );
}
