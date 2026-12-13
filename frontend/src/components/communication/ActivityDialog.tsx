"use client";
import { useRef, useState } from "react";
import { useUser } from "@/context/UserContext";
import { recordApi } from "@/lib/record-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ActivityIcon } from "./activity-icons";

interface Person {
  _id: string;
  name?: string;
  login: string;
  assignable: boolean;
}
interface ActivityType {
  _id: string;
  name: string;
  icon: string;
  defaultSummary?: string;
  defaultNote?: string;
  dueDate: string;
  assignedTo: string;
}
export interface Activity {
  _id: string;
  typeName: string;
  typeId: string;
  icon: string;
  summary: string;
  description: string;
  assignedTo: string;
  dueDate: string;
  version: number;
}
export interface ActivityContext {
  people: Person[];
  activities: Activity[];
  types: ActivityType[];
  today: string;
  permissions: {
    comment: boolean;
    email: boolean;
    schedule: boolean;
    manageThread: boolean;
  };
}
const style =
  "min-h-9 min-w-0 w-full rounded-md border bg-background px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-ring";
export type ActivityAction =
  | { mode: "activity"; item?: Activity }
  | { mode: "done" | "cancelled"; item: Activity };
const names = {
  activity: "Schedule Activity",
  done: "Complete activity",
  cancelled: "Cancel activity",
};
function defaults(type?: ActivityType) {
  return {
    typeId: type?._id ?? "",
    assignedTo: type?.assignedTo ?? "",
    summary: type?.defaultSummary ?? "",
    description: type?.defaultNote ?? "",
    dueDate: type?.dueDate ?? "",
  };
}

export function ActivityDialog({
  base,
  action,
  data,
  onClose,
  title,
}: {
  base: string;
  action: ActivityAction;
  data: ActivityContext;
  onClose: (saved: boolean) => void;
  title?: string;
}) {
  const { user } = useUser();
  const { mode, item } = action;
  const { permissions: can, people } = data;
  const name = (id: string) =>
    people.find((person) => person._id === id)?.name ||
    people.find((person) => person._id === id)?.login;
  const [activity, setActivity] = useState(() =>
    item
      ? {
          typeId: item.typeId,
          assignedTo: item.assignedTo,
          summary: item.summary,
          description: item.description ?? "",
          dueDate: item.dueDate,
        }
      : defaults(data.types[0]),
  );
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const summaryInput = useRef<HTMLInputElement>(null);
  const valid =
    mode !== "activity" ||
    Boolean(
      activity.typeId &&
      activity.summary.trim() &&
      activity.dueDate &&
      activity.assignedTo &&
      people.some((p) => p.assignable && p._id === activity.assignedTo) &&
      (item || data.types.some((t) => t._id === activity.typeId)),
    );
  const submit = async () => {
    if (lock.current || !valid) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!item) await recordApi(base + "/activities", activity);
      else
        await recordApi(
          base + "/activities/" + item._id,
          {
            version: item.version,
            action: mode === "activity" ? "edit" : mode,
            ...(mode === "activity"
              ? {
                  assignedTo: activity.assignedTo,
                  dueDate: activity.dueDate,
                  summary: activity.summary,
                  description: activity.description,
                }
              : { feedback: body }),
          },
          "PUT",
        );
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose(false);
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          if (summaryInput.current) {
            event.preventDefault();
            summaryInput.current.focus();
          }
        }}
        className="max-h-[90dvh] overflow-y-auto bg-background"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {mode === "activity" && item ? "Edit activity" : names[mode]}
          </DialogTitle>
          <DialogDescription>
            {title && (
              <span className="mb-1 block break-words font-medium text-foreground">
                {title}
              </span>
            )}
            {mode === "activity"
              ? "Activities are reminders. Scheduling one does not send email or book a meeting."
              : item?.summary}
          </DialogDescription>
        </DialogHeader>
        {mode === "activity" ? (
          <>
            {!item && (
              <div className="flex flex-wrap gap-2">
                {data?.types.map((t) => (
                  <Button
                    key={t._id}
                    size="sm"
                    variant={t._id === activity.typeId ? "default" : "outline"}
                    aria-pressed={t._id === activity.typeId}
                    onClick={() => setActivity(defaults(t))}
                  >
                    <ActivityIcon icon={t.icon} />
                    {t.name}
                  </Button>
                ))}
                {!data?.types.length && (
                  <p>No applicable activity types are active.</p>
                )}
              </div>
            )}
            <label className="grid gap-1 text-sm">
              Summary
              <Input
                ref={summaryInput}
                maxLength={200}
                value={activity.summary}
                onChange={(e) =>
                  setActivity({ ...activity, summary: e.target.value })
                }
              />
            </label>
            <label className="grid gap-1 text-sm">
              Responsible
              <select
                className={style}
                disabled={!can.manageThread}
                value={activity.assignedTo}
                onChange={(e) =>
                  setActivity({ ...activity, assignedTo: e.target.value })
                }
              >
                {people
                  .filter(
                    (p) =>
                      p.assignable &&
                      (can?.manageThread || p._id === user?._id),
                  )
                  .map((p) => (
                    <option key={p._id} value={p._id}>
                      {name(p._id)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Due date
              <Input
                type="date"
                value={activity.dueDate}
                onChange={(e) =>
                  setActivity({ ...activity, dueDate: e.target.value })
                }
              />
            </label>
            <label className="grid gap-1 text-sm">
              Instructions
              <textarea
                rows={4}
                className={style}
                value={activity.description}
                maxLength={5000}
                onChange={(e) =>
                  setActivity({ ...activity, description: e.target.value })
                }
              />
            </label>
          </>
        ) : (
          <label className="grid gap-1 text-sm">
            Feedback (optional)
            <textarea
              autoFocus
              className={style}
              rows={4}
              value={body}
              maxLength={2000}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onClose(false)}
          >
            Close
          </Button>
          <Button disabled={busy || !valid} onClick={() => void submit()}>
            {busy
              ? "Saving…"
              : mode === "activity" && item
                ? "Save changes"
                : names[mode]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
