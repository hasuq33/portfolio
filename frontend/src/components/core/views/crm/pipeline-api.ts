import { apiFetch } from "@/lib/orm_service";

export interface PipelineChoice {
  _id: string;
  name: string;
}

export interface PipelineStage extends PipelineChoice {
  color?: string;
  fold?: boolean;
  sequence?: number;
  isWon?: boolean;
  count: number;
  revenue: number;
  currencyTotals?: CurrencyTotal[];
}

export interface CurrencyTotal { currencyCode: string | null; amount: number }
export type PipelineTotals = Pick<PipelineStage, "count" | "revenue" | "currencyTotals">;
export interface PipelineSummary {
  stages: PipelineStage[];
  fallback: PipelineTotals | null;
  admin: boolean;
  canCreate: boolean;
  canManage: boolean;
  canCreateStage: boolean;
  canEditStage: boolean;
}

export interface OpportunityCardData extends PipelineChoice {
  contactName?: string;
  companyName?: string;
  expectedRevenue: number;
  currencyCode?: string;
  probability: number;
  userId?: (PipelineChoice & { hasAvatar?: boolean; updatedAt?: string }) | null;
  tagIds: (PipelineChoice & { color?: string })[];
  priority: "low" | "medium" | "high";
  dateDeadline?: string;
  status: "open" | "won" | "lost";
  updatedAt: string;
  version?: number;
  canMove: boolean;
}

export interface PipelinePage {
  records: OpportunityCardData[];
  hasMore: boolean;
}

export async function pipelineRequest<T>(
  url: string,
  payload: object,
  companyId?: string,
  method: "POST" | "PUT" = "POST",
): Promise<T> {
  const response = await apiFetch({
    url,
    method,
    payload: JSON.stringify(payload),
    suppressGlobalError: true,
    headers: {
      "Content-Type": "application/json",
      ...(companyId && { "X-Company-Id": companyId }),
    },
  });
  if (!response) throw new Error("Could not reach the CRM server. Try again.");
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = error?.errors?.[0]?.message ?? error?.message;
    throw new Error(
      typeof message === "string"
        ? message
        : "The CRM request failed. Try again.",
    );
  }
  return response.json() as Promise<T>;
}

export const opportunityRoute = "/web/crm/opportunities";
export const stagesRoute = "/web/crm/stages";
export const fallbackLane = "fallback";
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatRevenue = (amount: number, currencyCode?: string | null) =>
  `${numberFormat.format(amount)}${currencyCode ? ` ${currencyCode}` : ""}`;
export const formatTotals = ({ currencyTotals, revenue }: PipelineTotals) =>
  (currencyTotals?.length
    ? currencyTotals.map(({ amount, currencyCode }) => `${formatRevenue(amount, currencyCode)}${!currencyCode && amount ? " (currency unspecified)" : ""}`).join(" · ")
    : formatRevenue(revenue));

export function moveStageTotals(
  stage: PipelineStage,
  source: string,
  destination: string,
  revenue: number,
  currencyCode?: string,
): PipelineStage {
  const delta =
    Number(stage._id === destination) - Number(stage._id === source);
  const code = currencyCode || null;
  const amounts = stage.currencyTotals ? [...stage.currencyTotals] : (stage.revenue ? [{ currencyCode: null, amount: stage.revenue }] : []);
  const match = amounts.findIndex((bucket) => bucket.currencyCode === code);
  if (delta && match === -1) amounts.push({ currencyCode: code, amount: delta * revenue });
  else if (delta) amounts[match] = { currencyCode: code, amount: amounts[match].amount + delta * revenue };
  return {
    ...stage,
    count: stage.count + delta,
    revenue: stage.revenue + (code ? 0 : delta * revenue),
    ...(stage.currencyTotals || code ? { currencyTotals: amounts.filter((bucket) => bucket.amount !== 0) } : {}),
  };
}
