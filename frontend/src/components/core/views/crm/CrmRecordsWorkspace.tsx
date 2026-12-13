"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useUser } from "@/context/UserContext";
import { ActivityFeed } from "@/components/communication/ActivityFeed";
import { ActivityWidget } from "@/components/communication/ActivityWidget";
import type { ModelRecord } from "../shared/types";
import { Button } from "@/components/ui/button";
import { ManyToManyWidget } from "@/components/core/widgets/many2many";
import { ModelWorkspace } from "../shared/ModelWorkspace";
import type { ModelViewConfig } from "../shared/model-view-config";
import { OpportunityPipeline } from "./OpportunityPipeline";
import { pipelineRequest, type PipelineChoice } from "./pipeline-api";
import { changeCrmUrl, crmDay, crmDomain, crmId, withCrmQuery } from "./crm-workspace-query";

const selectClass = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring";
type Choice = PipelineChoice & { active?: boolean };
type Choices = { entries?: Choice[]; error?: string };

function useChoices(url: string, company?: string, team?: string) {
  const [result, setResult] = useState<Choices & { request?: string }>({});
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([url, company, team, retry]);
  useEffect(() => {
    if (!url) return;
    let ignore = false;
    const domain = team ? [["salesTeamId", "=", team]] : [];
    void pipelineRequest<Choice[]>(url, { domain, order: url.includes("stages") ? "sequence asc" : "name asc", limit: 200 }, company)
      .then((entries) => { if (!ignore) setResult({ request: key, entries }); })
      .catch((reason: Error) => { if (!ignore) setResult({ request: key, error: reason.message }); });
    return () => { ignore = true; };
  }, [url, company, team, key]);
  return { ...(result.request === key ? result : {}), retry: () => setRetry((value) => value + 1) };
}

function leadCard(record:ModelRecord) {
  const name=String(record.name);
  const contact=[record.companyName,record.contactName].filter(Boolean).join(" · ");
  const seller=record.userId as PipelineChoice|null;
  return <article className="flex h-full min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 text-sm hover:border-ring/50">
    <div className="flex items-start justify-between gap-2">
      <h2 className="min-w-0 break-words font-semibold">{name}</h2>
      {!!record.priority&&<span className="rounded bg-muted px-1.5 py-0.5 text-xs capitalize">{String(record.priority)}</span>}
    </div>
    {contact&&<p className="truncate text-muted-foreground">{contact}</p>}
    <p className="truncate text-xs text-muted-foreground">{String(record.email||record.phone||"")}</p>
    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-2">
      <ActivityWidget recordId={record._id} name={name}/>
      <span className="truncate text-xs text-muted-foreground">{seller?.name||"Unassigned"}</span>
    </div>
  </article>;
}

export function CrmRecordsWorkspace({ config, opportunity }: { config: ModelViewConfig; opportunity: boolean }) {
  const { user, loading } = useUser();
  const params = useSearchParams();
  const requestedCompany = crmId(params.get("company")) || user?.access.currentCompanyId;
  const companies = useChoices(user?.access.modelAccess.leads?.read ? "/crm/lookups/companies/search" : "");
  const company = companies.entries?.find((item) => item._id === requestedCompany)?._id ?? companies.entries?.[0]?._id ?? "";
  const requestedTeam = crmId(params.get("team"));
  const teams = useChoices(company ? "/api/CrmSalesTeam/search" : "", company);
  const team = teams.entries ? teams.entries.find((item) => item._id === requestedTeam)?._id ?? "" : requestedTeam;
  const people = useChoices(company ? "/crm/lookups/users/search" : "", company, team);
  const stages = useChoices(company && opportunity ? "/crm/lookups/stages/search" : "", company, team);
  const [refinements, setRefinements] = useState(false);
  const allowUnassigned = Boolean(user?.access.modelAccess.crm_team?.read);
  const domainKey = JSON.stringify(crmDomain(params, company, team, allowUnassigned));
  const domain = useMemo(() => JSON.parse(domainKey) as ReturnType<typeof crmDomain>, [domainKey]);
  const context = withCrmQuery("/", params.toString(), { company, team }).slice(2);
  const tags = params.getAll("tag").map(crmId).filter(Boolean);
  const tagsField = useMemo(() => ({
    name: "crm-tag-filter", label: "Tags", widget: "many2many" as const,
    relation: { model: "CrmTag", labelField: "name", colorField: "color", contextCompanyId: company },
  }), [company]);
  const filter = (key: string, value: string | null) => changeCrmUrl({ [key]: value });
  const errors = [companies, teams, people, stages].filter((result) => result.error);
  if (loading) return <div role="status" aria-label="Loading CRM workspace" className="m-4 h-32 animate-pulse rounded-xl border bg-muted" />;
  if (!user?.access.modelAccess.leads?.read) return <ModelWorkspace config={config} />;
  if (!company) {
    return <div className="m-4 rounded-xl border p-5 text-sm">
      <p>{companies.error ?? (companies.entries ? "No active company is available for CRM." : "Loading companies…")}</p>
      {companies.error && <Button variant="outline" className="mt-3" onClick={companies.retry}>Try again</Button>}
    </div>;
  }
  const integerOptions = (entries: Choice[] | undefined) => entries?.map((item) =>
    <option key={item._id} value={item._id}>{item.name}{item.active === false ? " (archived)" : ""}</option>);
  const hasFilters = ["seller", "stage", "priority", "from", "to", "created", "tag"].some((key) => params.has(key));
  return (
    <>
      <div className="mx-3 mt-3 flex min-w-0 flex-wrap items-end gap-2 rounded-lg border bg-card p-2.5 text-xs sm:mx-5">
        <label className="grid min-w-28 flex-1 gap-1 sm:max-w-56">Company
          <select className={selectClass} value={company} onChange={(event) => changeCrmUrl({
            company: event.target.value, team: null, seller: null, stage: null, tag: null,
          })}>{integerOptions(companies.entries)}</select>
        </label>
        <label className="grid min-w-28 flex-1 gap-1 sm:max-w-56">Sales team
          <select className={selectClass} value={team} disabled={!teams.entries} onChange={(event) =>
            changeCrmUrl({ team: event.target.value, stage: null, seller: null })}>
            <option value="">All teams</option>{integerOptions(teams.entries)}
          </select>
        </label>
        <Button type="button" size="sm" variant={refinements || hasFilters ? "secondary" : "outline"}
          aria-expanded={refinements} aria-controls="crm-record-filters"
          onClick={() => setRefinements(!refinements)}>More filters{hasFilters ? " •" : ""}</Button>
        {refinements && <div id="crm-record-filters" className="grid w-full gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-1">Salesperson
            <select className={selectClass} value={params.get("seller") ?? ""} onChange={(event) => filter("seller", event.target.value)}>
              <option value="">All visible</option><option value={user._id}>My {opportunity ? "opportunities" : "leads"}</option>
              {allowUnassigned && <option value="unassigned">Unassigned</option>}
              {integerOptions(people.entries?.filter((item) => item._id !== user._id))}
            </select>
          </label>
          {opportunity && <label className="grid gap-1">Stage
            <select className={selectClass} value={params.get("stage") ?? ""} onChange={(event) => filter("stage", event.target.value)}>
              <option value="">All stages</option>{integerOptions(stages.entries)}
            </select>
          </label>}
          <label className="grid gap-1">Priority<select className={selectClass} value={params.get("priority") ?? ""} onChange={(event) => filter("priority", event.target.value)}>
            <option value="">All priorities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select></label>
          {opportunity && (["from", "to"] as const).map((key) => <label key={key} className="grid gap-1">Closing {key}
            <input className={selectClass} type="date" value={crmDay(params.get(key))} onChange={(event) => filter(key, event.target.value)} />
          </label>)}
          <label className="grid gap-1">Created since<input className={selectClass} type="date" value={crmDay(params.get("created"))} onChange={(event) => filter("created", event.target.value)} /></label>
          <ManyToManyWidget field={tagsField} value={tags} onChange={(value) => changeCrmUrl({ tag: value })} density="compact" />
          {hasFilters && <Button type="button" variant="ghost" className="justify-self-start" onClick={() =>
            changeCrmUrl({ seller: null, stage: null, priority: null, from: null, to: null, created: null, tag: null })}>Clear extra filters</Button>}
        </div>}
        {errors.length > 0 && <p role="alert" className="w-full text-destructive">Some CRM choices could not be loaded.{" "}
          <button type="button" className="underline" onClick={() => errors.forEach((result) => result.retry())}>Retry</button></p>}
      </div>
      <ActivityFeed model={config.model} companyId={company} key={company+config.model}>
      <ModelWorkspace config={config} key={config.route} listDomain={domain} workspaceQuery={context} accessCompanyId={company}
        renderCard={opportunity?undefined:leadCard}
        alternateListView={opportunity ? <OpportunityPipeline key={`${company}:${team}`} companyId={company}
          salesTeamId={team || undefined} filterDomain={domain} workspaceQuery={context} /> : undefined} />
      </ActivityFeed>
    </>
  );
}
