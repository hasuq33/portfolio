"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Check,
  Clock3,
  Mail,
  MessageSquareText,
  Paperclip,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from "@/components/ui/dialog";
import { useUser } from "@/context/UserContext";
import { recordApi, RecordError } from "@/lib/record-api";
import { ActivityIcon, DueDate } from "./activity-icons";
import { useLive } from "./live";

import {
  ActivityDialog,
  type ActivityAction,
  type ActivityContext,
} from "./ActivityDialog";
interface Message {
  _id: string;
  kind: "note" | "email" | "system";
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  subject?: string;
  recipients: string[];
  delivery?: string;
  attempts: number;
  failure?: string;
  attachmentIds: string[];
  changes: Array<{ field: string; before: unknown; after: unknown }>;
}
type History = { messages: Message[]; more: boolean };
type Overview = History &
  ActivityContext & {
    followers: { userId: string; notify?: boolean }[];
    unread: number;
  };
const style =
  "min-h-9 min-w-0 w-full rounded-md border bg-background px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-ring";
type Mode = "email" | "note" | "followers";
const names = {
  email: "Send Email",
  note: "Log Note",
  followers: "Followers",
};
const merge = (a: Message[], b: Message[]) =>
  [...new Map([...a, ...b].map((m) => [m._id, m])).values()].sort((x, y) =>
    x._id.localeCompare(y._id),
  );

export function Chatter({
  model,
  recordId,
  recordVersion,
  audience,
  readonly = false,
}: {
  model: string;
  recordId: string;
  recordVersion?: string;
  audience?: string;
  readonly?: boolean;
}) {
  const { user } = useUser();
  const base = "/communication/thread/" + model + "/" + recordId;
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [mode, setMode] = useState<Mode>();
  const [activityAction, setActivityAction] = useState<ActivityAction>();
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState("");
  const [recipients, setRecipients] = useState("");
  const [subject, setSubject] = useState("");
  const [files, setFiles] = useState<{ _id: string; name: string }[]>([]);
  const previous = useRef<Message[]>([]);
  const generation = useRef(0);
  const older = useRef(false);
  const pending = useRef(false);
  const requestId = useRef("");
  const reload = useCallback(async () => {
    const seq = ++generation.current;
    try {
      const next = await recordApi<Overview>(base);
      if (seq !== generation.current) return;
      // Recover the gap, even when more than one page arrived while disconnected.
      const last = previous.current.at(-1)?._id;
      let messages = next.messages,
        more = next.more;
      while (last && more && messages[0]?._id > last) {
        const page = await recordApi<History>(
          base + "/history?before=" + messages[0]._id,
        );
        if (seq !== generation.current) return;
        messages = merge(page.messages, messages);
        more = page.more;
      }
      previous.current = merge(previous.current, messages);
      setData({
        ...next,
        messages: previous.current,
        more: older.current ? false : more,
      });
      return next;
    } catch (e) {
      if (seq !== generation.current) return;
      if (e instanceof RecordError && [403, 404].includes(e.status)) {
        setData(undefined);
        previous.current = [];
        setMode(undefined);
      }
      setError((e as Error).message);
    }
  }, [base]);
  useEffect(() => {
    const counter = generation;
    void reload();
    return () => {
      counter.current++;
    };
  }, [reload, recordVersion]);
  useLive(model, recordId, (signal) => {
    if (signal.event === "offline") {
      setOffline(true);
      return;
    }
    if (signal.event === "revoked") {
      generation.current++;
      setData(undefined);
      previous.current = [];
      setMode(undefined);
      setError("Access to this discussion has changed.");
      return;
    }
    if (signal.event === "ready") setOffline(false);
    if (signal.event !== "favorite.updated") void reload();
  });
  const people = data?.people ?? [];
  const myFollow = data?.followers.find((f) => f.userId === user?._id);
  const person = (id: string) => people.find((p) => p._id === id);
  const name = (id: string) =>
    person(id)?.name ?? person(id)?.login ?? "Former participant";
  const can = data?.permissions;
  const [selection, setSelection] = useState("");
  const open = (next: Mode) => {
    setError("");
    setMode(next);
    setBody("");
    setFiles([]);
    setSubject("");
    setRecipients("");
    requestId.current = crypto.randomUUID();
  };
  const startActivity = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      // Types may have been archived or their defaults changed on another screen.
      const latest = await reload();
      if (latest?.permissions.schedule) setActivityAction({ mode: "activity" });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const run = async (job: () => Promise<unknown>, close = false) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await job();
      if (close) setMode(undefined);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const submit = () => {
    if (mode === "note" || mode === "email")
      return run(
        () =>
          recordApi(base + "/messages", {
            kind: mode,
            body,
            requestId: requestId.current,
            attachmentIds: files.map((f) => f._id),
            ...(mode === "email" && {
              subject,
              recipients: recipients
                .split(/[,;]+/)
                .map((v) => v.trim())
                .filter(Boolean),
            }),
          }),
        true,
      );
  };
  const follow = (follow: boolean, userId?: string, notify?: boolean) =>
    run(() => recordApi(base + "/followers", { follow, userId, notify }));
  const loadEarlier = async () => {
    if (!data || busy) return;
    setBusy(true);
    try {
      const page = await recordApi<History>(
        base + "/history?before=" + data.messages[0]._id,
      );
      previous.current = merge(page.messages, previous.current);
      older.current = !page.more;
      setData((current) =>
        current
          ? { ...current, messages: previous.current, more: page.more }
          : current,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const show = (value: unknown): string => {
    if (Array.isArray(value)) return value.map(show).join(", ") || "None";
    if (value == null || value === "") return "None";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "string" && /^[a-f0-9]{24}$/.test(value))
      return person(value)?.name ?? "Record …" + value.slice(-5);
    return String(value);
  };
  const mention =
    mode === "note" ? body.match(/(?:^|\s)@([\w.-]*)$/)?.[1] : undefined;
  const upload = (file: File) =>
    run(async () => {
      const draft = new FormData();
      draft.append("file", file);
      const saved = await recordApi<{ _id: string; name: string }>(
        base + "/files",
        draft,
      );
      setFiles((current) => [...current, saved]);
    });
  return (
    <aside
      aria-label="Chatter"
      className="min-w-0 rounded-xl border bg-card text-sm xl:sticky xl:top-2 xl:max-h-[calc(100dvh-8rem)] xl:overflow-y-auto"
    >
      <div className="sticky top-0 z-10 border-b bg-card p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Discussion</h2>
          {data && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => open("followers")}
              >
                <Users /> {data.followers.length} followers
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => follow(!myFollow)}
              >
                {myFollow ? "Unfollow" : "Follow"}
              </Button>
            </div>
          )}
        </div>
        {audience && (
          <p className="mb-2 text-xs text-muted-foreground">{audience}</p>
        )}
        {data && !readonly && (
          <div className="flex flex-wrap gap-1.5">
            {can?.comment && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => open("note")}
              >
                <MessageSquareText /> Log Note
              </Button>
            )}
            {can?.email && (
              <Button size="sm" variant="outline" onClick={() => open("email")}>
                <Mail /> Send Email
              </Button>
            )}
            {can?.schedule && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void startActivity()}
              >
                <Clock3 /> Schedule Activity
              </Button>
            )}
          </div>
        )}
        {offline && (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            Reconnecting…
          </p>
        )}
        {!!data?.unread && (
          <button
            className="mt-2 cursor-pointer text-xs text-primary"
            onClick={() => run(() => recordApi(base + "/seen", {}))}
          >
            {data.unread} new notifications · Mark read
          </button>
        )}
      </div>
      {!data && !error && (
        <div
          aria-label="Loading discussion"
          className="m-3 h-40 animate-pulse rounded-lg bg-muted"
        />
      )}
      {error && !mode && (
        <p role="alert" className="p-3 text-destructive">
          {error}{" "}
          <button
            className="underline"
            onClick={() => {
              setError("");
              void reload();
            }}
          >
            Retry
          </button>
        </p>
      )}
      {data?.activities.map((a) => (
        <div key={a._id} className="border-b px-4 py-3">
          <p className="flex items-center gap-2 font-medium">
            <ActivityIcon icon={a.icon} />
            {a.summary}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <DueDate date={a.dueDate} today={data.today} /> ·{" "}
            {name(a.assignedTo)}
          </p>
          {a.description && (
            <p className="mt-1 whitespace-pre-wrap break-words text-xs">
              {a.description}
            </p>
          )}
          {!readonly &&
            can?.schedule &&
            (can.manageThread || a.assignedTo === user?._id) && (
              <div className="mt-2 flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setActivityAction({ mode: "done", item: a })}
                >
                  <Check /> Done
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setActivityAction({ mode: "activity", item: a })
                  }
                >
                  Edit / reschedule
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Cancel activity"
                  onClick={() =>
                    setActivityAction({ mode: "cancelled", item: a })
                  }
                >
                  <X />
                </Button>
              </div>
            )}
        </div>
      ))}
      {data?.more && (
        <Button
          className="m-2"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={loadEarlier}
        >
          Load earlier messages
        </Button>
      )}
      <ol aria-live="polite" className="divide-y">
        {data?.messages.map((m) => (
          <li
            key={m._id}
            data-message={m._id}
            className={
              "space-y-1 px-4 py-3 " +
              (m.kind === "system" ? "text-xs text-muted-foreground" : "")
            }
          >
            <div className="flex flex-wrap justify-between gap-1">
              <span className="font-medium">
                {m.authorName}
                {m.kind === "note"
                  ? " · Internal note"
                  : m.kind === "email"
                    ? " · Email"
                    : ""}
              </span>
              <time
                dateTime={m.createdAt}
                className="text-xs text-muted-foreground"
              >
                {new Date(m.createdAt).toLocaleString()}
              </time>
            </div>
            {m.kind === "email" && (
              <>
                <p className="font-semibold">{m.subject}</p>
                <p className="break-words text-xs">
                  To: {m.recipients?.join(", ")}
                </p>
                <p className="text-xs">
                  {m.delivery === "accepted"
                    ? "Accepted by provider"
                    : m.delivery}{" "}
                  {m.failure}
                </p>
                {m.delivery === "failed" &&
                  m.attempts < 3 &&
                  m.authorId === user?._id &&
                  can?.email && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          recordApi(base + "/messages/" + m._id + "/retry", {}),
                        )
                      }
                    >
                      Retry email
                    </Button>
                  )}
              </>
            )}
            <p className="whitespace-pre-wrap break-words">{m.body}</p>
            {(m.changes ?? []).map((change) => (
              <p key={change.field} className="break-words">
                {change.field
                  .replace(/Ids?$/, "")
                  .replace(/[A-Z]/g, (v) => " " + v.toLowerCase())}
                : {show(change.before)} → {show(change.after)}
              </p>
            ))}
            {m.attachmentIds?.map((file, index) => (
              <a
                key={file}
                className="mr-2 text-xs underline"
                target="_blank"
                rel="noreferrer"
                href={
                  (process.env.NEXT_PUBLIC_BACKEND_URL ?? "") +
                  base +
                  "/files/" +
                  file
                }
              >
                Image {index + 1}
              </a>
            ))}
          </li>
        ))}
      </ol>
      {activityAction && data && can?.schedule && !readonly && (
        <ActivityDialog
          base={base}
          action={activityAction}
          data={data}
          onClose={(saved) => {
            setActivityAction(undefined);
            if (saved) void reload();
          }}
        />
      )}
      <Dialog
        open={!!mode}
        onOpenChange={(v) => {
          if (!v && !busy) {
            setMode(undefined);
            setError("");
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto bg-background">
          <DialogHeader>
            <DialogTitle>{mode && names[mode]}</DialogTitle>
            <DialogDescription>
              {mode === "note"
                ? (audience ?? "Visible only to authorized ERP users.") +
                  " Type @ to mention someone."
                : mode === "email"
                  ? "Only the recipients shown below will receive this message."
                  : "Following never grants access to the record."}
            </DialogDescription>
          </DialogHeader>
          {mode === "followers" ? (
            <>
              {myFollow && (
                <Button
                  variant="outline"
                  onClick={() => follow(true, undefined, !myFollow.notify)}
                >
                  {myFollow.notify ? <BellOff /> : <Bell />}
                  {myFollow.notify ? "Mute updates" : "Enable updates"}
                </Button>
              )}
              {data?.followers.map((f) => (
                <div
                  key={f.userId}
                  className="flex items-center justify-between text-sm"
                >
                  {name(f.userId)}
                  {(can?.manageThread || user?._id === f.userId) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => follow(false, f.userId)}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              ))}
              {can?.manageThread && (
                <div className="flex gap-2">
                  <select
                    aria-label="Add a follower"
                    className={style}
                    value={selection}
                    onChange={(e) => setSelection(e.target.value)}
                  >
                    <option value="">Select a participant</option>
                    {people
                      .filter(
                        (p) => !data?.followers.some((f) => f.userId === p._id),
                      )
                      .map((p) => (
                        <option key={p._id} value={p._id}>
                          {name(p._id)}
                        </option>
                      ))}
                  </select>
                  <Button
                    disabled={!selection || busy}
                    onClick={() => {
                      void follow(true, selection);
                      setSelection("");
                    }}
                  >
                    Add
                  </Button>
                </div>
              )}
            </>
          ) : (
            <>
              {mode === "email" && (
                <>
                  <label className="grid gap-1 text-sm">
                    To
                    <Input
                      value={recipients}
                      onChange={(e) => setRecipients(e.target.value)}
                      placeholder="Separate addresses with commas"
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Subject
                    <Input
                      maxLength={200}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                    />
                  </label>
                </>
              )}
              <label className="grid gap-1 text-sm">
                {mode === "note" ? "Internal note" : "Message"}
                <textarea
                  autoFocus
                  className={style}
                  rows={5}
                  value={body}
                  maxLength={20000}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              {mention !== undefined && (
                <div className="flex flex-wrap gap-1">
                  {people
                    .filter((p) =>
                      p.login.toLowerCase().startsWith(mention.toLowerCase()),
                    )
                    .slice(0, 8)
                    .map((p) => (
                      <Button
                        key={p._id}
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setBody(
                            body.slice(0, body.lastIndexOf("@")) +
                              "@" +
                              p.login +
                              " ",
                          )
                        }
                      >
                        @{p.login}
                      </Button>
                    ))}
                </div>
              )}
              {(mode === "email" || mode === "note") && (
                <>
                  <label className="flex flex-wrap items-center gap-2 text-xs">
                    <Paperclip className="size-4" /> Attach image · 2 MB max
                    <input
                      aria-label="Attach image"
                      type="file"
                      accept="image/png,image/webp,image/gif,image/jpeg"
                      disabled={busy || files.length >= 3}
                      className="w-full"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void upload(file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {files.map((f) => (
                    <button
                      key={f._id}
                      className="text-left text-xs underline"
                      onClick={() => setFiles(files.filter((x) => x !== f))}
                    >
                      {f.name} · Remove
                    </button>
                  ))}
                </>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {mode && mode !== "followers" && (
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setMode(undefined)}
              >
                Close
              </Button>
              <Button
                disabled={
                  busy ||
                  !body.trim() ||
                  (mode === "email" && (!recipients.trim() || !subject.trim()))
                }
                onClick={() => void submit()}
              >
                {busy ? "Saving…" : names[mode]}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </aside>
  );
}
