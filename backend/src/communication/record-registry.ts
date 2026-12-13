import { Injectable } from '@nestjs/common';
import type { Types } from 'mongoose';
import { CrmService } from '../crm/crm.service';
import { CrmType } from '../crm/schemas/crm-lead.schema';
import { HrPolicy } from '../hr/hr.policy';
import {
  WorkPolicy,
  type Actor,
  type WorkScope,
  missing,
} from '../projects/work.policy';
import { choice, id, ids, input } from '../projects/work.validation';
import {
  threadModels,
  type ThreadModel,
  type ActivityModel,
} from './communication.schemas';

export type RecordKey = { resModel: ThreadModel; resId: string };
export function recordKey(model: unknown, ref: unknown): RecordKey {
  return {
    resModel: choice(model, 'model', threadModels),
    resId: id(ref).toHexString(),
  };
}
export const roomId = (key: { resModel: string; resId: string }) =>
  key.resModel + ':' + key.resId;
export interface ThreadRecord {
  key: RecordKey;
  scope: WorkScope;
  activityModel: ActivityModel;
  filter: {
    companyId: Types.ObjectId;
    resId: Types.ObjectId;
    resModel: ThreadModel;
  };
  permissions: {
    comment: boolean;
    schedule: boolean;
    manageThread: boolean;
    email: boolean;
  };
  participants: (options?: {
    ids?: Types.ObjectId[];
    responsible?: boolean;
  }) => Promise<{ _id: Types.ObjectId; name?: string; login?: string }[]>;
}
@Injectable()
export class RecordRegistry {
  constructor(
    readonly policy: WorkPolicy,
    private readonly crm: CrmService,
    private readonly hr: HrPolicy,
  ) {}
  async activityTargets(
    user: Actor,
    model: string,
    company: string | undefined,
    raw: unknown,
  ) {
    const resModel = choice(model, 'model', threadModels);
    const refs = ids(input(raw, ['ids']).ids, 'ids', 100);
    const scope =
      resModel === 'Employee'
        ? await this.hr.scope(user, company)
        : await this.policy.scope(user, company);
    const companyId = id(company, 'companyId');
    if (resModel === 'Employee') {
      const employees = await this.hr.employees
        .find({ ...this.hr.visibility(scope), _id: { $in: refs } })
        .select('companyId userId active')
        .lean();
      const records = employees.map((e) => ({
        _id: e._id,
        canSchedule: this.hr.rights(scope, e).write,
      }));
      return { companyId, resModel, day: scope.day, records };
    }
    if (resModel === 'CrmLead') {
      const targets = await this.crm.activityTargets(
        { user, companyId: String(companyId) },
        refs,
      );
      return { ...targets, resModel, day: scope.day };
    }
    const projects = await this.policy.visibleProjects(
      scope,
      resModel === 'ProjectTask',
    );
    const byId = new Map(projects.map((p) => [String(p._id), p]));
    const records =
      resModel === 'Project'
        ? projects
            .filter((p) => refs.some((ref) => ref.equals(p._id)))
            .map((p) => ({ _id: p._id, canSchedule: scope.rights(p).schedule }))
        : (
            await this.policy.tasks
              .find({
                companyId,
                _id: { $in: refs },
                projectId: { $in: projects.map((p) => p._id) },
              })
              .select('projectId companyId active assigneeIds completedAt')
              .lean()
          ).map((task) => ({
            _id: task._id,
            canSchedule: scope.rights(byId.get(String(task.projectId))!, task)
              .schedule,
          }));
    return { companyId, resModel, day: scope.day, records };
  }
  async resolve(user: Actor, key: RecordKey): Promise<ThreadRecord> {
    if (key.resModel === 'Employee') {
      const scope = await this.hr.scope(user);
      const employee = await this.hr.employee(scope, key.resId);
      const { write, manage } = this.hr.rights(scope, employee);
      const { companyId, _id: resId } = employee;
      return {
        key,
        scope,
        activityModel: key.resModel,
        filter: { companyId, resId, resModel: key.resModel },
        permissions: {
          comment: write,
          schedule: write,
          manageThread: write && manage,
          email: write && manage && scope.can(companyId, 'hr_email', 'create'),
        },
        participants: (options) =>
          this.hr.communicationParticipants(employee, options),
      };
    }
    const scope = await this.policy.scope(user);
    if (key.resModel === 'CrmLead') {
      const deal = await this.crm.read('CrmLead', key.resId, { user });
      if (
        !scope.can(deal.companyId, 'leads') ||
        !('_access' in deal) ||
        (deal.type !== CrmType.Lead && deal.type !== CrmType.Opportunity)
      )
        throw missing();
      const write =
        deal.active !== false &&
        deal._access.write &&
        scope.can(deal.companyId, 'leads', 'write');
      return {
        key,
        scope,
        activityModel:
          deal.type === CrmType.Opportunity ? 'CrmOpportunity' : 'CrmLead',
        filter: {
          companyId: deal.companyId,
          resId: deal._id,
          resModel: key.resModel,
        },
        permissions: {
          comment: write,
          schedule: write,
          manageThread: write && 'canAssign' in deal && deal.canAssign === true,
          email: write && scope.can(deal.companyId, 'crm_email', 'create'),
        },
        participants: (options) =>
          this.crm.communicationParticipants(deal, options),
      };
    }
    const record = await this.policy.resolve(key.resModel, key.resId, scope);
    return {
      key,
      scope,
      activityModel: key.resModel,
      permissions: record.permissions,
      participants: (options) =>
        this.policy.members(record.project.companyId, {
          project: record.project,
          task: Boolean(record.task),
          ...options,
        }),
      filter: {
        companyId: record.project.companyId,
        resId: record.record._id,
        resModel: key.resModel,
      },
    };
  }
}
