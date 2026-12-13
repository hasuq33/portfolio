import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { CommunicationGateway } from '../communication/communication.gateway';
import { WorkConfiguration } from '../projects/work-configuration.service';
import {
  WorkScope,
  allMembers,
  denied,
  missing,
} from '../projects/work.policy';
import type { Task } from '../projects/work.schemas';
import {
  choice,
  date,
  dueDay,
  eq,
  id,
  includesId,
  input,
  invalid,
  numberField,
  paging,
  regex,
  stale,
  textBody,
  version,
  type Input,
} from '../projects/work.validation';
import { HrPolicy, timeModels, type TimeKey } from './hr.policy';
import type { Timesheet, Employee } from './hr.schemas';

const fields = ['date', 'description', 'durationMinutes'];
function values(d: Input, old?: Timesheet) {
  const get = (field: keyof Timesheet) =>
    field in d ? d[field] : old?.[field];
  const durationMinutes = numberField(
    get('durationMinutes'),
    'durationMinutes',
    1440,
  );
  if (!durationMinutes)
    invalid('durationMinutes', 'Enter a duration from 00:01 to 24:00.');
  return {
    durationMinutes,
    date: date(get('date'), 'date'),
    description: textBody(get('description'), 'description', 2000),
  };
}
function dates(d: Input, today: string) {
  const period = choice(d.period ?? 'all', 'period', [
    'all',
    'today',
    'week',
    'month',
    'custom',
  ]);
  if (period === 'all') return {};
  if (period === 'today') return { date: today };
  let from: string | undefined, to: string | undefined;
  if (period === 'week') {
    const monday = dueDay(
      today,
      -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7),
      'days',
    );
    from = monday;
    to = dueDay(monday, 6, 'days');
  } else if (period === 'month') {
    from = today.slice(0, 8) + '01';
    to = dueDay(dueDay(from, 1, 'months'), -1, 'days');
  } else {
    if (d.from) from = date(d.from, 'from');
    if (d.to) to = date(d.to, 'to');
    if (from && to && from > to)
      invalid('to', 'End date cannot precede start date.');
  }
  return { date: { ...(from && { $gte: from }), ...(to && { $lte: to }) } };
}
const ownFilter = (e: Employee) => ({
  employeeId: e._id,
  companyId: e.companyId,
  voidedAt: null,
});
@Injectable()
export class TimesheetsService {
  constructor(
    private readonly hr: HrPolicy,
    private readonly locks: WorkConfiguration,
    private readonly live: CommunicationGateway,
  ) {}
  private get entries() {
    return this.hr.entries;
  }
  private async total(filter: Input) {
    const rows = await this.entries.aggregate<{ minutes: number }>([
      { $match: filter },
      { $group: { _id: null, minutes: { $sum: '$durationMinutes' } } },
    ]);
    return rows[0]?.minutes ?? 0;
  }
  async budget(s: WorkScope, model: string, ref: string) {
    const resModel = choice(model, 'model', timeModels);
    if (resModel === 'EmployeeTime')
      return {
        minutes: await this.total(ownFilter(await this.hr.history(s, ref))),
      };
    const { filter, t, manager } = await this.hr.target(s, {
      resModel,
      resId: ref,
    });
    const minutes = await this.total(filter);
    return {
      minutes,
      managed: manager,
      enabled: !!t.project.allowTimesheets,
      estimatedMinutes: Math.round((t.record.estimatedHours || 0) * 60),
    };
  }
  private async eligible(s: WorkScope, e: Employee, onlyCheck = false) {
    if (
      !eq(e.userId, s.user._id) ||
      !e.active ||
      !s.can(e.companyId, 'timesheets', 'create') ||
      !s.can(e.companyId, 'timesheets')
    )
      return [];
    const projects = (await this.hr.work.visibleProjects(s, true)).filter(
      (p) =>
        eq(p.companyId, e.companyId) &&
        p.allowTimesheets &&
        p.active &&
        includesId(allMembers(p), s.user._id),
    );
    const tasks = await this.hr.work.tasks
      .find({
        companyId: e.companyId,
        projectId: { $in: projects.map((p) => p._id) },
        active: true,
        assigneeIds: s.user._id,
      })
      .select('projectId name')
      .sort({ name: 1 })
      .limit(onlyCheck ? 1 : 0)
      .lean();
    const names = new Map(projects.map((p) => [String(p._id), p.name]));
    return tasks.map((t) => ({
      _id: t._id,
      name: t.name,
      projectId: t.projectId,
      projectName: names.get(String(t.projectId)),
    }));
  }
  async options(s: WorkScope, ref: string) {
    return this.eligible(s, await this.hr.history(s, ref));
  }
  private async notify(entry: Timesheet) {
    const keys: TimeKey[] = [
      { resModel: 'EmployeeTime', resId: String(entry.employeeId) },
      { resModel: 'ProjectTime', resId: String(entry.projectId) },
      { resModel: 'TaskTime', resId: String(entry.taskId) },
    ];
    await Promise.all(
      keys.map((key) =>
        this.live.publish(
          key,
          'timesheets.updated',
          undefined,
          undefined,
          String(entry.employeeId),
        ),
      ),
    );
  }

  async save(s: WorkScope, raw: unknown, ref?: string) {
    const d = input(raw, [
      ...fields,
      ...(ref ? ['version', 'void'] : ['taskId', 'requestId']),
    ]);
    const removing = 'void' in d;
    if (removing && (d.void !== true || Object.keys(d).length !== 2))
      invalid('void', 'Void an entry separately.');
    const existing = async () => {
      const old = await this.entries
        .findOne({
          _id: id(ref),
          createdBy: s.user._id,
          companyId: { $in: s.companies },
          voidedAt: null,
        })
        .lean<Timesheet>();
      if (!old) throw missing();
      return old;
    };
    const taskId = ref ? (await existing()).taskId : id(d.taskId, 'taskId');
    const c = (await this.hr.work.resolve('ProjectTask', taskId, s)).project
      .companyId;
    const result = await this.locks.locked(c, async () => {
      const t = await this.hr.work.resolve('ProjectTask', taskId, s);
      const employee = await this.hr.linked(s, c);
      if (
        !employee ||
        !this.hr.canLog(
          s,
          employee,
          t,
          removing ? 'delete' : ref ? 'write' : 'create',
        )
      )
        throw denied();
      const old = ref ? await existing() : undefined;
      const actor = s.user._id;
      if (old) {
        if (
          !eq(old.employeeId, employee._id) ||
          !eq(old.projectId, t.project._id) ||
          !eq(old.companyId, c) ||
          !eq(old.taskId, taskId)
        )
          throw denied();
        version(d, old);
        const patch = removing
          ? { voidedAt: new Date(), voidedBy: actor }
          : values(d, old);
        const entry = await this.entries
          .findOneAndUpdate(
            { _id: old._id, version: old.version, voidedAt: null },
            { $set: { ...patch, updatedBy: actor }, $inc: { version: 1 } },
            { new: true, runValidators: true },
          )
          .lean<Timesheet>();
        if (!entry) throw stale();
        await this.hr.audit(
          s,
          employee,
          removing ? 'time voided' : 'time updated',
          values({}, old),
          patch,
          old._id,
        );
        return { entry, changed: true };
      }
      const data = values(d);
      if (typeof d.requestId !== 'string' || !isUUID(d.requestId, 4))
        invalid('requestId', 'Supply a unique request identifier.');
      const prior = await this.entries
        .findOne({ createdBy: actor, requestId: d.requestId })
        .lean<Timesheet>();
      if (prior) {
        if (
          prior.voidedAt ||
          !eq(prior.taskId, taskId) ||
          !eq(prior.employeeId, employee._id) ||
          prior.date !== data.date ||
          prior.durationMinutes !== data.durationMinutes ||
          prior.description !== data.description
        )
          throw stale();
        return { entry: prior, changed: false };
      }
      const entry = (
        await this.entries.create({
          ...data,
          employeeId: employee._id,
          companyId: c,
          projectId: t.project._id,
          taskId,
          createdBy: actor,
          updatedBy: actor,
          requestId: d.requestId,
        })
      ).toObject();
      await this.hr.audit(
        s,
        employee,
        'time logged',
        undefined,
        data,
        entry._id,
      );
      return { entry, changed: true };
    });
    if (result.changed) await this.notify(result.entry);
    return { _id: result.entry._id, version: result.entry.version };
  }

  async search(s: WorkScope, raw: unknown) {
    const d = input(raw, [
      'taskId',
      'employeeId',
      'offset',
      'limit',
      'q',
      'period',
      'from',
      'to',
      'order',
      'groupBy',
    ]);
    if (!!d.taskId === !!d.employeeId)
      invalid('employeeId', 'Select one employee or task.');
    const { offset, limit } = paging(d);
    const order = choice(d.order ?? 'newest', 'order', [
      'newest',
      'oldest',
      'longest',
      'shortest',
      'description',
    ]);
    const group = d.groupBy
      ? choice(d.groupBy, 'groupBy', ['projectId', 'taskId', 'date'])
      : undefined;
    const target = d.taskId
      ? await this.hr.target(s, {
          resModel: 'TaskTime',
          resId: String(id(d.taskId)),
        })
      : null;
    const e = target ? target.employee : await this.hr.history(s, d.employeeId);
    const empty = {
      records: [],
      total: 0,
      minutes: 0,
      today: s.day,
      canCreate: false,
      employeeName: '',
    };
    if (!e) return empty;
    const filter: Input = {
      ...ownFilter(e),
      ...(target && {
        projectId: target.t.project._id,
        taskId: target.t.task!._id,
      }),
      ...dates(d, s.day),
    };
    const projects = (await this.hr.work.visibleProjects(s, true)).filter((p) =>
      eq(p.companyId, e.companyId),
    );
    const projectMap = new Map(projects.map((p) => [String(p._id), p]));

    const visible = {
      companyId: e.companyId,
      projectId: { $in: projects.map((p) => p._id) },
    };
    if (d.q) {
      const search = regex(d.q);
      filter.$or = [
        { description: search },
        { date: search },
        {
          projectId: {
            $in: projects.filter((p) => search.test(p.name)).map((p) => p._id),
          },
        },
        {
          taskId: {
            $in: await this.hr.work.tasks.distinct('_id', {
              ...visible,
              name: search,
            }),
          },
        },
      ];
    }
    const sort: Record<string, 1 | -1> = {};
    if (group) sort[group] = group === 'date' && order !== 'oldest' ? -1 : 1;
    if (order === 'description') sort.description = 1;
    if (order === 'longest' || order === 'shortest')
      sort.durationMinutes = order === 'longest' ? -1 : 1;
    sort.date ??= order === 'oldest' ? 1 : -1;
    sort._id = -1;
    const [rows, total, minutes, canCreate] = await Promise.all([
      this.entries
        .find(filter)
        .sort(sort)
        .skip(offset)
        .limit(limit)
        .lean<Timesheet[]>(),
      this.entries.countDocuments(filter),
      this.total(filter),
      target
        ? this.hr.canLog(s, e, target.t, 'create')
        : this.eligible(s, e, true).then((options) => !!options.length),
    ]);
    const tasks = await this.hr.work.tasks
      .find({ ...visible, _id: { $in: rows.map((row) => row.taskId) } })
      .select('name active assigneeIds companyId projectId')
      .lean<Task[]>();
    const taskMap = new Map(tasks.map((t) => [String(t._id), t]));
    const records = rows.map((r) => {
      const project = projectMap.get(String(r.projectId)),
        task = taskMap.get(String(r.taskId));
      const t =
        project && task && eq(task.projectId, project._id)
          ? {
              project,
              task,
              scope: s,
              record: task,
              permissions: s.rights(project, task),
            }
          : null;
      const own = eq(r.createdBy, s.user._id);
      return {
        _id: r._id,
        version: r.version,
        date: r.date,
        description: r.description,
        durationMinutes: r.durationMinutes,
        projectName: project?.name ?? 'Restricted project',
        taskName: t?.task.name ?? 'Restricted task',
        projectId: project?._id,
        taskId: t?.task._id,
        canEdit: !!t && own && this.hr.canLog(s, e, t, 'write'),
        canVoid: !!t && own && this.hr.canLog(s, e, t, 'delete'),
      };
    });
    return {
      records,
      total,
      minutes,
      employeeName: e.name,
      canCreate,
      today: s.day,
    };
  }
}
