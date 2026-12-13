import type { Types } from 'mongoose';
import { CrmStatus, CrmType } from './schemas/crm-lead.schema';
import type { CrmStage } from './schemas/crm-stage.schema';
import type { ModelSearchOptions } from '../common/model-query';

export type CrmId = string | Types.ObjectId;
export const activeRecord = { active: { $ne: false } };
export const crmSearchFields = [
  'name',
  'contactName',
  'companyName',
  'email',
  'phone',
  'source',
];
export const wonStageFilter = {
  $or: [{ isWon: true }, { isWon: { $exists: false }, seedKey: '5' }],
};
export const openStageFilter = { $nor: [wonStageFilter] };
export const isWonStage = (stage: Pick<CrmStage, 'isWon' | 'seedKey'>) =>
  stage.isWon ?? stage.seedKey === '5';
export const stageApplicability = (salesTeamId?: CrmId | null) => ({
  $or: [
    { salesTeamIds: { $exists: false } },
    { salesTeamIds: { $size: 0 } },
    ...(salesTeamId ? [{ salesTeamIds: salesTeamId }] : []),
  ],
});

// Explicit status filters can include lost deals. Both views use this default.
export const defaultRecordFilter = (options: ModelSearchOptions) => ({
  ...activeRecord,
  ...(options.domain?.some(([field]) => field === 'status')
    ? {}
    : { $nor: [{ type: CrmType.Opportunity, status: CrmStatus.Lost }] }),
});

export const defaultStageState = (
  stage: Pick<CrmStage, 'probability' | 'isWon' | 'seedKey'>,
  now: Date,
) =>
  isWonStage(stage)
    ? {
        status: CrmStatus.Won,
        probability: 100,
        wonAt: now,
        lostAt: null,
        dateClosed: now,
        lostReasonId: null,
        lostReason: '',
      }
    : {
        status: CrmStatus.Open,
        probability: Math.min(stage.probability ?? 0, 99),
        wonAt: null,
        lostAt: null,
        dateClosed: null,
        lostReasonId: null,
        lostReason: '',
      };

export interface CurrencyTotal {
  currencyCode: string | null;
  amount: number;
}

export interface StageTotals {
  count: number;
  /** Compatibility for existing clients: this is the currency-neutral bucket only. */
  revenue: number;
  currencyTotals: CurrencyTotal[];
}

export const emptyTotals = (): StageTotals => ({
  count: 0,
  revenue: 0,
  currencyTotals: [],
});
export function addCurrencyAmount(
  totals: StageTotals,
  currencyCode: string | null,
  amount: number,
) {
  const bucket = totals.currencyTotals.find(
    (entry) => entry.currencyCode === currencyCode,
  );
  if (bucket) bucket.amount += amount;
  else totals.currencyTotals.push({ currencyCode, amount });
  if (!currencyCode) totals.revenue += amount;
}
