import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  WorkPolicy,
  WorkScope,
  type Actor,
  type Resolved,
  allMembers,
  denied,
  missing,
} from '../projects/work.policy';
import { eq, id, includesId } from '../projects/work.validation';
import type { Group } from '../schemas/groups.schema';
import type { User } from '../schemas/user.schema';
import type { Employee, Timesheet } from './hr.schemas';

export const timeModels = ['EmployeeTime', 'TaskTime', 'ProjectTime'] as const;
export type TimeModel = (typeof timeModels)[number];
export type TimeKey = { resModel: TimeModel; resId: string };

@Injectable()
export class HrPolicy {
  constructor(readonly work: WorkPolicy) {}
  get db() {
    return this.work.db;
  }
  get employees() {
    return this.db.model<Employee>('Employee');
  }
  get entries() {
    return this.db.model<Timesheet>('Timesheet');
  }
  scope(user: Actor, company?: string) {
    return this.work.scope(user, company, true);
  }
  async audit(
    s: WorkScope,
    e: Employee,
    action: string,
    before?: object,
    after?: object,
    timesheetId?: Types.ObjectId,
  ) {
    await this.db.model('EmployeeAudit').create({
      companyId: e.companyId,
      employeeId: e._id,
      actorId: s.user._id,
      action,
      before,
      after,
      timesheetId,
    });
  }
  visibility(s: WorkScope) {
    return {
      companyId: { $in: s.companies },
      $or: [{ companyId: { $in: s.ids('hr_admin') } }, { userId: s.user._id }],
    };
  }
  companyRights(s: WorkScope, c: Types.ObjectId) {
    const admin = s.can(c, 'hr_admin');
    const manage = admin && s.can(c, 'hr_admin', 'write');
    return {
      admin,
      manage,
      create: admin && s.can(c, 'hr_admin', 'create'),
      archive: admin && s.can(c, 'hr_admin', 'delete'),
      accounts: manage && s.can(c, 'hr_accounts'),
      grant: manage && s.can(c, 'hr_accounts', 'create'),
      link: manage && s.can(c, 'hr_accounts', 'write'),
      internal: manage && s.can(c, 'hr_internal', 'create'),
      revoke: manage && s.can(c, 'hr_accounts', 'delete'),
      viewUser: admin && s.can(c, 'users'),
    };
  }
  rights(s: WorkScope, e: Pick<Employee, 'companyId' | 'userId' | 'active'>) {
    const rights = this.companyRights(s, e.companyId);
    const self = eq(e.userId, s.user._id);
    return {
      ...rights,
      self,
      write: e.active && (rights.manage || self),
      timesheets: rights.admin || (self && s.can(e.companyId, 'timesheets')),
    };
  }
  async communicationParticipants(
    { companyId, userId }: Employee,
    options: { ids?: Types.ObjectId[]; responsible?: boolean } = {},
  ) {
    // A user can hold Read and Write through separate company grants.
    const groups = await this.db
      .model<Group>('Group')
      .find({
        active: true,
        companyIds: companyId,
        'modelAccess.model': 'hr_admin',
      })
      .select('modelAccess')
      .lean();
    const grant = (permission: 'read' | 'write') => ({
      groupIds: {
        $in: groups
          .filter((g) =>
            g.modelAccess.some((m) => m.model === 'hr_admin' && m[permission]),
          )
          .map((g) => g._id),
      },
    });
    const hr = {
      $and: [grant('read'), ...(options.responsible ? [grant('write')] : [])],
    };
    return this.db
      .model<User>('User')
      .find({
        status: 'active',
        accountType: { $ne: 'portal' },
        ...(options.ids && { _id: { $in: options.ids } }),
        $and: [
          { $or: [{ companyIds: companyId }, { allowedToAllCompanies: true }] },
          { $or: [hr, ...(userId ? [{ _id: userId }] : [])] },
        ],
      })
      .select('name login')
      .sort({ name: 1, _id: 1 })
      .lean();
  }
  async employee(s: WorkScope, ref: unknown) {
    const e = await this.employees
      .findOne({ _id: id(ref), ...this.visibility(s) })
      .lean<Employee>();
    if (!e) throw missing();
    return e;
  }
  async history(s: WorkScope, ref: unknown) {
    const e = await this.employee(s, ref);
    if (!this.rights(s, e).timesheets) throw denied();
    return e;
  }
  async linked(s: WorkScope, c: Types.ObjectId) {
    if (!s.can(c, 'timesheets')) return null;
    return this.employees
      .findOne({ companyId: c, userId: s.user._id })
      .lean<Employee>();
  }
  canLog(
    s: WorkScope,
    e: Employee,
    t: Resolved,
    permission: 'create' | 'write' | 'delete',
  ) {
    const { project: p, task } = t,
      c = p.companyId;
    return !!(
      task &&
      p.active &&
      task.active &&
      p.allowTimesheets &&
      e.active &&
      eq(e.userId, s.user._id) &&
      eq(e.companyId, c) &&
      eq(task.companyId, c) &&
      eq(task.projectId, p._id) &&
      s.can(c, 'timesheets') &&
      s.can(c, 'timesheets', permission) &&
      includesId(allMembers(p), s.user._id) &&
      includesId(task.assigneeIds, s.user._id)
    );
  }
  async target(s: WorkScope, key: TimeKey) {
    const kind = key.resModel === 'TaskTime' ? 'ProjectTask' : 'Project';
    const t = await this.work.resolve(kind, key.resId, s);
    const c = t.project.companyId;
    if (!s.can(c, 'timesheets') || !s.can(c, 'project_tasks')) throw denied();
    const manager = s.manages(t.project);
    const employee = await this.linked(s, c);
    if (!manager && !employee) throw denied();
    const filter = {
      companyId: c,
      projectId: t.project._id,
      ...(t.task && { taskId: t.task._id }),
      voidedAt: null,
      ...(!manager && { employeeId: employee!._id }),
    };
    return { t, employee, manager, filter };
  }
  async authorize(user: Actor, key: TimeKey, changedEmployee?: string) {
    const s = await this.scope(user);
    if (key.resModel === 'EmployeeTime') {
      await this.history(s, key.resId);
      return true;
    }
    const { employee, manager } = await this.target(s, key);
    return !changedEmployee || manager || eq(employee?._id, changedEmployee);
  }
}
