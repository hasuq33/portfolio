import type { ViewDomainCondition } from "@/components/web/search-status-bar.types";

export const crmId = (value: unknown) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value) ? value : "";
export const crmDay = (value: string | null) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : "";

export function crmDomain(params: URLSearchParams, company: string, team: string, allowUnassigned = false): ViewDomainCondition[] {
  const domain: ViewDomainCondition[] = [["companyId", "=", company]];
  if (team) domain.push(["salesTeamId", "=", team]);
  const seller = params.get("seller");
  if (crmId(seller)) domain.push(["userId", "=", seller]);
  if (allowUnassigned && seller === "unassigned") domain.push(["userId", "=", null]);
  const stage = crmId(params.get("stage"));
  if (stage) domain.push(["stageId", "=", stage]);
  const priority = params.get("priority");
  if (priority && ["low", "medium", "high"].includes(priority)) domain.push(["priority", "=", priority]);
  const tags = [...new Set(params.getAll("tag").map(crmId).filter(Boolean))].slice(0, 30);
  if (tags.length) domain.push(["tagIds", "in", tags]);
  for (const [key, field, operator, time] of [
    ["from", "dateDeadline", ">=", "00:00:00.000"], ["to", "dateDeadline", "<=", "23:59:59.999"],
    ["created", "createdAt", ">=", "00:00:00.000"],
  ] as const) {
    const date = crmDay(params.get(key));
    if (date) domain.push([field, operator, `${date}T${time}Z`]);
  }
  return domain;
}

export function changeCrmUrl(values: Record<string, string | string[] | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    url.searchParams.delete(key);
    for (const item of Array.isArray(value) ? value : [value]) if (item) url.searchParams.append(key, item);
  }
  if (url.href !== window.location.href) window.history.pushState(null, "", url);
}

export function withCrmQuery(path: string, context?: string, overrides?: Record<string, string>) {
  const params = new URLSearchParams(context);
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
