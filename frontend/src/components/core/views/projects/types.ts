export type WorkKind = "Project" | "ProjectTask";
export type WorkEntity = "projects" | "tasks" | "my-tasks";
export type Choice = { _id: string; name: string };
export type Options = {
  today: string;
  companies: (Choice & { canCreate: boolean; admin: boolean })[];
  projects: (Choice & {
    companyId: string;
    active: boolean;
    createTask: boolean;
    allowSubtasks: boolean;
    manager: boolean;
  })[];
  configuration: Record<string, boolean>;
};
export type Access = {
  configure: boolean;
  time: boolean;
  manager: boolean;
  admin: boolean;
  write: boolean;
  archive: boolean;
  createTask: boolean;
  self: boolean;
  start: boolean;
  done: boolean;
};
export type Stage = Choice & {
  companyId: string;
  projectIds: string[];
  restricted: boolean;
  fold: boolean;
  isDone: boolean;
  manage: boolean;
};
export type Bucket = {
  key: string | null;
  label: string;
  count: number;
  urgent: number;
};
export type WorkRow = Choice & {
  companyId: string;
  active: boolean;
  companyName: string;
  projectId?: string;
  projectName?: string;
  reference: string;
  version: number;
  stageId: string;
  stageName: string;
  priority?: number;
  taskType?: string;
  isUrgent?: boolean;
  completedAt?: string;
  color?: string;
  favorite: boolean;
  estimatedHours: number;
  deadline?: string;
  managerName?: string;
  members: Choice[];
  tags: (Choice & { color?: string })[];
  _access: Access;
  nextActivity?: { icon: string; summary: string; dueDate: string };
  counts: { total: number; done: number; urgent: number; overdue: number };
};
export type WorkPage = {
  records: WorkRow[];
  groups: Bucket[];
  stages: Stage[];
  total: number;
  filteredTotal: number;
  today: string;
};
export type Detail = Record<string, unknown> & {
  allowSubtasks?: boolean;
  allowTimesheets?: boolean;
  hasHistoricalSubtasks?: boolean;
  _id: string;
  name: string;
  reference: string;
  companyId: string;
  projectId?: string;
  version: number;
  stageId?: string;
  stageName?: string;
  favorite: boolean;
  active: boolean;
  priority?: number;
  isUrgent?: boolean;
  opportunityId?: string;
  _access: Access;
};
export const workspaceRoot = "/web/projects";
export const entityPath = (entity: WorkEntity) =>
  entity === "projects" ? workspaceRoot : workspaceRoot + "/" + entity;
export const detailPath = (entity: WorkEntity, id: string) =>
  entityPath(entity) + "/" + id;
export const modelFor = (entity: WorkEntity): WorkKind =>
  entity === "projects" ? "Project" : "ProjectTask";
export const recordPath = (model: WorkKind, id?: string) =>
  "/work/records/" + model + (id ? "/" + id : "");
export const asId = (v: unknown) =>
  typeof v === "string" && /^[a-f\d]{24}$/i.test(v) ? v : "";
export function changeQuery(
  changes: Record<string, string | null>,
  replace = false,
) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes))
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  if (window.location.href !== url.href)
    window.history[replace ? "replaceState" : "pushState"](null, "", url);
}
export function suffix(params: URLSearchParams) {
  return params.size ? "?" + params.toString() : "";
}
