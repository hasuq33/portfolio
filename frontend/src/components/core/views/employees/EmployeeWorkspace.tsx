"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Users, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { SearchStatusBar } from "@/components/web/SearchStatusBar";
import SideBar from "@/components/web/SideBar";
import {
  UrlViewSearchProvider,
  useViewSearch,
} from "@/context/ViewSearchContext";
import type { ViewSearchConfig } from "@/components/web/search-status-bar.types";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { recordApi } from "@/lib/record-api";
import { KanbanView } from "../shared/KanbanView";
import { ListView } from "../shared/ListView";
import { PaginationControls } from "../shared/PaginationControls";
import { changeQuery, suffix } from "../projects/types";
import { EmployeeForm } from "./EmployeeForm";
import {
  employeeRoot,
  imageUrl,
  type Employee,
  type Company,
} from "./employee";
import { TimesheetList, timeSearch } from "./TimesheetList";

const directory = (admin: boolean): ViewSearchConfig => ({
  defaultView: "kanban",
  showViewLabels: true,
  placeholder: "Search employees, references, departments or contact details…",
  viewOptions: [
    { value: "kanban", label: "Kanban" },
    { value: "list", label: "List" },
  ],
  groupByOptions: [
    ["companyId", "Company"],
    ["department", "Department"],
    ["jobPosition", "Job position"],
    ["managerId", "Manager"],
  ].map(([value, label]) => ({ value, label })),
  filterOptions: [
    ["active", "Active", "active"],
    ["archived", "Archived", "active"],
    ["mine", "My profile", "self"],
    ...(admin
      ? [
          ["linked", "With user access", "account"],
          ["unlinked", "Without user access", "account"],
        ]
      : []),
  ].map(([id, label, field]) => ({
    id,
    label,
    field,
    operator: "=" as const,
    value: id,
  })),
});
const adminSearch = directory(true),
  ownSearch = directory(false);
export function EmployeeWorkspace({
  id,
  timesheets,
}: {
  id?: string;
  timesheets: boolean;
}) {
  const [companies, setCompanies] = useState<Company[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let ignore = false;
    void recordApi<{ companies: Company[] }>("/hr/options")
      .then((result) => {
        if (!ignore) setCompanies(result.companies);
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, []);
  if (error)
    return (
      <div role="alert" className="p-4">
        {error}{" "}
        <Link href="/web" className="underline">
          Applications
        </Link>
      </div>
    );
  if (!companies)
    return (
      <div
        role="status"
        aria-label="Loading employees"
        className="m-4 h-32 animate-pulse rounded-xl bg-muted"
      />
    );
  const admin = companies.some((c) => c.admin);
  return (
    <UrlViewSearchProvider
      config={timesheets ? timeSearch : admin ? adminSearch : ownSearch}
    >
      <div data-workspace className="flex h-full min-w-0 overflow-hidden">
        <SideBar
          menuTitle="Employees"
          compactOnMobile
          menus={[
            {
              key: "hr",
              name: "Employees",
              icon: <Users className="size-5" />,
              href: employeeRoot,
              sequence: 1,
            },
          ]}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <SearchStatusBar />
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            {timesheets && id ? (
              <TimesheetList employeeId={id} />
            ) : id ? (
              <EmployeeForm id={id} companies={companies} />
            ) : (
              <Directory admin={admin} companies={companies} />
            )}
          </div>
        </div>
      </div>
    </UrlViewSearchProvider>
  );
}
function Photo({ row, small }: { row: Employee; small?: boolean }) {
  return (
    <Avatar className={small ? "size-8" : "size-14 shrink-0"}>
      {row.hasImage && <AvatarImage src={imageUrl(row)} alt="" />}
      <AvatarFallback className="bg-primary/10 font-semibold text-primary">
        {row.name.trim()[0]?.toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
function status(row: Employee) {
  return (
    <span
      className={
        "text-xs " +
        (row.active
          ? "text-emerald-700 dark:text-emerald-300"
          : "text-muted-foreground")
      }
    >
      {row.active ? "Active" : "Archived"}
    </span>
  );
}
function card(e: Employee) {
  return (
    <article className="flex h-full flex-col gap-3 rounded-xl border bg-card p-4 text-sm hover:border-primary/50">
      <div className="flex min-w-0 items-center gap-3">
        <Photo row={e} />
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{e.name}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {[e.jobPosition, e.department].filter(Boolean).join(" · ") ||
              e.employeeCode}
          </p>
        </div>
      </div>
      <div className="grid gap-1 text-xs">
        {e.workEmail && <span className="truncate">{e.workEmail}</span>}
        {e.workPhone && <span>{e.workPhone}</span>}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
        <span className="truncate">{e.companyName}</span>
        {status(e)}
      </div>
    </article>
  );
}
function Directory({
  admin,
  companies,
}: {
  admin: boolean;
  companies: Company[];
}) {
  const { state } = useViewSearch(),
    params = useSearchParams(),
    router = useRouter();
  const companyId = params.get("company") || "",
    userId = params.get("userId"),
    order = params.get("order") || "name",
    groupBy = state.groupBy;
  const q = useDebouncedValue(state.query);
  const [limit, setLimit] = useState(24);
  const key = JSON.stringify({
    companyId,
    ...(userId !== null && { userId }),
    order,
    groupBy,
    q,
    filters: state.filters.map((f) => f.id),
    limit,
  });
  const [position, setPosition] = useState({ key, offset: 0 });
  const offset = position.key === key ? position.offset : 0;
  const [result, setResult] = useState<{
    request: string;
    records: Employee[];
    linkedUser?: string;
    total: number;
  }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [changing, setChanging] = useState(false);
  const setActive = async (e: Employee) => {
    if (
      changing ||
      !window.confirm((e.active ? "Archive " : "Restore ") + e.name + "?")
    )
      return;
    setChanging(true);
    try {
      await recordApi(
        "/hr/employees/" + e._id,
        { version: e.version, active: !e.active },
        "PUT",
      );
      setRetry((n) => n + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChanging(false);
    }
  };
  const request = key + offset;
  useEffect(() => {
    let ignore = false;
    void recordApi<{ records: Employee[]; total: number; linkedUser?: string }>(
      "/hr/employees/search",
      { ...JSON.parse(key), offset },
    )
      .then((page) => {
        if (!ignore) {
          if (!page.records.length && offset > 0)
            setPosition({ key, offset: 0 });
          setResult({ ...page, request });
          setError("");
        }
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [request, offset, key, retry]);
  const column = (
    id: string,
    label: string,
    render = (row: Employee) => String(row[id] ?? "—") as React.ReactNode,
  ) => ({ id, label, render });
  const columns = [
    column("employeeCode", "Reference"),
    column("name", "Employee", (row) => (
      <div className="flex items-center gap-2 whitespace-nowrap">
        <Photo row={row} small />
        {row.name}
      </div>
    )),
    column("jobPosition", "Job position"),
    column("department", "Department"),
    column("managerName", "Manager"),
    column("workEmail", "Work email"),
    column("companyName", "Company"),
    ...(admin
      ? [
          column("linked", "Account", (e) =>
            e.linked === undefined ? "—" : e.linked ? "Linked" : "Not linked",
          ),
        ]
      : []),
    column("active", "Status", status),
    ...(result?.records.some((e) => e.canArchive)
      ? [
          column("archive", "", (e) =>
            e.canArchive ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={changing}
                onClick={() => void setActive(e)}
              >
                {e.active ? "Archive" : "Restore"}
              </Button>
            ) : null,
          ),
        ]
      : []),
  ];
  const display = (records: Employee[]) => {
    const props = {
      records,
      getRecordId: (r: Employee) => r._id,
      onOpenRecord: (r: Employee) =>
        router.push(employeeRoot + "/" + r._id + suffix(params)),
      emptyTitle: "No employees found",
      emptyDescription: "Try changing the search or filters.",
    };
    return state.view === "list" ? (
      <ListView {...props} columns={columns} />
    ) : (
      <KanbanView {...props} renderCard={card} />
    );
  };
  const group = (row: Employee) =>
    String(
      row[
        groupBy === "companyId"
          ? "companyName"
          : groupBy === "managerId"
            ? "managerName"
            : groupBy!
      ] || "Unassigned",
    );
  const css = "h-9 max-w-44 rounded-md border bg-card px-2 text-sm";
  return (
    <section className="mx-auto max-w-[1600px] space-y-4 p-3 sm:p-5">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">Employees</h1>
        {companies.length > 1 && (
          <select
            aria-label="Company"
            className={css}
            value={companyId}
            onChange={(e) => changeQuery({ company: e.target.value })}
          >
            <option value="">All companies</option>
            {companies.map((c) => (
              <option value={c._id} key={c._id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Sort employees"
          className={css}
          value={order}
          onChange={(e) => changeQuery({ order: e.target.value })}
        >
          {Object.entries({
            name: "Name",
            employeeCode: "Reference",
            department: "Department",
            jobPosition: "Job position",
            joiningDate: "Joining date",
            recent: "Recently updated",
          }).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        {userId === null &&
          companies.some(
            (c) => c.create && (!companyId || companyId === c._id),
          ) && (
            <Link
              className={buttonVariants({ size: "sm" })}
              href={employeeRoot + "/new" + suffix(params)}
            >
              <Plus />
              New Employee
            </Link>
          )}
      </header>
      {userId !== null && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {result?.request === request && result.linkedUser && !error && (
            <Link
              className="font-medium hover:underline"
              href={"/web/settings/users/" + userId}
            >
              Linked to @{result.linkedUser}
            </Link>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => changeQuery({ userId: null })}
          >
            Clear user filter
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert">
          {error} <Button onClick={() => setRetry((n) => n + 1)}>Retry</Button>
        </p>
      ) : result?.request !== request ? (
        <div role="status" className="h-40 animate-pulse rounded-xl bg-muted" />
      ) : (
        <>
          {groupBy && result.records.length
            ? [...new Set(result.records.map(group))].map((name) => (
                <details open key={name}>
                  <summary className="cursor-pointer pb-3 text-sm font-semibold">
                    {name}
                  </summary>
                  {display(result.records.filter((r) => group(r) === name))}
                </details>
              ))
            : display(result.records)}
          <PaginationControls
            limit={limit}
            offset={offset}
            total={result.total}
            onLimitChange={setLimit}
            onOffsetChange={(offset) => setPosition({ key, offset })}
          />
        </>
      )}
    </section>
  );
}
