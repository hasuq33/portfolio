"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors,
} from "@dnd-kit/core";
import { Plus, RefreshCw, Settings2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useViewSearch } from "@/context/ViewSearchContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/utils";
import { filtersToDomain, type ViewDomainCondition } from "@/components/web/search-status-bar.types";
import { OpportunityCardContent, PipelineLane } from "./PipelineLane";
import { StageQuickCreate } from "./PipelineQuickCreate";
import {
  fallbackLane, moveStageTotals, pipelineRequest, stagesRoute, type OpportunityCardData,
  type PipelineStage, type PipelineSummary,
} from "./pipeline-api";
import { withCrmQuery } from "./crm-workspace-query";

const searchFields = ["name", "contactName", "companyName", "email", "phone"];
const selectClass = "h-9 max-w-full rounded-md border bg-background px-2 text-sm";
const sorts = [
  { label: "Newest first", value: "createdAt desc" },
  { label: "Highest priority", value: "priority desc" },
  { label: "Recently updated", value: "updatedAt desc" },
  { label: "Highest expected revenue", value: "expectedRevenue desc" },
  { label: "Expected closing", value: "dateDeadline asc" },
];

type PendingMove = { card: OpportunityCardData; source: string; destination: string; query: string };
type SavedMove = Pick<OpportunityCardData, "status" | "probability" | "updatedAt" | "version"> & { stageId: string };

export function OpportunityPipeline({ companyId, salesTeamId, filterDomain, workspaceQuery }: {
  companyId: string;
  salesTeamId?: string;
  filterDomain?: ViewDomainCondition[];
  workspaceQuery?: string;
}) {
  const dndId = useId();
  const { state } = useViewSearch();
  const queryText = useDebouncedValue(state.query, 300).trim();
  const domain = [...(filterDomain ?? []), ...filtersToDomain(state.filters)];
  const [order, setOrder] = useState(sorts[0].value);
  const query = JSON.stringify({
    domain,
    order,
    search: { query: queryText, fields: state.searchField ? [state.searchField] : searchFields },
    ...(salesTeamId && { salesTeamId }),
  });
  const [quickStage, setQuickStage] = useState<string>();
  const [addingStage, setAddingStage] = useState(false);
  const [foldedStages, setFoldedStages] = useState<Record<string, boolean>>({});
  const [summary, setSummary] = useState<{ query: string; data: PipelineSummary }>();
  const [revision, setRevision] = useState(0);
  const [laneVersions, setLaneVersions] = useState<Record<string, number>>({});
  const [requestError, setRequestError] = useState<{ query: string; message: string }>();
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const [pending, setPending] = useState<PendingMove>();
  const pendingRef = useRef(false);
  const [drag, setDrag] = useState<{ card: OpportunityCardData; lane: string }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 7 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 230, tolerance: 8 } }),
  );
  const current = summary?.query === query ? summary.data : undefined;
  const error = requestError?.query === query ? requestError.message : "";
  const activeMove = pending?.query === query ? pending : undefined;

  useEffect(() => {
    let ignore = false;
    void pipelineRequest<PipelineSummary>("/crm/pipeline/search", JSON.parse(query), companyId)
      .then((data) => {
        if (!ignore) { setSummary({ query, data }); setRequestError(undefined); }
      })
      .catch((reason: Error) => {
        if (!ignore) setRequestError({ query, message: reason.message });
      });
    return () => { ignore = true; };
  }, [companyId, query, revision]);

  const refresh = () => {
    setRequestError(undefined);
    setLaneVersions((versions) => ({ all: (versions.all ?? 0) + 1 }));
    setRevision((value) => value + 1);
  };
  const matches = (stageId: string, status: string) => domain.every(([field, op, value]) =>
    op !== "=" || (field === "status" ? status === value : field === "stageId" ? stageId === value : true));
  const move = async (card: OpportunityCardData, source: string, destination: string) => {
    const stage = current?.stages.find((candidate) => candidate._id === destination);
    if (pendingRef.current || !card.canMove || source === destination || !stage || !current) return;
    pendingRef.current = true;
    setFeedback(undefined);
    const nextStatus = stage.isWon ? "won" : "open";
    setPending({
      source, query,
      destination: matches(destination, nextStatus) ? destination : "",
      card: { ...card, status: nextStatus, probability: stage.isWon ? 100 : card.status === "won" ? 0 : card.probability },
    });
    try {
      const saved = await pipelineRequest<SavedMove>(
        `/crm/opportunities/${card._id}/stage`,
        { stageId: destination, updatedAt: card.updatedAt, version: card.version }, companyId,
      );
      setSummary((previous) => {
        if (!previous || previous.query !== query) return previous;
        const target = saved.stageId ?? destination;
        const update = (lane: PipelineStage) => moveStageTotals(
          lane, source, matches(target, saved.status ?? nextStatus) ? target : "", card.expectedRevenue, card.currencyCode,
        );
        const fallback = previous.data.fallback && update({
          _id: fallbackLane, name: "Other stages", ...previous.data.fallback,
        });
        return { query, data: { ...previous.data, stages: previous.data.stages.map(update), fallback: fallback?.count ? fallback : null } };
      });
      setLaneVersions((versions) => ({
        ...versions, [source]: (versions[source] ?? 0) + 1, [destination]: (versions[destination] ?? 0) + 1,
      }));
      setRevision((value) => value + 1);
      setFeedback({ error: false, message: `Moved ${card.name} to ${stage.name}.` });
    } catch (reason) {
      setFeedback({ error: true, message: reason instanceof Error ? reason.message : "Could not move the opportunity." });
    } finally {
      setPending(undefined);
      pendingRef.current = false;
    }
  };

  const stages = current?.stages ?? [];
  const lanes = current?.fallback ? [...stages, {
    _id: fallbackLane, name: salesTeamId ? "Archived or missing stage" : "Team-specific or archived stages", ...current.fallback,
  }] : stages;
  const matchingCount = lanes.reduce((sum, stage) => sum + stage.count, 0);
  const firstStage = stages.find((stage) => !stage.isWon);
  const scrollToStage = (id: string) => Array.from(scrollRef.current?.children ?? [])
    .find((child) => child.getAttribute("data-lane") === id)?.scrollIntoView?.({ block: "nearest", inline: "start" });
  const openQuickCreate = (id: string) => {
    setFoldedStages((current) => ({ ...current, [id]: false }));
    setQuickStage(id);
    scrollToStage(id);
  };

  return (
    <main className="w-full min-w-0 space-y-3 px-3 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Opportunities</h1>
          {current && <p className="text-xs text-muted-foreground">{matchingCount} visible {matchingCount === 1 ? "opportunity" : "opportunities"}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {current?.canCreate && firstStage && <Button type="button" size="sm" onClick={() => openQuickCreate(firstStage._id)}>
            <Plus /> New Opportunity
          </Button>}
          <select aria-label="Sort opportunities" className={selectClass} value={order} onChange={(event) => setOrder(event.target.value)}>
            {sorts.map((sort) => <option key={sort.value} value={sort.value}>{sort.label}</option>)}
          </select>
          {current?.canManage && <Link href={withCrmQuery(stagesRoute, undefined, { company: companyId })}
            aria-label="Manage stages" title="Manage stages" className={buttonVariants({ variant: "outline", size: "icon-sm" })}><Settings2 /></Link>}
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh pipeline" title="Refresh pipeline"
            disabled={Boolean(pending)} onClick={refresh}><RefreshCw /></Button>
        </div>
      </div>
      {feedback && <div role={feedback.error ? "alert" : "status"}
        className={cn("flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm",
          feedback.error ? "border-destructive/40 text-destructive" : "bg-muted/40")}>
        <p className="min-w-0 break-words">{feedback.message}</p>
        {feedback.error && <Button type="button" variant="outline" size="sm" onClick={() => { setFeedback(undefined); refresh(); }}>Refresh board</Button>}
      </div>}
      {error ? <div role="alert" className="rounded-xl border p-4 text-sm">
        <p>{error}</p><Button className="mt-3" variant="outline" onClick={refresh}>Try again</Button>
      </div> : !current ? <div role="status" aria-label="Loading opportunity pipeline" className="flex gap-3 overflow-hidden">
        {[1, 2, 3].map((index) => <div key={index} className="h-40 w-64 shrink-0 rounded-lg border bg-muted motion-safe:animate-pulse" />)}
      </div> : <>
        {lanes.length > 1 && <select defaultValue="" aria-label="Jump to stage" className={cn(selectClass, "sm:hidden")}
          onChange={(event) => { scrollToStage(event.target.value); event.target.value = ""; }}>
          <option value="" disabled>Jump to stage</option>
          {lanes.map((stage) => <option key={stage._id} value={stage._id}>{stage.name}</option>)}
        </select>}
        {!salesTeamId && current.fallback && <p className="text-xs text-muted-foreground">Select a sales team to open its dedicated stages.</p>}
        {!stages.length && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          No active stages for this company and team. {current.canCreateStage ? "Add a stage to start the pipeline." : "Ask a company administrator to add one."}
        </p>}
        <DndContext id={dndId} sensors={sensors} collisionDetection={pointerWithin}
          onDragStart={({ active }) => setDrag(active.data.current as typeof drag)}
          onDragCancel={() => setDrag(undefined)}
          onDragEnd={({ active, over }) => {
            setDrag(undefined);
            const entry = active.data.current as typeof drag;
            if (entry?.card && over) void move(entry.card, entry.lane, String(over.id));
          }}>
          <div ref={scrollRef} aria-label="Pipeline stages" tabIndex={0}
            className="flex min-h-[28rem] min-w-0 max-w-full snap-x items-stretch overflow-auto rounded-md border bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {lanes.map((stage) => <PipelineLane
              key={`${query}:${stage._id}:${laneVersions.all ?? 0}:${laneVersions[stage._id] ?? 0}`}
              stage={activeMove ? moveStageTotals(stage, activeMove.source, activeMove.destination, activeMove.card.expectedRevenue, activeMove.card.currencyCode) : stage}
              companyId={companyId} salesTeamId={salesTeamId} workspaceQuery={workspaceQuery} query={query}
              canEditStage={current.canEditStage} canCreate={current.canCreate && !stage.isWon}
              folded={foldedStages[stage._id] ?? Boolean(stage.fold)}
              quickCreate={quickStage === stage._id && current.canCreate}
              onFold={() => {
                setQuickStage((value) => value === stage._id ? undefined : value);
                setFoldedStages((value) => ({ ...value, [stage._id]: !(value[stage._id] ?? stage.fold) }));
              }}
              onQuickCreate={() => openQuickCreate(stage._id)} onQuickClose={() => setQuickStage(undefined)}
              onCreated={() => {
                setQuickStage(undefined); setFeedback({ error: false, message: `Opportunity added to ${stage.name}.` }); refresh();
              }}
              destinations={stages} moving={Boolean(pending)} dragSource={drag?.lane}
              outgoing={activeMove?.source === stage._id ? activeMove.card._id : undefined}
              incoming={activeMove?.destination === stage._id ? activeMove.card : undefined}
              onMove={move} onStageChanged={refresh}
            />)}
            {current.canCreateStage && <div className="w-64 shrink-0 snap-start p-2">
              {addingStage ? <StageQuickCreate companyId={companyId} salesTeamId={salesTeamId}
                sequence={Math.max(0, ...stages.map((stage) => stage.sequence ?? 0)) + 10}
                onCreated={() => { setAddingStage(false); refresh(); }} onCancel={() => setAddingStage(false)} /> :
                <Button type="button" size="sm" variant="ghost" onClick={() => setAddingStage(true)}><Plus /> Add stage</Button>}
            </div>}
          </div>
          <DragOverlay dropAnimation={null}>
            {drag && <div aria-hidden="true" className="grid w-full gap-2 rounded-lg border border-primary bg-card p-3 shadow-xl">
              <OpportunityCardContent card={drag.card} preview />
            </div>}
          </DragOverlay>
        </DndContext>
      </>}
    </main>
  );
}
