import type { ConfigField } from "@/components/types/config";
import type { ModelViewConfig } from "@/components/core/views/shared/model-view-config";
import type { ViewSearchConfig } from "@/components/web/search-status-bar.types";

export const projectCompany: ConfigField = {
  name: "companyId",
  label: "Company",
  widget: "select",
  required: true,
  readonlyAfterCreate: true,
  relation: {
    model: "Company",
    apiBase: "/work/lookups/companies",
    labelField: "name",
  },
};
export const projectRelation = (
  kind: string,
  model: string,
  byProject = false,
) => ({
  model,
  apiBase: "/work/lookups/" + kind,
  labelField: "name",
  companyContextField: "companyId",
  ...(byProject && { contextFields: { projectId: "projectId" } }),
});
const check = (name: string, label: string): ConfigField => ({
  name,
  label,
  widget: "switch",
});
export const taskTypes = ["task", "feature", "bug", "research", "review"].map(
  (value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }),
);
export function workFields(
  task: boolean,
  manager: boolean,
  isNew: boolean,
): ConfigField[] {
  const stage: ConfigField = {
    name: "stageId",
    label: "Stage",
    widget: "select",
    emptyLabel: "First open stage",
    relation: {
      ...projectRelation(
        task ? "task-stages" : "project-stages",
        task ? "TaskStage" : "ProjectStage",
        task,
      ),
      order: "sequence asc",
    },
  };
  const fields: ConfigField[] = [
    {
      name: "name",
      label: task ? "Task name" : "Project name",
      widget: "text",
      colSpan: 2,
      required: true,
      autoFocus: isNew,
    },
    {
      ...projectCompany,
      clearOnChange: task
        ? ["projectId", "stageId", "assigneeIds", "tagIds", "parentTaskId"]
        : ["stageId", "memberIds", "managerId", "tagIds"],
    },
    ...(task
      ? [
          {
            name: "projectId",
            label: "Project",
            widget: "select" as const,
            required: true,
            readonly: !isNew && !manager,
            relation: projectRelation("projects", "Project"),
            clearOnChange: ["stageId", "parentTaskId", "assigneeIds"],
          },
        ]
      : []),
    stage,
  ];
  if (task) {
    fields.push(
      {
        name: "assigneeIds",
        label: "Assignees",
        widget: "many2many",
        readonly: !manager,
        relation: projectRelation("assignees", "User", true),
      },
      {
        name: "parentTaskId",
        label: "Parent task",
        widget: "select",
        emptyLabel: "No parent",
        readonly: !manager && !isNew,
        relation: {
          ...projectRelation("parents", "ProjectTask", true),
          searchable: true,
        },
      },
      {
        name: "taskType",
        label: "Task type",
        widget: "select",
        options: taskTypes,
      },
      { name: "priority", label: "Priority", widget: "priority" },
      { name: "isUrgent", label: "Urgency", widget: "urgency" },
    );
  } else {
    fields.push(
      {
        name: "managerId",
        label: "Project manager",
        widget: "select",
        required: true,
        relation: { ...projectRelation("managers", "User"), searchable: true },
      },
      {
        name: "memberIds",
        label: "Members",
        widget: "many2many",
        relation: projectRelation("people", "User"),
      },
      { name: "customerName", label: "Customer", widget: "text" },
      {
        name: "visibility",
        label: "Visibility",
        widget: "select",
        options: [
          { value: "members", label: "Project members only" },
          { value: "company", label: "Company project users" },
        ],
      },
      { name: "color", label: "Color", widget: "color" },
    );
  }
  fields.push(
    { name: "startDate", label: "Start date", widget: "date" },
    { name: "deadline", label: "Deadline", widget: "date" },
    {
      name: "estimatedHours",
      label: "Estimated hours",
      widget: "number",
      min: 0,
      step: 0.25,
    },
    {
      name: "tagIds",
      label: "Tags",
      widget: "many2many",
      relation: {
        ...projectRelation("tags", "ProjectTag"),
        colorField: "color",
      },
    },
  );
  return fields;
}
export const projectDescription: ConfigField = {
  name: "description",
  label: "Description",
  widget: "html",
  disableEditorMedia: true,
  colSpan: 2,
};
export const projectFeatures: ConfigField[] = [
  {
    ...check("allowTimesheets", "Allow Timesheets"),
    helpText:
      "Allow eligible employees to record time spent on tasks within this project.",
  },
  {
    ...check("allowSubtasks", "Allow Subtasks"),
    helpText:
      "Allow tasks within this project to contain smaller related tasks.",
  },
];
function reference(
  model: string,
  title: string,
  slug: string,
): ModelViewConfig {
  const task = model === "TaskStage",
    tag = model === "ProjectTag";
  const fields: ConfigField[] = [
    {
      name: "name",
      label: "Name",
      widget: "text",
      autoFocus: true,
      required: true,
    },
    projectCompany,
  ];
  if (tag) fields.push({ name: "color", label: "Color", widget: "color" });
  else {
    fields.push(
      {
        name: "sequence",
        label: "Sequence",
        widget: "number",
        helpText: "Lower numbers appear first.",
        min: 0,
        step: 1,
        required: true,
      },
      check("fold", "Folded by default"),
      check("isDone", "Completion stage"),
    );
    if (task)
      fields.push(check("isWorking", "Working stage for Start Task"), {
        name: "projectIds",
        label: "Applicable projects",
        widget: "many2many",
        colSpan: 2,
        helpText:
          "Select projects you manage. Only administrators can leave this empty to share the stage across the company.",
        relation: projectRelation("managed", "Project"),
      });
  }
  fields.push(check("active", "Active"));
  return {
    model,
    title,
    singularTitle: title.slice(0, -1),
    route: "/web/projects/configuration/" + slug,
    apiBase: "/work/config/" + model,
    accessKey: "projects",
    serverAccess: true,
    recordPermissionsField: "_access",
    versionField: "version",
    archiveField: "active",
    labelField: "name",
    contextDefaults: { companyField: "companyId" },
    writableFields: fields.map((f) => f.name),
    description: tag
      ? "Labels shared by projects and tasks."
      : "Edit the sequence to reorder stages. Move records before archiving a stage.",
    breadcrumbs: [
      { label: "Projects", href: "/web/projects" },
      { label: "Configuration" },
    ],
    search: {
      defaultView: "list",
      placeholder: "Search " + title.toLowerCase() + "…",
      searchableFields: [{ name: "name", label: "Name" }],
    },
    list: {
      order: tag ? "name asc" : "sequence asc",
      fields: [
        { name: "name", label: "Name", primary: true },
        { name: "companyId", label: "Company", kind: "relation" },
        ...(tag
          ? [{ name: "color", label: "Color" }]
          : [
              { name: "sequence", label: "Sequence" },
              {
                name: "isDone",
                label: "Completes",
                kind: "status" as const,
                trueLabel: "Yes",
                falseLabel: "No",
              },
            ]),
        { name: "active", label: "Status", kind: "status" },
      ],
    },
    form: {
      defaults: {
        name: "",
        companyId: null,
        active: true,
        ...(tag
          ? { color: "" }
          : {
              sequence: 10,
              isDone: false,
              fold: false,
              ...(task && { isWorking: false, projectIds: [] }),
            }),
      },
      sections: [{ id: "general", fields }],
    },
  };
}
export const projectConfig: Record<string, ModelViewConfig> = {
  "project-stages": reference(
    "ProjectStage",
    "Project Stages",
    "project-stages",
  ),
  "task-stages": reference("TaskStage", "Task Stages", "task-stages"),
  tags: reference("ProjectTag", "Tags", "tags"),
};
function searchConfig(task: boolean): ViewSearchConfig {
  const filters = [
    ["mine", task ? "My Tasks" : "My Projects", "mine"],
    ["favorite", "My Favorites", "favorite"],
    ["overdue", "Overdue", "due"],
    ["today", "Due Today", "due"],
    ["due", "Activities Due", "activity"],
    ["open", "Open", "state"],
    ["done", "Completed", "state"],
    ["active", "Active", "archive"],
    ["archived", "Archived", "archive"],
    ...(task
      ? [
          ["urgent", "Urgent", "urgency"],
          ["normal", "Normal", "urgency"],
          ["unassigned", "Unassigned", "assignment"],
          ["high", "High Priority", "priority"],
        ]
      : []),
  ];
  return {
    placeholder: task
      ? "Search tasks, tags, projects or people…"
      : "Search projects, tags or managers…",
    defaultView: "kanban",
    showViewLabels: true,
    filterOptions: filters.map(([id, label, field]) => ({
      id,
      label,
      field,
      operator: "=",
      value: id,
    })),
    groupByOptions: [
      ["stageId", "Stage"],
      ...(task
        ? [
            ["projectId", "Project"],
            ["assigneeIds", "Assignee"],
            ["isUrgent", "Urgency"],
            ["priority", "Priority"],
            ["taskType", "Task type"],
          ]
        : [["managerId", "Project manager"]]),
      ["tagIds", "Tags"],
      ["companyId", "Company"],
      ["deadline", "Deadline"],
    ].map(([value, label]) => ({ value, label })),
    viewOptions: [
      { value: "kanban", label: "Kanban" },
      { value: "list", label: "List" },
    ],
  };
}
export const projectSearch = searchConfig(false);
export const taskSearch = searchConfig(true);
