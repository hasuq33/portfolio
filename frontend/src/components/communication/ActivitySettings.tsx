"use client";

import { Suspense, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ModelWorkspace } from "@/components/core/views/shared/ModelWorkspace";
import type {
  ModelViewConfig,
  ModelListField,
} from "@/components/core/views/shared/model-view-config";
import type { ModelRecord } from "@/components/core/views/shared/types";
import { UrlViewSearchProvider } from "@/context/ViewSearchContext";
import { ActivityIcon, activityIconChoices } from "./activity-icons";

const route = "/web/settings/technical/communication/activity-types";
const options = (values: string[]) =>
  values.map((value) => ({
    label: value[0].toUpperCase() + value.slice(1),
    value,
  }));
const categories = options(["generic", "email", "call", "meeting"]);
const activityModels = [
  { id: "project", value: "Project", label: "Projects" },
  { id: "task", value: "ProjectTask", label: "Tasks" },
  { id: "employee", value: "Employee", label: "Employees" },
  { id: "crm-lead", value: "CrmLead", label: "CRM Leads" },
  {
    id: "crm-opportunity",
    value: "CrmOpportunity",
    label: "CRM Opportunities",
  },
];
const defaults = {
  name: "",
  code: "",
  icon: "list-checks",
  category: "generic",
  sequence: 10,
  active: true,
  description: "",
  defaultSummary: "",
  defaultNote: "",
  defaultUserId: null,
  delayCount: 0,
  delayUnit: "days",
  resModels: [],
};
const config: ModelViewConfig = {
  model: "MailActivityType",
  apiBase: "/communication/types",
  route,
  accessKey: "settings_technical",
  serverAccess: true,
  title: "Activity Types",
  singularTitle: "Activity Type",
  labelField: "name",
  subtitleField: "code",
  description:
    "Set the choices and defaults for scheduling work across the ERP.",
  versionField: "version",
  archiveField: "active",
  recordPermissionsField: "_access",
  writableFields: Object.keys(defaults),
  breadcrumbs: [
    { label: "Settings", href: "/web/settings" },
    { label: "Technical Settings" },
    { label: "Communication" },
  ],
  search: {
    defaultView: "list",
    placeholder: "Find an activity type…",
    searchableFields: [
      { name: "name", label: "Name" },
      { name: "code", label: "Code" },
      { name: "description", label: "Description" },
    ],
    filterOptions: [
      ...categories.map(({ value, label }) => ({
        id: value,
        label,
        field: "category",
        operator: "=" as const,
        value,
      })),
      ...activityModels.map(({ id, label, value }) => ({
        id,
        label:
          "Applies to " +
          (label.startsWith("CRM") ? label : label.toLowerCase()),
        field: "resModels",
        operator: "=" as const,
        value,
      })),
      ...[
        ["active", "Active", "active", true],
        ["archived", "Archived", "active", false],
        ["system", "System", "isSystem", true],
        ["custom", "Custom", "isSystem", false],
      ].map(([id, label, field, value]) => ({
        id: String(id),
        label: String(label),
        field: String(field),
        operator: "=" as const,
        value,
      })),
    ],
    groupByOptions: [{ label: "Category", value: "category" }],
  },
  list: {
    order: "sequence asc",
    sortOptions: [
      { label: "Sequence", value: "sequence asc" },
      { label: "Name", value: "name asc" },
      { label: "Category", value: "category asc" },
    ],
    fields: [
      { name: "sequence", label: "Order" },
      { name: "icon", label: "Icon" },
      { name: "name", label: "Name", primary: true },
      { name: "category", label: "Category" },
      { name: "resModels", label: "Applies to" },
      { name: "delayCount", label: "Delay" },
      { name: "defaultUserId", kind: "relation", label: "Responsible" },
      { name: "active", label: "Status", kind: "status" },
    ],
  },
  form: {
    defaults,
    sections: [
      {
        id: "general",
        title: "Activity type",
        description: "Codes stay fixed after creation.",
        fields: [
          {
            name: "name",
            label: "Activity name",
            widget: "text",
            required: true,
            autoFocus: true,
          },
          {
            name: "code",
            label: "Technical code",
            widget: "text",
            required: true,
            readonlyAfterCreate: true,
            placeholder: "design_review",
          },
          {
            name: "icon",
            label: "Icon",
            widget: "select",
            options: activityIconChoices,
            required: true,
          },
          {
            name: "category",
            label: "Category",
            widget: "select",
            options: categories,
            required: true,
          },
          {
            name: "sequence",
            label: "Sequence",
            widget: "number",
            min: 0,
            step: 1,
            required: true,
          },
          { name: "active", label: "Active", widget: "switch" },
          {
            name: "description",
            label: "Description",
            widget: "textarea",
            colSpan: 2,
          },
        ],
      },
      {
        id: "defaults",
        title: "Scheduling defaults",
        description:
          "Existing activities keep the values they were scheduled with.",
        fields: [
          { name: "defaultSummary", label: "Summary", widget: "text" },
          {
            name: "defaultUserId",
            label: "Responsible user",
            widget: "select",
            emptyLabel: "Person scheduling",
            relation: {
              model: "User",
              apiBase: "/communication/types/users",
              labelField: "name",
              searchable: true,
            },
          },
          {
            name: "defaultNote",
            label: "Instructions",
            widget: "textarea",
            colSpan: 2,
          },
          {
            name: "delayCount",
            label: "Delay",
            widget: "number",
            min: 0,
            max: 1200,
            step: 1,
            required: true,
          },
          {
            name: "delayUnit",
            label: "Unit",
            widget: "select",
            options: options(["days", "weeks", "months"]),
            required: true,
          },
        ],
      },
      {
        id: "applies",
        title: "Applies to",
        fields: [
          {
            name: "resModels",
            label: "Business records",
            widget: "multi-select",
            colSpan: 2,
            options: activityModels,
            helpText:
              "Select one or more record types, or leave all unselected to apply everywhere.",
          },
        ],
      },
    ],
  },
};
function delay(record: ModelRecord) {
  const count = Number(record.delayCount);
  const unit = String(record.delayUnit);
  return count + " " + (count === 1 ? unit.replace(/s$/, "") : unit);
}
function preview(record: ModelRecord) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
      <span className="text-xs text-muted-foreground">Scheduling preview</span>
      <ActivityIcon icon={String(record.icon)} />
      <strong>{String(record.name || "Activity")}</strong>
      <span className="text-muted-foreground">
        {String(record.defaultSummary || "")}
      </span>
      <span className="ml-auto">
        {Number(record.delayCount) ? delay(record) + " later" : "Due today"}
      </span>
    </div>
  );
}
function cell(record: ModelRecord, field: ModelListField) {
  if (field.name === "icon") return <ActivityIcon icon={String(record.icon)} />;
  if (field.name === "resModels")
    return Array.isArray(record.resModels) && record.resModels.length
      ? record.resModels
          .map(
            (m) =>
              activityModels.find((option) => option.value === m)?.label ??
              String(m),
          )
          .join(", ")
      : "All";
  if (field.name === "delayCount")
    return record.delayCount ? delay(record) : "Same day";
}
export function TechnicalSearchScope({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (!pathname.startsWith(route)) return <>{children}</>;
  return (
    <Suspense fallback={<p>Loading settings…</p>}>
      <div data-workspace className="h-full">
        <UrlViewSearchProvider config={config.search}>
          {children}
        </UrlViewSearchProvider>
      </div>
    </Suspense>
  );
}
export function ActivitySettings({ id }: { id?: string }) {
  const params = useSearchParams();
  return (
    <ModelWorkspace
      config={config}
      recordId={id}
      workspaceQuery={params.toString()}
      renderCell={cell}
      renderSummary={preview}
    />
  );
}
