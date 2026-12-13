"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus, Users } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useViewSearch } from "@/context/ViewSearchContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { filtersToDomain } from "@/components/web/search-status-bar.types";
import { PaginationControls } from "../shared/PaginationControls";
import { formatTotals, pipelineRequest, type PipelineChoice, type PipelineTotals } from "./pipeline-api";
import { crmId, withCrmQuery } from "./crm-workspace-query";

interface Team extends PipelineChoice {
  companyId: PipelineChoice | string;
  teamLeaderId?: PipelineChoice;
  description?: string;
  memberCount: number;
  active: boolean;
  canEdit: boolean;
  metrics: { leads: number; open: PipelineTotals; won: PipelineTotals };
}

interface TeamResults {
  records: Team[];
  total: number;
  canCreate: boolean;
}

const route = "/web/crm/sales-teams";

export function SalesTeamOverview() {
  const params = useSearchParams();
  const company = crmId(params.get("company"));
  const { state } = useViewSearch();
  const text = useDebouncedValue(state.query, 300);
  const scope = JSON.stringify({
    search: { query: text, fields: ["name"] },
    domain: [...filtersToDomain(state.filters), ...(company ? [["companyId", "=", company]] : [])],
  });
  const [requestPage, setPage] = useState({ scope, offset: 0, limit: 12 });
  const { offset, limit } = requestPage.scope === scope ? requestPage : { offset: 0, limit: 12 };
  const query = JSON.stringify({ ...JSON.parse(scope), offset, limit, order: "name asc" });
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ query: string; data?: TeamResults; error?: string }>();

  useEffect(() => {
    let ignore = false;
    void pipelineRequest<TeamResults>("/crm/teams/overview", JSON.parse(query), company)
      .then((data) => { if (!ignore) setResult({ query, data }); })
      .catch((reason: Error) => { if (!ignore) setResult({ query, error: reason.message }); });
    return () => { ignore = true; };
  }, [company, query, retry]);

  const current = result?.query === query ? result : undefined;
  return (
    <main className="mx-auto max-w-[1600px] space-y-4 p-3 sm:p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-semibold tracking-tight">Sales Teams</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review assignments and the pipeline you can access.</p></div>
        {current?.data?.canCreate && <Link href={withCrmQuery(`${route}/new`, params.toString())} className={buttonVariants()}>
          <Plus /> New Sales Team
        </Link>}
      </header>
      {!current ? <div role="status" aria-label="Loading sales teams" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((index) => <div key={index} className="h-48 animate-pulse rounded-lg border bg-muted" />)}
      </div> : current.error ? <div role="alert" className="rounded-lg border p-4 text-sm">
        <p>{current.error}</p><Button className="mt-3" onClick={() => setRetry(retry + 1)}>Try again</Button>
      </div> : !current.data?.records.length ? <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No sales teams match this view.</p> :
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {current.data.records.map((team) => {
              const id = typeof team.companyId === "string" ? team.companyId : team.companyId?._id;
              const context = { company: id ?? "", team: team._id };
              const companyName = typeof team.companyId === "object" ? team.companyId?.name : undefined;
              const details = withCrmQuery(`${route}/${team._id}`, params.toString());
              return (
                <article key={team._id} className="flex min-w-0 flex-col rounded-lg border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="break-words font-semibold"><Link href={details} className="hover:underline">{team.name}</Link></h2>
                      {companyName && <p className="mt-0.5 break-words text-xs text-muted-foreground">{companyName}</p>}
                    </div>
                    <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{team.active ? "Active" : "Archived"}</span>
                  </div>
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Users aria-hidden="true" className="size-3.5 shrink-0" />{team.teamLeaderId?.name ?? "Leader unavailable"} · {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
                  </p>
                  {team.description && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{team.description}</p>}
                  <dl className="my-3 grid grid-cols-2 gap-x-3 gap-y-2 border-y py-2.5">
                    {[
                      ["Leads", team.metrics.leads], ["Open opportunities", team.metrics.open.count],
                      ["Pipeline value", formatTotals(team.metrics.open)], ["Won this month (UTC)", formatTotals(team.metrics.won)],
                    ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="break-words text-sm font-semibold tabular-nums">{value}</dd></div>)}
                  </dl>
                  <div className="mt-auto flex flex-wrap gap-2">
                    <Link href={withCrmQuery("/web/crm/leads", undefined, context)} className={buttonVariants({ variant: "outline", size: "sm" })}>View Leads</Link>
                    <Link href={withCrmQuery("/web/crm/opportunities", undefined, { ...context, view: "kanban" })} className={buttonVariants({ size: "sm" })}>View Pipeline</Link>
                    <Link href={details} className={buttonVariants({ variant: "ghost", size: "sm" })}>{team.canEdit ? "Edit Team" : "View Team Details"}</Link>
                  </div>
                </article>
              );
            })}
          </div>
          <PaginationControls offset={offset} limit={limit} total={current.data.total}
            onOffsetChange={(offset) => setPage({ scope, offset, limit })}
            onLimitChange={(limit) => setPage({ scope, offset: 0, limit })} />
        </>
      }
    </main>
  );
}
