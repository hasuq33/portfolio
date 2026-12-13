import type { ConfigField } from "@/components/types/config";
import type {
  ModelViewConfig,
  ModelRecordAction,
} from "@/components/core/views/shared/model-view-config";

const company: ConfigField = {
  name: "companyId",
  label: "Workspace company",
  widget: "select",
  required: true,
  readonlyAfterCreate: true,
  clearOnChange: ["salesTeamId", "stageId", "userId", "teamLeaderId"],
  helpText: "The owning company is fixed after creation.",
  relation: {
    model: "Company",
    apiBase: "/crm/lookups/companies",
    labelField: "name",
  },
};
const salesperson: ConfigField = {
  name: "userId",
  label: "Salesperson",
  widget: "select",
  emptyLabel: "Unassigned",
  readonlyUnless: "canAssign",
  relation: {
    model: "User",
    apiBase: "/crm/lookups/users",
    labelField: "name",
    searchable: true,
    companyContextField: "companyId",
    contextFields: { salesTeamId: "salesTeamId" },
  },
};
const salesTeam = (opportunity: boolean): ConfigField => ({
  name: "salesTeamId", label: "Sales team", widget: "select",
  emptyLabel: "No sales team",
  relation: {
    model: "CrmSalesTeam", labelField: "name", searchable: true, companyField: "companyId",
    domain: [["active", "=", true], [opportunity ? "useOpportunities" : "useLeads", "=", true]],
  },
});
const stage: ConfigField = {
  name: "stageId", label: "Stage", widget: "select",
  emptyLabel: "Choose automatically",
  relation: {
    model: "CrmStage", apiBase: "/crm/lookups/stages", labelField: "name",
    companyContextField: "companyId", contextFields: { salesTeamId: "salesTeamId" },
    order: "sequence asc",
  },
};
const priority: ConfigField = {
  name: "priority",
  label: "Priority",
  widget: "select",
  options: [
    { label: "Low", value: "low" },
    { label: "Medium", value: "medium" },
    { label: "High", value: "high" },
  ],
};
const crmTagConfig = referenceConfig(false);
const tags: ConfigField = {
  name: "tagIds",
  label: "Tags",
  widget: "many2many",
  create: true,
  relation: {
    model: "CrmTag",
    colorField: "color",
    formConfig: crmTagConfig,
    labelField: "name",
    recordLabel: "Tag",
    recordLabelPlural: "Tags",
    companyField: "companyId",
    manageHref: "/web/crm/tags",
  },
};
const contacts: ConfigField[] = [
  { name: "contactName", label: "Contact name", widget: "text" },
  { name: "companyName", label: "Customer company", widget: "text" },
  { name: "email", label: "Email", widget: "email" },
  { name: "phone", label: "Phone", widget: "tel" },
  { name: "mobile", label: "Mobile", widget: "tel" },
  { name: "jobPosition", label: "Job position", widget: "text" },
  { name: "website", label: "Website", widget: "url", colSpan: 2 },
];
const addresses: ConfigField[] = [
  { name: "street", label: "Street", widget: "text", colSpan: 2 },
  { name: "street2", label: "Street 2", widget: "text", colSpan: 2 },
  ...["city", "state", "zip", "country"].map((name) => ({
    name,
    label:
      name === "zip"
        ? "ZIP / Postal code"
        : name[0].toUpperCase() + name.slice(1),
    widget: "text" as const,
  })),
];
const source: ConfigField = {
  name: "source",
  label: "Source",
  widget: "text",
  placeholder: "Website, referral, event...",
};
const actions: ModelRecordAction[] = [
  {
    id: "convert",
    label: "Convert to Opportunity",
    confirmation: "Choose who will work on this opportunity. Its existing contact details, tags, notes and record ID will be kept.",
    endpoint: "/crm/leads/{id}/convert",
    when: { type: "lead", active: "true" },
    prefill: ["salesTeamId", "userId", "stageId"],
    fields: [
      { ...salesTeam(true), clearOnChange: ["stageId"] }, salesperson,
      { ...stage, label: "Initial opportunity stage", relation: { ...stage.relation!, domain: [["isWon", "=", false]] } },
    ],
  },
  {
    id: "won",
    label: "Mark Won",
    confirmation: "Mark this opportunity as won?",
    endpoint: "/crm/opportunities/{id}/status",
    payload: { status: "won" },
    when: { type: "opportunity", status: "open" },
  },
  {
    id: "lost",
    label: "Mark Lost",
    confirmation: "This opportunity will be removed from the active pipeline. It can be reopened from the Lost filter.",
    endpoint: "/crm/opportunities/{id}/status",
    payload: { status: "lost" },
    fields: [
      { name: "lostReasonId", label: "Lost reason", widget: "select", emptyLabel: "No reason selected",
        relation: { model: "CrmLostReason", labelField: "name", companyField: "companyId", domain: [["active", "=", true]] } },
      { name: "notes", label: "Internal notes", widget: "textarea" },
    ],
    when: { type: "opportunity", status: "open" },
  },
  {
    id: "reopen",
    label: "Reopen",
    confirmation:
      "Reopen this opportunity? Its current closing date will be cleared.",
    endpoint: "/crm/opportunities/{id}/status",
    payload: { status: "open" },
    when: { type: "opportunity", status: ["won", "lost"] },
  },
  {
    id: "delete",
    label: "Delete",
    confirmation:
      "Permanently delete this CRM record? This cannot be undone. Prefer marking an opportunity lost when keeping its history matters.",
    endpoint: "/api/CrmLead/{id}",
    method: "DELETE",
    permission: "delete",
    destructive: true,
  },
];
const statusChoices = {
  open: { label: "Open", tone: "neutral" as const },
  won: { label: "Won", tone: "success" as const },
  lost: { label: "Lost", tone: "danger" as const },
};
const defaults = {
  name: "",
  contactName: "",
  email: "",
  phone: "",
  mobile: "",
  companyName: "",
  jobPosition: "",
  website: "",
  street: "",
  street2: "",
  city: "",
  state: "",
  zip: "",
  country: "",
  companyId: null,
  userId: null,
  salesTeamId: null,
  stageId: null,
  expectedRevenue: 0,
  currencyCode: "",
  probability: 0,
  priority: "medium",
  tagIds: [],
  source: "",
  description: "",
  internalNotes: "",
  dateDeadline: null,
  status: "open",
  active: true,
};

function leadConfig(opportunity: boolean): ModelViewConfig {
  const type = opportunity ? "opportunity" : "lead";
  return {
    model: "CrmLead",
    accessKey: "leads",
    route: `/web/crm/${opportunity ? "opportunities" : "leads"}`,
    title: opportunity ? "Opportunities" : "Leads",
    singularTitle: opportunity ? "Opportunity" : "Lead",
    description: opportunity
      ? "Manage qualified deals, stages and outcomes."
      : "Capture requirements and qualify your next opportunity.",
    labelField: "name",
    subtitleField: opportunity ? "status" : "companyName",
    breadcrumbs: [{ label: "CRM", href: "/web/crm" }],
    baseDomain: [["type", "=", type]],
    createOnlyFields: ["type"],
    contextDefaults: { companyField: "companyId", userField: "userId" },
    recordPermissionsField: "_access",
    serverAccess: true,
    versionField: "version",
    summaryFields: opportunity ? [
      { name: "stageName", label: "Current stage", highlight: true },
      { name: "expectedRevenue", label: "Expected revenue", suffixField: "currencyCode" },
      { name: "probability", label: "Probability", suffix: "%" },
    ] : undefined,
    historyField: "history",
    routeContextFields: { company: "companyId", team: "salesTeamId" },
    recordRoutes: {
      field: "type",
      routes: { lead: "/web/crm/leads", opportunity: "/web/crm/opportunities" },
    },
    actions,
    writableFields: Object.keys(defaults)
      .filter((field) => field !== "status" && field !== "active")
      .concat("type"),
    search: {
      placeholder: `Search ${opportunity ? "opportunities" : "leads"}...`,
      defaultView: opportunity ? "kanban" : "list",
      showViewLabels: true,
      viewOptions: [{ value: "list", label: "List" }, { value: "kanban", label: "Kanban" }],
      searchableFields: [
        "name",
        "contactName",
        "companyName",
        "email",
        "phone",
      ].map((name) => ({
        name,
        label: {
          name: "Title",
          contactName: "Contact",
          companyName: "Customer company",
          email: "Email",
          phone: "Phone",
        }[name]!,
      })),
      filterOptions: opportunity
        ? ["open", "won", "lost"].map((status) => ({
            id: status,
            label: statusChoices[status as keyof typeof statusChoices].label,
            field: "status",
            operator: "=" as const,
            value: status,
          }))
        : [],
    },
    list: {
      order: "createdAt desc",
      pageSize: 24,
      sortOptions: [
        { label: "Newest first", value: "createdAt desc" },
        { label: "Oldest first", value: "createdAt asc" },
        { label: "Title A–Z", value: "name asc" },
        ...(opportunity
          ? [
              { label: "Highest revenue", value: "expectedRevenue desc" },
              { label: "Expected closing", value: "dateDeadline asc" },
            ]
          : []),
      ],
      fields: opportunity
        ? [
            {
              name: "name",
              label: "Opportunity",
              primary: true,
              className: "min-w-52",
            },
            { name: "companyName", label: "Customer", className: "min-w-36" },
            { name: "activities", label: "Activities", kind: "activity", className: "min-w-48" },
            { name: "userId", label: "Salesperson", kind: "relation" },
            { name: "salesTeamId", label: "Sales team", kind: "relation" },
            { name: "stageId", label: "Stage", kind: "relation" },
            { name: "expectedRevenue", label: "Expected revenue" },
            { name: "currencyCode", label: "Currency" },
            { name: "probability", label: "Probability (%)" },
            { name: "priority", label: "Priority" },
            { name: "dateDeadline", label: "Expected closing", kind: "date" },
            {
              name: "status",
              label: "Status",
              kind: "status",
              choices: statusChoices,
            },
          ]
        : [
            {
              name: "name",
              label: "Lead",
              primary: true,
              className: "min-w-52",
            },
            { name: "companyName", label: "Customer company" },
            { name: "activities", label: "Activities", kind: "activity", className: "min-w-48" },
            { name: "contactName", label: "Contact" },
            { name: "email", label: "Email" },
            { name: "phone", label: "Phone" },
            { name: "userId", label: "Salesperson", kind: "relation" },
            { name: "salesTeamId", label: "Sales team", kind: "relation" },
            { name: "priority", label: "Priority" },
            { name: "source", label: "Source" },
            { name: "createdAt", label: "Created", kind: "date" },
          ],
    },
    form: {
      chatter: true,
      defaults: { ...defaults, type },
      sections: [
        {
          id: "identity",
          title: opportunity ? "Opportunity" : "Lead",
          description: "Requirements and workspace ownership.",
          fields: [
            {
              name: "name",
              label: opportunity ? "Opportunity title" : "Lead title",
              widget: "text",
              required: true,
              autoFocus: true,
              colSpan: 2,
            },
            company,
            ...(opportunity
              ? [
                  {
                    name: "status",
                    label: "Status",
                    widget: "select" as const,
                    readonly: true,
                    options: Object.entries(statusChoices).map(
                      ([value, choice]) => ({ value, label: choice.label }),
                    ),
                  },
                ]
              : [salesTeam(false), salesperson]),
          ],
        },
        ...(opportunity
          ? [
              {
                id: "pipeline",
                title: "Pipeline",
                description: "Stage and forecast for this opportunity.",
                fields: [
                  stage,
                  {
                    name: "probability",
                    label: "Probability (%)",
                    widget: "number" as const,
                    min: 0,
                    max: 100,
                    step: 1,
                  },
                  {
                    name: "expectedRevenue",
                    label: "Expected revenue",
                    widget: "number" as const,
                    min: 0,
                    step: 0.01,
                  },
                  {
                    name: "dateDeadline",
                    label: "Expected closing",
                    widget: "date" as const,
                  },
                  { name: "currencyCode", label: "Currency code", widget: "text" as const, placeholder: "e.g. INR",
                    helpText: "Enter the three-letter currency code for the expected revenue." },
                  priority,
                  salesTeam(true),
                  salesperson,
                ],
              },
            ]
          : []),
        { id: "contact", title: "Contact information", fields: contacts },
        {
          id: "sales",
          title: "Sales information",
          fields: opportunity ? [tags, source] : [priority, source, tags],
        },
      ],
      notebooks: [
        {
          id: "notes",
          label: "Notes",
          sections: [
            {
              id: "description",
              fields: [
                {
                  name: "description",
                  label: "Requirements / Notes",
                  widget: "textarea",
                  colSpan: 2,
                },
                { name: "internalNotes", label: "Internal notes", widget: "textarea", colSpan: 2 },
              ],
            },
          ],
        },
        {
          id: "address",
          label: "Address",
          sections: [{ id: "address-fields", fields: addresses }],
        },
        {
          id: "history",
          label: "Record details",
          sections: [
            {
              id: "audit",
              fields: [
                {
                  name: "createdAt",
                  label: "Created at",
                  widget: "text",
                  readonly: true,
                },
                {
                  name: "convertedAt",
                  label: "Converted at",
                  widget: "text",
                  readonly: true,
                },
                {
                  name: "convertedBy",
                  label: "Converted by",
                  widget: "select",
                  readonly: true,
                  relation: {
                    model: "User",
                    apiBase: "/crm/lookups/users",
                    labelField: "name",
                  },
                },
                {
                  name: "dateClosed",
                  label: "Closed at",
                  widget: "text",
                  readonly: true,
                },
                {
                  name: "lostReason",
                  label: "Current lost reason",
                  widget: "textarea",
                  readonly: true,
                  colSpan: 2,
                },
              ],
            },
          ],
        },
      ],
    },
  };
}
export const crmLeadConfig = leadConfig(false);
export const crmOpportunityConfig = leadConfig(true);

function referenceConfig(stage: boolean): ModelViewConfig {
  const fields: ConfigField[] = [
    {
      name: "name",
      label: "Name",
      widget: "text",
      required: true,
      autoFocus: true,
    },
    company,
    ...(stage
      ? [
          {
            name: "sequence",
            label: "Sequence",
            helpText: "Lower numbers appear first on the pipeline. Leave gaps between stages for easier reordering.",
            widget: "number" as const,
            min: 0,
            step: 1,
          },
          { name: "color", label: "Stage accent", widget: "color" as const },
          {
            name: "probability",
            label: "Suggested probability (%)",
            widget: "number" as const,
            min: 0,
            max: 100,
          },
          { name: "active", label: "Active", widget: "switch" as const },
          { name: "isWon", label: "Won stage", widget: "switch" as const,
            helpText: "Moving to this stage marks the opportunity won and sets probability to 100%." },
          { name: "salesTeamIds", label: "Restrict to sales teams", widget: "many2many" as const, colSpan: 2 as const,
            helpText: "Empty means shared across the company.",
            relation: { model: "CrmSalesTeam", labelField: "name", companyField: "companyId", domain: [["active", "=", true]] as [string, string, unknown][] } },
          {
            name: "fold",
            label: "Folded in Kanban",
            widget: "switch" as const,
          },
        ]
      : [
          {
            name: "color",
            label: "Color",
            widget: "color" as const,
            placeholder: "#2563eb",
            helpText: "Optional six-digit hex color.",
          },
        ]),
  ];
  return {
    model: stage ? "CrmStage" : "CrmTag",
    accessKey: "leads",
    route: `/web/crm/${stage ? "stages" : "tags"}`,
    title: stage ? "CRM Stages" : "CRM Tags",
    singularTitle: stage ? "Stage" : "Tag",
    labelField: "name",
    description: "Company-specific CRM choices.",
    breadcrumbs: [{ label: "CRM", href: "/web/crm" }],
    archiveField: stage ? "active" : undefined,
    contextDefaults: { companyField: "companyId" },
    writableFields: fields.map((f) => f.name),
    recordPermissionsField: "_access",
    serverAccess: stage,
    actions: stage ? [{ id: "delete-stage", label: "Delete stage", confirmation: "Permanently delete this unused stage?", endpoint: "/api/CrmStage/{id}", method: "DELETE", permission: "delete", when: { canDeleteStage: "true" }, destructive: true }] : undefined,
    search: {
      placeholder: "Search names...",
      defaultView: "list",
      searchableFields: [{ name: "name", label: "Name" }],
    },
    list: {
      order: stage ? "sequence asc" : "name asc",
      fields: [
        { name: "name", label: "Name", primary: true },
        { name: "companyId", label: "Company", kind: "relation" },
        ...(stage
          ? [
              { name: "sequence", label: "Sequence" },
              { name: "active", label: "Active", kind: "status" as const },
            ]
          : [{ name: "color", label: "Color" }]),
      ],
    },
    form: {
      defaults: stage
        ? {
            name: "",
            companyId: null,
            sequence: 10,
            probability: 0,
            active: true,
            fold: false,
            isWon: false,
            salesTeamIds: [],
            color: "",
          }
        : { name: "", companyId: null, color: "" },
      sections: [{ id: "general", title: stage ? "Stage" : "Tag", fields }],
    },
  };
}
const teamUserRelation = {
  model: "User", apiBase: "/crm/lookups/users", labelField: "name",
  companyContextField: "companyId", searchable: true,
};
const teamFields: ConfigField[] = [
  { name: "name", label: "Team name", widget: "text", required: true, autoFocus: true },
  { ...company, clearOnChange: ["teamLeaderId", "memberIds"] },
  { name: "teamLeaderId", label: "Team leader", widget: "select", relation: teamUserRelation, required: true },
  { name: "memberIds", label: "Team members", widget: "many2many", relation: teamUserRelation,
    helpText: "The leader is already eligible to be assigned." },
  { name: "description", label: "Description", widget: "textarea", colSpan: 2 },
  { name: "useLeads", label: "Enable Leads", widget: "switch" },
  { name: "useOpportunities", label: "Enable Opportunities", widget: "switch" },
  { name: "active", label: "Active", widget: "switch" },
];
export const crmSalesTeamConfig: ModelViewConfig = {
  model: "CrmSalesTeam", accessKey: "leads", route: "/web/crm/sales-teams",
  title: "Sales Teams", singularTitle: "Sales Team", labelField: "name",
  description: "Organize sales assignments and pipelines by company.",
  breadcrumbs: [{ label: "CRM", href: "/web/crm" }],
  contextDefaults: { companyField: "companyId" }, recordPermissionsField: "_access",
  archiveField: "active", serverAccess: true, writableFields: teamFields.map(({ name }) => name),
  search: { placeholder: "Search sales teams…", defaultView: "kanban", showViewLabels: true,
    searchableFields: [{ name: "name", label: "Team name" }],
    viewOptions: [{ value: "kanban", label: "Kanban" }, { value: "list", label: "List" }] },
  list: { order: "name asc", fields: [
    { name: "name", label: "Sales team", primary: true },
    { name: "companyId", label: "Company", kind: "relation" },
    { name: "teamLeaderId", label: "Leader", kind: "relation" },
    { name: "memberIds", label: "Members", kind: "count" },
    { name: "active", label: "Status", kind: "status" },
  ] },
  form: { defaults: { name: "", companyId: null, teamLeaderId: null, memberIds: [], description: "",
    useLeads: true, useOpportunities: true, active: true },
    sections: [{ id: "team", title: "Sales team", fields: teamFields }] },
};
const lostReasonFields: ConfigField[] = [
  { name: "name", label: "Reason", widget: "text", autoFocus: true, required: true },
  company, { name: "active", label: "Active", widget: "switch" },
];
const crmLostReasonConfig: ModelViewConfig = {
  model: "CrmLostReason", accessKey: "leads", route: "/web/crm/lost-reasons",
  title: "Lost Reasons", singularTitle: "Lost Reason", labelField: "name", archiveField: "active",
  description: "Standard reasons for closing opportunities as lost.",
  breadcrumbs: [{ label: "CRM", href: "/web/crm" }], serverAccess: true,
  contextDefaults: { companyField: "companyId" }, recordPermissionsField: "_access",
  writableFields: lostReasonFields.map(({ name }) => name),
  search: { placeholder: "Search lost reasons…", defaultView: "list", searchableFields: [{ name: "name", label: "Reason" }] },
  list: { order: "name asc", fields: [{ name: "name", label: "Reason", primary: true },
    { name: "companyId", label: "Company", kind: "relation" }, { name: "active", label: "Status", kind: "status" }] },
  form: { defaults: { name: "", companyId: null, active: true }, sections: [{ id: "reason", fields: lostReasonFields }] },
};
export const crmConfigs: Record<string, ModelViewConfig> = {
  leads: crmLeadConfig,
  opportunities: crmOpportunityConfig,
  stages: referenceConfig(true),
  tags: crmTagConfig,
  "sales-teams": crmSalesTeamConfig,
  "lost-reasons": crmLostReasonConfig,
};
