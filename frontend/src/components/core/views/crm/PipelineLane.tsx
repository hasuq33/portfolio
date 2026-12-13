"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Loader2,
  Plus,
  Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActivityWidget } from "@/components/communication/ActivityWidget";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isHexColor, relationColorStyle } from "@/lib/color";
import { cn } from "@/lib/utils";
import { OpportunityQuickCreate, PriorityStars } from "./PipelineQuickCreate";
import {
  fallbackLane,
  formatRevenue,
  formatTotals,
  opportunityRoute,
  pipelineRequest,
  stagesRoute,
  type OpportunityCardData,
  type PipelinePage,
  type PipelineStage,
} from "./pipeline-api";
import { withCrmQuery } from "./crm-workspace-query";
const closingDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function OpportunityCardContent({
  card,
  preview = false,
  onPriority,
  disabled,
  workspaceQuery,
}: {
  card: OpportunityCardData;
  preview?: boolean;
  onPriority?: (priority: OpportunityCardData["priority"]) => void;
  disabled?: boolean;
  workspaceQuery?: string;
}) {
  const customer = [card.companyName, card.contactName]
    .filter(Boolean)
    .join(" · ");
  const salesperson = card.userId?.name || "Unassigned";
  const initials =
    card.userId?.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0])
      .join("") || "–";
  return (
    <>
      <div className="min-w-0 pr-10">
        {preview ? (
          <p className="truncate font-semibold">{card.name}</p>
        ) : (
          <Link
            href={withCrmQuery(`${opportunityRoute}/${card._id}`, workspaceQuery)}
            draggable={false}
            title={card.name}
            className="line-clamp-2 break-words text-sm font-semibold leading-snug before:absolute before:inset-0 before:rounded-md focus-visible:outline-none focus-visible:before:ring-2 focus-visible:before:ring-ring"
          >
            {card.name}
          </Link>
        )}
        {customer && (
          <p
            className="mt-1 truncate text-xs text-muted-foreground"
            title={customer}
          >
            {customer}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span
          className="min-w-0 break-all text-base font-semibold tabular-nums"
          aria-label={`Expected revenue ${formatRevenue(card.expectedRevenue ?? 0, card.currencyCode)}`}
        >
          {formatRevenue(card.expectedRevenue ?? 0, card.currencyCode)}
        </span>
        <span
          className="text-xs text-muted-foreground"
          aria-label={`${card.probability}% probability`}
        >
          {card.probability}% probability
        </span>
      </div>
      {card.tagIds?.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-1" aria-label="Tags">
          {card.tagIds.slice(0, 4).map((tag) => (
            <li
              key={tag._id}
              title={tag.name}
              style={relationColorStyle(tag.color)}
              className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground"
            >
              {tag.name}
            </li>
          ))}
          {card.tagIds.length > 4 && (
            <li
              className="text-xs text-muted-foreground"
              title={card.tagIds
                .slice(4)
                .map((tag) => tag.name)
                .join(", ")}
            >
              +{card.tagIds.length - 4}
            </li>
          )}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <PriorityStars
          value={card.priority}
          onChange={onPriority}
          disabled={disabled}
        />
        {card.status !== "open" && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 font-medium",
              card.status === "won"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "bg-destructive/10 text-destructive",
            )}
          >
            {card.status === "won" ? "Won" : "Lost"}
          </span>
        )}
      </div>
      {!preview && <ActivityWidget recordId={card._id} name={card.name} disabled={disabled} />}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5" title={salesperson}>
          <Avatar aria-hidden="true" className="size-6 shrink-0">
            {card.userId?.hasAvatar && <AvatarImage alt="" src={`${process.env.NEXT_PUBLIC_BACKEND_URL ?? ""}/users/${card.userId._id}/avatar?v=${encodeURIComponent(card.userId.updatedAt ?? "")}`} />}
            <AvatarFallback className="text-[10px] font-semibold uppercase">{initials}</AvatarFallback>
          </Avatar>
          <span className="truncate">{salesperson}</span>
        </span>
        {card.dateDeadline && (
          <span
            className="flex items-center gap-1"
            title="Expected closing date"
          >
            <CalendarDays className="size-3.5" />
            <time dateTime={card.dateDeadline}>
              {closingDate.format(new Date(card.dateDeadline))}
            </time>
          </span>
        )}
      </div>
    </>
  );
}

interface MoveProps {
  destinations: PipelineStage[];
  moving: boolean;
  onMove: (
    card: OpportunityCardData,
    source: string,
    destination: string,
  ) => void;
}

function OpportunityCard({
  card,
  lane,
  destinations,
  moving,
  onMove,
  companyId,
  workspaceQuery,
  onPrioritySaved,
}: MoveProps & {
  card: OpportunityCardData;
  lane: string;
  companyId: string;
  workspaceQuery?: string;
  onPrioritySaved: () => void;
}) {
  const canMove =
    card.canMove && destinations.some((stage) => stage._id !== lane);
  const [priority, setPriority] = useState(card.priority);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { setNodeRef, isDragging, listeners } = useDraggable({
    id: card._id,
    data: { card, lane },
    disabled: !canMove || moving || saving,
  });
  const changePriority = async (next: OpportunityCardData["priority"]) => {
    if (saving || moving || next === priority) return;
    const previous = priority;
    setPriority(next);
    setSaving(true);
    setError("");
    try {
      await pipelineRequest(
        `/api/CrmLead/${card._id}`,
        { priority: next, version: card.version },
        companyId,
        "PUT",
      );
      onPrioritySaved();
    } catch (reason) {
      setPriority(previous);
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not update the priority.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <article
      ref={setNodeRef}
      onMouseDown={(event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest("button, [role='menuitem']")
        )
          listeners?.onMouseDown?.(event);
      }}
      onTouchStart={(event) => {
        if (!(event.target instanceof Element) || !event.target.closest("button, [role='menuitem']"))
          listeners?.onTouchStart?.(event);
      }}
      className={cn(
        "relative grid min-w-0 gap-1.5 rounded-md border bg-card p-3 text-card-foreground shadow-xs motion-safe:transition-colors hover:border-ring/50",
        canMove && !moving && "md:cursor-grab md:active:cursor-grabbing",
        isDragging && "opacity-40",
      )}
    >
      <OpportunityCardContent
        card={{ ...card, priority }}
        onPriority={card.canMove ? changePriority : undefined}
        disabled={saving || moving}
        workspaceQuery={workspaceQuery}
      />
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      {canMove && (
        <div className="absolute right-1.5 top-1 z-10 flex items-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={moving || saving}
                title="Opportunity actions"
                aria-label={`Move ${card.name} to stage`}
                className="size-10 cursor-pointer text-muted-foreground md:size-8"
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="max-h-72 w-56 overflow-y-auto"
            >
              <DropdownMenuItem asChild>
                <Link href={withCrmQuery(`${opportunityRoute}/${card._id}`, workspaceQuery)}>
                  Edit opportunity
                </Link>
              </DropdownMenuItem>
              <DropdownMenuLabel>Move to stage</DropdownMenuLabel>
              {destinations
                .filter((stage) => stage._id !== lane)
                .map((stage) => (
                  <DropdownMenuItem
                    key={stage._id}
                    onSelect={() => onMove(card, lane, stage._id)}
                  >
                    {stage.name}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </article>
  );
}

interface PipelineLaneProps extends MoveProps {
  stage: PipelineStage;
  companyId: string;
  salesTeamId?: string;
  workspaceQuery?: string;
  query: string;
  canEditStage: boolean;
  canCreate: boolean;
  folded: boolean;
  quickCreate: boolean;
  onFold: () => void;
  onQuickCreate: () => void;
  onQuickClose: () => void;
  onCreated: () => void;
  dragSource?: string;
  outgoing?: string;
  incoming?: OpportunityCardData;
  onStageChanged: () => void;
}

export function PipelineLane({
  stage,
  companyId,
  salesTeamId,
  workspaceQuery,
  query,
  canEditStage,
  canCreate,
  folded,
  quickCreate,
  onFold,
  onQuickCreate,
  onQuickClose,
  onCreated,
  destinations,
  moving,
  dragSource,
  outgoing,
  incoming,
  onMove,
  onStageChanged,
}: PipelineLaneProps) {
  const titleId = useId();
  const headerRef = useRef<HTMLHeadingElement>(null);
  const fallback = stage._id === fallbackLane;
  const validTarget = !fallback && dragSource !== stage._id;
  const { setNodeRef, isOver } = useDroppable({
    id: stage._id,
    disabled: !validTarget,
  });
  const [observed, setObserved] = useState(false);
  const visible = observed || typeof IntersectionObserver === "undefined";
  const [records, setRecords] = useState<OpportunityCardData[]>([]);
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loadedPage, setLoadedPage] = useState(-1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (visible || folded || !headerRef.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setObserved(true);
    });
    observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, [folded, visible]);
  const [initialCount] = useState(stage.count);
  useEffect(() => {
    if (!visible || folded || !initialCount) return;
    let ignore = false;
    void pipelineRequest<PipelinePage>(
      "/crm/pipeline/search",
      {
        ...JSON.parse(query),
        lane: fallback ? null : stage._id,
        offset: page * 12,
      },
      companyId,
    )
      .then((result) => {
        if (ignore) return;
        setRecords((current) =>
          page === 0
            ? result.records
            : [
                ...new Map(
                  [...current, ...result.records].map((card) => [
                    card._id,
                    card,
                  ]),
                ).values(),
              ],
        );
        setLoadedPage(page);
        setHasMore(result.hasMore);
      })
      .catch((reason) => {
        if (!ignore) setError(reason.message);
      });
    return () => {
      ignore = true;
    };
  }, [
    companyId,
    fallback,
    folded,
    initialCount,
    page,
    query,
    retry,
    stage._id,
    visible,
  ]);

  const loading = Boolean(initialCount && loadedPage !== page && !error);
  const visibleCards = records.filter(
    (card) => card._id !== outgoing && card._id !== incoming?._id,
  );
  if (incoming) visibleCards.unshift(incoming);
  return (
    <section
      ref={setNodeRef}
      data-lane={stage._id}
      aria-labelledby={titleId}
      className={cn(
        "flex min-h-56 max-h-[min(68vh,56rem)] shrink-0 snap-start flex-col border-r border-border/60 px-2 py-2 motion-safe:transition-colors",
        folded ? "w-11" : "w-[min(17rem,calc(100%_-_0.75rem))] sm:w-[17rem]",
        dragSource && validTarget && "bg-muted/70",
        isOver &&
          validTarget &&
          "border-solid border-primary bg-primary/10 ring-2 ring-primary/40",
      )}
    >
      {folded ? (
        <button
          id={titleId}
          type="button"
          title={`Unfold ${stage.name}`}
          aria-label={`Unfold ${stage.name}`}
          onClick={onFold}
          className="flex w-full cursor-pointer flex-col items-center gap-2 rounded px-1 py-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className="size-4" />
          <span className="tabular-nums text-muted-foreground">
            {stage.count}
          </span>
          <span className="max-h-40 truncate [writing-mode:vertical-rl]">
            {stage.name}
          </span>
        </button>
      ) : (
        <>
          <header className="flex shrink-0 items-start justify-between gap-1 border-b px-1 pb-2 pt-1">
            <div className="min-w-0">
              <h2
                ref={headerRef}
                id={titleId}
                title={stage.name}
                className="flex items-center gap-2 text-sm font-semibold"
              >
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full border border-border bg-muted-foreground/60"
                  style={
                    isHexColor(stage.color)
                      ? { backgroundColor: stage.color }
                      : undefined
                  }
                />
                <span className="truncate">{stage.name}</span>
                <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                  {stage.count}
                </span>
              </h2>
              <p className="mt-1 break-all text-xs text-muted-foreground">
                <span className="font-medium tabular-nums text-foreground">
                  {formatTotals(stage)}
                </span>{" "}
                expected
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              {!fallback && canCreate && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title="Quick create opportunity"
                  aria-label={`Add opportunity to ${stage.name}`}
                  onClick={onQuickCreate}
                >
                  <Plus />
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title="Stage actions"
                    aria-label={`Actions for ${stage.name}`}
                  >
                    <Settings2 />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={onFold}>
                    <ChevronDown /> Fold stage
                  </DropdownMenuItem>
                  {!fallback && canEditStage && (
                    <DropdownMenuItem asChild>
                      <Link href={`${stagesRoute}/${stage._id}`}>
                        Edit stage
                      </Link>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>
          <div className="grid min-h-0 content-start gap-2 overflow-y-auto px-0.5 pt-2" aria-busy={loading}>
            {quickCreate && (
              <OpportunityQuickCreate
                companyId={companyId}
                salesTeamId={salesTeamId}
                workspaceQuery={workspaceQuery}
                stageId={stage._id}
                onCreated={onCreated}
                onCancel={onQuickClose}
              />
            )}
            {visibleCards.map((card) => (
              <OpportunityCard
                key={card._id}
                card={card}
                lane={stage._id}
                destinations={destinations}
                moving={moving}
                onMove={onMove}
                companyId={companyId}
                workspaceQuery={workspaceQuery}
                onPrioritySaved={onStageChanged}
              />
            ))}
            {loading &&
              loadedPage < 0 &&
              Array.from({ length: Math.min(stage.count, 2) }, (_, index) => (
                <div
                  key={index}
                  className="h-28 rounded-xl border bg-card/80 motion-safe:animate-pulse"
                />
              ))}
            {!stage.count && !quickCreate && (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                {isOver && validTarget
                  ? "Drop to move here"
                  : "No matching opportunities"}
              </p>
            )}
            {error && (
              <div
                role="alert"
                className="grid gap-2 rounded-xl border bg-card p-3 text-xs"
              >
                <p>{error}</p>
                <div className="flex flex-wrap gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setError("");
                      setRetry((value) => value + 1);
                    }}
                  >
                    Retry
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onStageChanged}
                  >
                    Refresh board
                  </Button>
                </div>
              </div>
            )}
            {hasMore && !error && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading || moving}
                onClick={() => setPage((value) => value + 1)}
              >
                {loading && <Loader2 className="motion-safe:animate-spin" />}{" "}
                {loading ? "Loading…" : "Load more"}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
