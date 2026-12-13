"use client";
import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  MoreHorizontal,
  Plus,
  Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { recordApi } from "@/lib/record-api";
import { cn } from "@/lib/utils";
import { accepts, shift, type Transfer } from "./board-state";
import {
  workspaceRoot,
  type WorkPage,
  type WorkRow,
  type Stage,
} from "./types";

interface BoardProps {
  page: WorkPage;
  manual: boolean;
  refresh: () => void;
  more: (stage: Stage, offset: number) => Promise<void>;
  render: (row: WorkRow, tools: ReactNode) => ReactNode;
  create: (stage: Stage) => string | undefined;
  heading: (stage: Stage) => string;
  open: (row: WorkRow) => void;
}
interface LaneProps extends BoardProps {
  stage: Stage;
  moving?: WorkRow;
  busy: boolean;
  move: (transfer: Transfer) => void;
}
function Card({
  item,
  lane,
  siblings,
}: {
  item: WorkRow;
  lane: LaneProps;
  siblings: WorkRow[];
}) {
  const { stage, page, manual, move, render, busy } = lane;
  const editable = item._access.write && item.active;
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } =
    useDraggable({ id: item._id, disabled: !editable || busy });
  const index = siblings.indexOf(item);
  const tools = editable && (
    <>
      <span
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-hidden="true"
        tabIndex={-1}
        className="cursor-grab touch-none p-1 text-muted-foreground active:cursor-grabbing"
      >
        <GripVertical className="size-4" />
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            aria-label={"Move " + item.name}
            title="Move task"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {manual && (
            <>
              <DropdownMenuItem
                disabled={index === 0}
                onSelect={() =>
                  move({
                    row: item,
                    destination: stage,
                    before: siblings[index - 1]?._id,
                  })
                }
              >
                Move up
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={index === siblings.length - 1}
                onSelect={() =>
                  move({
                    row: item,
                    destination: stage,
                    before: siblings[index + 2]?._id,
                  })
                }
              >
                Move down
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuLabel>Move to stage</DropdownMenuLabel>
          {page.stages
            .filter(
              (target) => target._id !== item.stageId && accepts(target, item),
            )
            .map((target) => (
              <DropdownMenuItem
                key={target._id}
                onSelect={() => move({ row: item, destination: target })}
              >
                {target.name}
              </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  return (
    <div
      ref={setNodeRef}
      data-task={item._id}
      data-project={item.projectId}
      role="button"
      tabIndex={0}
      aria-label={"Open " + item.name}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && ["Enter", " "].includes(e.key)) {
          e.preventDefault();
          lane.open(item);
        }
      }}
      onClick={(e) => {
        if (
          !isDragging &&
          e.target instanceof Element &&
          !e.target.closest("button,a,[role=menu],[aria-hidden=true][tabindex]")
        )
          lane.open(item);
      }}
      className={cn(
        "cursor-pointer rounded-lg focus-visible:outline-primary",
        isDragging && "opacity-30",
      )}
    >
      {render(item, tools)}
    </div>
  );
}

function Lane(props: LaneProps) {
  const { stage, page, moving, manual } = props;
  const [folded, setFolded] = useState(stage.fold);
  const [progress, setProgress] = useState(false);
  const [error, setError] = useState("");
  const valid =
    !moving ||
    (accepts(stage, moving) && (manual || moving.stageId !== stage._id));
  const { setNodeRef, isOver } = useDroppable({
    id: stage._id,
    disabled: !valid,
  });
  const group = page.groups.find((g) => g.key === stage._id)!;
  const rows = page.records.filter((item) => item.stageId === stage._id);
  const create = props.create(stage);
  const caption = props.heading(stage);
  return (
    <section
      aria-label={stage.name}
      ref={setNodeRef}
      data-stage={stage._id}
      className={cn(
        "flex min-h-48 shrink-0 flex-col gap-2 rounded-xl border border-transparent bg-muted/40 p-2",
        folded ? "w-12" : "w-[min(20rem,82vw)]",
        isOver && "border-primary bg-primary/10",
        !valid && "opacity-60",
      )}
    >
      <div className={cn("flex items-center", folded && "flex-col")}>
        <button
          type="button"
          onClick={() => setFolded((v) => !v)}
          aria-expanded={!folded}
          title={(folded ? "Expand " : "Fold ") + stage.name}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md py-1.5 text-left text-sm font-semibold hover:text-primary",
            folded && "flex-col",
          )}
        >
          {folded ? (
            <ChevronRight className="size-4" />
          ) : (
            <ChevronDown className="size-4 shrink-0" />
          )}
          <span className={folded ? "[writing-mode:vertical-rl]" : "truncate"}>
            {stage.name}
          </span>
          <span className="rounded bg-background px-1.5 text-xs font-medium text-muted-foreground">
            {group.count}
          </span>
        </button>
        {!folded && (
          <>
            {group.urgent > 0 && (
              <span className="mr-1 text-xs text-destructive">
                {group.urgent} urgent
              </span>
            )}
            {stage.manage && (
              <Link
                title="Configure stage"
                aria-label={"Configure " + stage.name}
                href={workspaceRoot + "/configuration/task-stages/" + stage._id}
                className="rounded p-2 text-muted-foreground hover:bg-muted"
              >
                <Settings2 className="size-4" />
              </Link>
            )}
            {create && (
              <Link
                href={create}
                title="Create task in stage"
                aria-label={"Add task in " + stage.name}
                className="rounded p-2 hover:bg-muted"
              >
                <Plus className="size-4" />
              </Link>
            )}
          </>
        )}
      </div>
      {!folded && (
        <>
          {caption && (
            <p
              className="truncate text-xs text-muted-foreground"
              title={caption}
            >
              {caption}
            </p>
          )}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-0.5 pb-2">
            {rows.map((item) => (
              <Card
                key={item._id}
                item={item}
                lane={props}
                siblings={rows.filter((r) => r.projectId === item.projectId)}
              />
            ))}
            {!rows.length && (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                {moving && valid ? "Drop task here" : "No matching tasks"}
              </p>
            )}
            {rows.length < group.count && (
              <Button
                className="w-full"
                variant="ghost"
                size="sm"
                disabled={progress || props.busy}
                onClick={async () => {
                  setError("");
                  setProgress(true);
                  try {
                    await props.more(stage, rows.length);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setProgress(false);
                  }
                }}
              >
                {progress
                  ? "Loading…"
                  : "Load more · " + (group.count - rows.length)}
              </Button>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
export function TaskBoard(props: BoardProps) {
  const [moving, setMoving] = useState<WorkRow>();
  const [pending, setPending] = useState<Transfer>();
  const [error, setError] = useState("");
  const lock = useRef(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 160, tolerance: 5 },
    }),
  );
  const move = async (transfer: Transfer) => {
    const { row, destination, before } = transfer;
    if (lock.current || !accepts(destination, row)) return;
    lock.current = true;
    setError("");
    setPending(transfer);
    try {
      await recordApi("/work/tasks/" + row._id + "/action", {
        action: "move",
        stageId: destination._id,
        version: row.version,
        beforeId: before,
      });
    } catch (e) {
      setError("Move failed. " + (e as Error).message);
    } finally {
      lock.current = false;
      setPending(undefined);
      props.refresh();
    }
  };
  const page = pending ? shift(props.page, pending) : props.page;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) =>
        setMoving(page.records.find((row) => row._id === active.id))
      }
      onDragCancel={() => setMoving(undefined)}
      onDragEnd={({ active, over }) => {
        setMoving(undefined);
        const destination = page.stages.find(
          (target) => target._id === over?.id,
        );
        if (
          !moving ||
          !destination ||
          (!props.manual && moving.stageId === destination._id)
        )
          return;
        const rect = active.rect.current.translated;
        const lane = document.querySelector(
          '[data-stage="' + destination._id + '"]',
        );
        const cards = Array.from(
          lane?.querySelectorAll<HTMLElement>(
            '[data-project="' + moving.projectId + '"][data-task]',
          ) ?? [],
        );
        const before =
          props.manual && rect
            ? cards.find((card) => {
                const other = card.getBoundingClientRect();
                return (
                  card.dataset.task !== moving._id &&
                  rect.top + rect.height / 2 < other.top + other.height / 2
                );
              })?.dataset.task
            : undefined;
        void move({ row: moving, destination, before });
      }}
    >
      {error && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex min-h-72 min-w-0 flex-1 gap-3 overflow-x-auto pb-3">
        {page.stages.map((stage) => (
          <Lane
            {...props}
            key={stage._id}
            stage={stage}
            page={page}
            moving={moving}
            busy={!!pending}
            move={move}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {moving && (
          <div className="pointer-events-none rounded-xl bg-card shadow-md">
            {props.render(moving, null)}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
