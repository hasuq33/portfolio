"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  BriefcaseBusiness,
  Loader2,
  RotateCcw,
  UserRoundPlus,
} from "lucide-react";
import { useUser } from "@/context/UserContext";
import { recordApi, RecordError } from "@/lib/record-api";
import {
  getUserAvatarColor,
  getUserAvatarUrl,
  getUserInitial,
} from "@/lib/user-avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import type { ConfigField } from "@/components/types/config";
import WidgetRenderer from "@/components/core/widgets/WidgetRenderer";
import { employeeRoot } from "../employees/employee";

type Draft = {
  name: string;
  companyId: string;
  department: string;
  jobPosition: string;
  managerId: string | null;
  joiningDate: string;
};
type Defaults = Omit<Draft, "managerId"> & {
  login: string;
  workEmail: string;
  workPhone: string;
  contactName?: string;
  hasAvatar: boolean;
};
type Summary = {
  count: number;
  singleId?: string;
  restore: { _id: string; version: number; companyName: string }[];
  companies: { _id: string; name: string }[];
  defaults?: Defaults;
};
type Props = { userId: string; dirty: boolean; saving: boolean };

export function UserEmployeeActions({ userId, dirty, saving }: Props) {
  const { user } = useUser();
  const router = useRouter();
  const [summary, setSummary] = useState<Summary>();
  const [dialog, setDialog] = useState<"create" | "restore">();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const base = "/hr/users/" + userId + "/employees";
  const allowed =
    !!user?.access.modelAccess.hr_admin?.read &&
    !!user.access.modelAccess.users?.read;
  // Refresh the authorized count and company choices after the dialog closes or a User is saved.
  useEffect(() => {
    if (!allowed || dirty || saving || dialog) return;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      void recordApi<Summary>(base)
        .then((next) => {
          if (current !== sequence) return;
          setSummary(next);
          setError("");
        })
        .catch((e: unknown) => {
          if (current !== sequence) return;
          setSummary(undefined);
          setError(
            e instanceof RecordError && [403, 404].includes(e.status)
              ? ""
              : "Could not load employee actions.",
          );
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      sequence++;
      window.removeEventListener("focus", refresh);
    };
  }, [allowed, dirty, saving, dialog, retry, base]);
  if (!allowed) return null;
  if (!summary)
    return error ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title={error}
        onClick={() => setRetry((v) => v + 1)}
      >
        Retry employee actions
      </Button>
    ) : null;
  const blocked = dirty || saving;
  const openRecord = (id: string) => employeeRoot + "/" + id;
  const href = summary.singleId
    ? openRecord(summary.singleId)
    : employeeRoot + "?view=list&userId=" + encodeURIComponent(userId);
  const title = blocked ? "Save or discard User changes first." : undefined;
  return (
    <>
      {summary.count > 0 && (
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={href}
        >
          <BriefcaseBusiness />
          Employees · {summary.count}
        </Link>
      )}
      {summary.defaults && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={blocked}
          title={title}
          onClick={() => setDialog("create")}
        >
          <UserRoundPlus />
          Create Employee
        </Button>
      )}
      {summary.restore.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={blocked}
          title={title}
          onClick={() => setDialog("restore")}
        >
          <RotateCcw />
          Restore Employee
        </Button>
      )}
      {dialog && (
        <EmployeeDialog
          userId={userId}
          base={base}
          summary={summary}
          restoring={dialog === "restore"}
          onClose={() => setDialog(undefined)}
          onSaved={(id) => {
            setDialog(undefined);
            router.push(openRecord(id));
          }}
        />
      )}
    </>
  );
}

function EmployeeDialog({
  userId,
  base,
  summary,
  restoring,
  onClose,
  onSaved,
}: {
  userId: string;
  base: string;
  summary: Summary;
  restoring: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const profile = summary.defaults;
  const [draft, setDraft] = useState<Draft>(() => ({
    name: profile?.name ?? "",
    companyId: profile?.companyId ?? "",
    department: profile?.department ?? "",
    jobPosition: profile?.jobPosition ?? "",
    managerId: null,
    joiningDate: profile?.joiningDate ?? "",
  }));
  const [restoreId, setRestoreId] = useState(summary.restore[0]?._id);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stale, setStale] = useState(false);
  const fields = useMemo<(ConfigField & { name: keyof Draft })[]>(
    () => [
      {
        name: "name",
        label: "Employee Name",
        widget: "text",
        required: true,
        autoFocus: true,
      },
      {
        name: "companyId",
        label: "Company",
        widget: "select",
        required: true,
        options: summary.companies.map((c) => ({
          value: c._id,
          label: c.name,
        })),
      },
      { name: "department", label: "Department", widget: "text" },
      { name: "jobPosition", label: "Job Position", widget: "text" },
      {
        name: "managerId",
        label: "Manager",
        widget: "select",
        emptyLabel: "No manager",
        relation: {
          model: "Employee",
          apiBase: "/hr/managers",
          labelField: "name",
          contextCompanyId: draft.companyId,
          searchable: true,
        },
      },
      { name: "joiningDate", label: "Joining Date", widget: "date" },
    ],
    [summary.companies, draft.companyId],
  );
  const save = async () => {
    if (pending.current || stale) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setErrors({});
    try {
      const archived = summary.restore.find((r) => r._id === restoreId);
      if (restoring && !archived)
        throw new Error("Select an archived employee.");
      const record =
        restoring && archived
          ? await recordApi<{ _id: string }>(
              "/hr/employees/" + archived._id,
              { active: true, version: archived.version },
              "PUT",
            )
          : await recordApi<{ _id: string }>(base, draft);
      onSaved(record._id);
    } catch (e) {
      if (e instanceof RecordError) {
        setErrors(e.fields);
        if ([403, 404, 409].includes(e.status)) setStale(true);
      }
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const label = restoring ? "Restore Employee" : "Create Employee";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-h-[92dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {restoring
              ? "Restore an existing employee and keep their history."
              : "Create a profile for this saved user. Their login and permissions will stay the same."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          {restoring ? (
            <WidgetRenderer
              widget="select"
              field={{
                name: "archived-employee",
                label: "Company",
                widget: "select",
                options: summary.restore.map((e) => ({
                  value: e._id,
                  label: e.companyName,
                })),
              }}
              value={restoreId}
              onChange={setRestoreId}
              disabled={busy || stale}
              density="compact"
              appearance="form"
            />
          ) : (
            profile && (
              <>
                <div className="flex items-center gap-3 border-b pb-4">
                  <Avatar className="size-12">
                    {profile.hasAvatar && (
                      <AvatarImage src={getUserAvatarUrl(userId)} alt="" />
                    )}
                    <AvatarFallback
                      className={
                        getUserAvatarColor(profile.name, profile.login) +
                        " text-white"
                      }
                    >
                      {getUserInitial(profile.name, profile.login)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="truncate font-medium">@{profile.login}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {[profile.workEmail, profile.workPhone]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {profile.contactName && (
                      <p className="text-xs text-muted-foreground">
                        Linked contact: {profile.contactName}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid min-w-0 gap-x-5 gap-y-4 sm:grid-cols-2">
                  {fields.map((field) => (
                    <WidgetRenderer
                      key={
                        field.name === "managerId"
                          ? draft.companyId
                          : field.name
                      }
                      field={{ ...field, name: "employee-" + field.name }}
                      widget={field.widget}
                      value={draft[field.name]}
                      onChange={(value: unknown) => {
                        setDraft((current) => ({
                          ...current,
                          [field.name]: value,
                          ...(field.name === "companyId" && {
                            managerId: null,
                          }),
                        }));
                        setError("");
                        setErrors({});
                      }}
                      error={errors[field.name]}
                      disabled={busy || stale}
                      density="compact"
                      appearance="form"
                    />
                  ))}
                </div>
              </>
            )
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
              {stale && " Close and reopen to refresh the available actions."}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
            >
              {stale ? "Close" : "Cancel"}
            </Button>
            <Button type="submit" disabled={busy || stale}>
              {busy && <Loader2 className="animate-spin" />}
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
