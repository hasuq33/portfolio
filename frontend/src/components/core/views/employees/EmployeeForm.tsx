"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Archive, Clock3, RotateCcw } from "lucide-react";
import { recordApi, RecordError } from "@/lib/record-api";
import { formatDuration } from "@/lib/duration";
import type { ConfigField } from "@/components/types/config";
import { Button, buttonVariants } from "@/components/ui/button";
import { useLive } from "@/components/communication/live";
import { Chatter } from "@/components/communication/Chatter";
import { FormView, FormViewSkeleton } from "../shared/FormView";
import { suffix } from "../projects/types";
import {
  employeeRoot,
  imageUrl,
  type Employee,
  type Company,
} from "./employee";

type Candidate = {
  version: number;
  email: string;
  contact?: { _id: string; name: string };
  user?: {
    _id: string;
    name: string;
    login: string;
    accountType: string;
    reactivate: boolean;
  };
};
function AccountActions({
  row,
  disabled,
  onSaved,
}: {
  row: Employee;
  disabled: boolean;
  onSaved: (r: Employee) => void;
}) {
  const rights = row._access;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const perform = async (action: string) => {
    if (busy || disabled) return;
    const url = "/hr/employees/" + row._id + "/account";
    setBusy(true);
    setError("");
    try {
      const match = row.userId ? null : await recordApi<Candidate>(url);
      if (match && match.version !== row.version)
        throw new Error("Please reload this record first.");
      if (match?.user && action !== "link")
        throw new Error(
          "An account exists. Review it with Link Existing User.",
        );
      if (action === "link" && !match?.user)
        throw new Error("No eligible account found for this work email.");
      if (match?.user?.accountType === "internal" && !rights.internal)
        throw new Error(
          "Linking an internal account requires internal provisioning rights.",
        );
      const user = match?.user || row.account;
      const identity = [
        row.name + " · " + row.employeeCode + " · " + row.companyName,
        row.workEmail,
        user
          ? "User: " +
            user.name +
            " (@" +
            user.login +
            ", " +
            user.accountType +
            ")"
          : "New " + action + " account, without access groups.",
        match?.contact
          ? "Reuse contact: " + match.contact.name
          : match
            ? "Create a new contact."
            : "",
      ]
        .filter(Boolean)
        .join("\n");
      const question =
        action === "revoke"
          ? "Remove this employee link? A dedicated account with no other roles will be suspended."
          : action === "link" && !match?.user?.reactivate
            ? "Confirm that these records belong to the same person and link them?"
            : "Confirm identity and send a password setup link?";
      if (!window.confirm(identity + "\n\n" + question)) return;
      onSaved(
        await recordApi<Employee>(url, {
          version: row.version,
          action,
          confirmEmail: row.workEmail,
          userId: row.userId || match?.user?._id,
          contactId: match?.contact?._id,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const button = (action: string, label: string) => (
    <Button
      type="button"
      size="sm"
      variant={action === "revoke" ? "ghost" : "outline"}
      disabled={disabled || busy || (!row.workEmail && action !== "revoke")}
      onClick={() => void perform(action)}
    >
      {label}
    </Button>
  );
  return (
    <div className="space-y-3 p-4 text-sm">
      <p>
        Contact:{" "}
        {row.contact
          ? [row.contact.name, row.contact.email].join(" · ")
          : "Not linked"}
      </p>
      <p>
        {row.account
          ? [
              row.account.name,
              "@" + row.account.login,
              row.account.accountType,
              row.account.status,
            ].join(" · ")
          : "No login linked."}
      </p>
      {row.invitation && (
        <p role="status">
          {row.invitation === "accepted"
            ? "Setup email accepted for delivery."
            : row.invitation === "failed"
              ? "Account created, but the setup email could not be sent. Check mail settings."
              : "Setup email pending."}
        </p>
      )}
      {!row.workEmail && rights.accounts && (
        <p>Save a work email before granting access.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {row.userId && rights.viewUser && (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={"/web/settings/users/" + row.userId}
          >
            View Linked User
          </Link>
        )}
        {rights.accounts &&
          (row.userId ? (
            <>
              {rights.grant &&
                row.active &&
                row.invitation === "failed" &&
                (row.account?.accountType === "portal" || rights.internal) &&
                button("resend", "Retry setup email")}
              {rights.revoke && button("revoke", "Revoke Employee Access")}
            </>
          ) : (
            row.active && (
              <>
                {rights.grant && button("portal", "Grant Portal Access")}
                {rights.grant &&
                  rights.internal &&
                  button("internal", "Grant Internal User Access")}
                {rights.link && button("link", "Link Existing User")}
              </>
            )
          ))}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const base = "/hr/employees";
function photo(row: Employee) {
  return { ...row, image: row.hasImage ? imageUrl(row) : null };
}
export function EmployeeForm({
  companies,
  id,
}: {
  companies: Company[];
  id: string;
}) {
  const router = useRouter(),
    params = useSearchParams();
  const allowed = companies.filter((c) => c.create);
  const creating = id === "new",
    back = employeeRoot + suffix(params);
  const [row, setRow] = useState<Employee | undefined>(() =>
    creating
      ? {
          _id: "new",
          companyId:
            allowed.find((c) => c._id === params.get("company"))?._id ||
            allowed[0]?._id ||
            "",
          name: "",
          employeeCode: "",
          active: true,
          version: 0,
          _access: { write: true, manage: true } as Employee["_access"],
        }
      : undefined,
  );
  const [original, setOriginal] = useState(row);
  const [error, setError] = useState(""),
    [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false),
    pending = useRef(false);
  const [total, setTotal] = useState<number>(),
    [refresh, setRefresh] = useState(0);
  function reset(data: Employee) {
    const next = photo(data);
    setOriginal(next);
    setRow(next);
    setErrors({});
    setError("");
    setTotal(data.minutes);
  }
  useEffect(() => {
    if (creating) return;
    let ignore = false;
    void recordApi<Employee>(base + "/" + id)
      .then((data) => {
        if (!ignore) reset(data);
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [creating, id, refresh]);
  useLive(
    "EmployeeTime",
    id,
    (signal) => {
      if (signal.event === "revoked") {
        setRow(undefined);
        setError("Access changed. Please reopen this employee.");
        return;
      }
      if (["ready", "timesheets.updated"].includes(signal.event))
        void recordApi<{ minutes: number }>(
          "/hr/time/budget/EmployeeTime/" + id,
        )
          .then((v) => setTotal(v.minutes))
          .catch(() => setTotal(undefined));
    },
    !!row?._access.timesheets,
  );
  if (!row || !original)
    return error ? (
      <p className="p-4" role="alert">
        {error} <Button onClick={() => setRefresh((n) => n + 1)}>Retry</Button>
      </p>
    ) : (
      <FormViewSkeleton />
    );
  if (creating && !allowed.length)
    return <p className="p-4">Employee creation is not available.</p>;
  const r = row._access,
    locked = !r.manage;
  const fields: ConfigField[] = [
    {
      name: "image",
      label: "Profile image",
      widget: "image",
      imageFallback: row.name,
      colSpan: 2,
    },
    {
      name: "name",
      label: "Employee name",
      widget: "text",
      required: true,
      readonly: locked,
      autoFocus: creating,
    },
    {
      name: "employeeCode",
      label: "Reference",
      widget: "text",
      readonly: locked,
      placeholder: "Assigned on save",
    },
    creating
      ? {
          name: "companyId",
          label: "Company",
          widget: "select",
          options: allowed.map((c) => ({ label: c.name, value: c._id })),
          required: true,
        }
      : {
          name: "companyName",
          label: "Company",
          widget: "text",
          readonly: true,
        },
    {
      name: "department",
      label: "Department",
      widget: "text",
      readonly: locked,
    },
    {
      name: "jobPosition",
      label: "Job position",
      widget: "text",
      readonly: locked,
    },
    locked
      ? {
          name: "managerName",
          label: "Manager",
          widget: "text",
          readonly: true,
        }
      : {
          name: "managerId",
          label: "Manager",
          widget: "select",
          emptyLabel: "No manager",
          relation: {
            model: "Employee",
            apiBase: "/hr/managers",
            companyContextField: "companyId",
            labelField: "name",
            searchable: true,
          },
        },
    {
      name: "workEmail",
      label: "Work email",
      widget: "email",
      readonly: locked || !!row.userId,
    },
    { name: "workPhone", label: "Work phone", widget: "tel" },
    { name: "mobile", label: "Mobile", widget: "tel" },
    {
      name: "joiningDate",
      label: "Joining date",
      widget: "date",
      readonly: locked,
    },
  ];
  const imageChanged = row.image !== original.image;
  const dirty =
    imageChanged || JSON.stringify(row) !== JSON.stringify(original);

  const save = async (archive = false) => {
    if (
      pending.current ||
      (archive &&
        !confirm(
          row.active
            ? "Archive this employee? History will be preserved."
            : "Restore this employee?",
        ))
    )
      return;
    pending.current = true;
    setSaving(true);
    setError("");
    setErrors({});
    let saved = original;
    try {
      const data = Object.fromEntries(
        fields
          .filter(
            (f) =>
              !f.readonly &&
              f.name !== "image" &&
              (creating || original[f.name] !== row[f.name]),
          )
          .map((f) => [f.name, row[f.name]]),
      );
      if (archive || creating || Object.keys(data).length)
        saved = await recordApi<Employee>(
          creating ? base : base + "/" + id,
          creating
            ? data
            : {
                version: row.version,
                ...(archive ? { active: !row.active } : data),
              },
          creating ? "POST" : "PUT",
        );
      if (imageChanged && !archive) {
        const img = new FormData();
        img.append("version", String(saved.version));
        if (row.image instanceof File) img.append("file", row.image);
        saved = await recordApi<Employee>(
          base + "/" + saved._id + (row.image ? "/image" : "/remove-image"),
          row.image ? img : { version: String(saved.version) },
        );
      }
      reset(saved);
      if (creating)
        router.replace(employeeRoot + "/" + saved._id + suffix(params));
    } catch (e) {
      if (saved !== original) {
        reset(saved);
        if (creating)
          router.replace(employeeRoot + "/" + saved._id + "?photoFailed=1");
      }
      if (e instanceof RecordError) setErrors(e.fields);
      setError(
        (saved === original ? "" : "Employee saved. Photo not saved: ") +
          (e as Error).message,
      );
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const disabled = dirty || saving;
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
        <FormView
          data={row}
          title={creating ? "New Employee" : row.name}
          description={[
            row.employeeCode,
            row.jobPosition,
            row.active ? "Active" : "Archived",
          ]
            .filter(Boolean)
            .join(" · ")}
          sections={[{ id: "work", fields }]}
          density="compact"
          allowDensityToggle
          notebooks={
            r.admin
              ? [
                  {
                    id: "account",
                    label: "Account access",
                    sections: [],
                    content: (
                      <AccountActions
                        row={row}
                        disabled={disabled}
                        onSaved={reset}
                      />
                    ),
                  },
                ]
              : []
          }
          dirty={dirty}
          saving={saving}
          readonly={!r.write}
          onChange={(name, value) => {
            setRow({
              ...row,
              [name]: value,
              ...(name === "companyId" && { managerId: null }),
            });
            setErrors({ ...errors, [name]: "" });
            setError("");
          }}
          onDiscard={() => reset(original)}
          onSave={() => save()}
          onClose={() => router.push(back)}
          breadcrumbs={[
            { label: "Employees", href: back },
            { label: creating ? "New Employee" : row.name },
          ]}
          formError={
            error ||
            (params.has("photoFailed") && !row.hasImage
              ? "Employee saved. Please select the photo again."
              : "")
          }
          errors={errors}
          actions={
            <>
              {r.timesheets && (
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={
                    employeeRoot +
                    "/" +
                    id +
                    "/timesheets?return=" +
                    encodeURIComponent(suffix(params))
                  }
                >
                  <Clock3 />
                  Timesheets ·{" "}
                  {total === undefined ? "…" : formatDuration(total)}
                </Link>
              )}
              {r.archive && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void save(true)}
                >
                  {row.active ? (
                    <>
                      <Archive /> Archive
                    </>
                  ) : (
                    <>
                      <RotateCcw /> Restore
                    </>
                  )}
                </Button>
              )}
            </>
          }
        />
      </div>
      {!creating && (
        <Chatter
          key={row._id}
          model="Employee"
          recordId={row._id}
          recordVersion={String(row.version)}
          readonly={!row.active}
          audience="Visible to authorized HR staff and the linked internal employee."
        />
      )}
    </div>
  );
}
