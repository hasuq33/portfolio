import { Injectable } from '@nestjs/common';
import { CrmStatus, CrmType } from '../crm/schemas/crm-lead.schema';
import { Types } from 'mongoose';
import { CrmService } from '../crm/crm.service';
import { ThreadService } from '../communication/thread.service';
import { CommunicationGateway } from '../communication/communication.gateway';
import { recordKey } from '../communication/record-registry';
import {
  WorkPolicy,
  WorkScope,
  denied,
  missing,
  allMembers,
  type Resolved,
} from './work.policy';
import { WorkConfiguration } from './work-configuration.service';
import {
  type WorkKind,
  type Project,
  type Task,
  type WorkRecord,
} from './work.schemas';
import {
  bool,
  choice,
  color,
  date,
  description,
  eq,
  id,
  ids,
  includesId,
  input,
  invalid,
  numberField,
  stale,
  str,
  version,
  type Input,
} from './work.validation';

const common = [
  'name',
  'description',
  'stageId',
  'startDate',
  'deadline',
  'estimatedHours',
  'tagIds',
];
const projectFields = [
  'allowSubtasks',
  'allowTimesheets',
  'managerId',
  'memberIds',
  'visibility',
  'color',
  'customerName',
];
const taskFields = [
  'projectId',
  'parentTaskId',
  'assigneeIds',
  'priority',
  'isUrgent',
  'taskType',
];
const tracked = [
  'allowSubtasks',
  'allowTimesheets',
  'name',
  'stageId',
  'managerId',
  'memberIds',
  'assigneeIds',
  'projectId',
  'deadline',
  'startDate',
  'startedAt',
  'priority',
  'isUrgent',
  'completedAt',
  'active',
  'parentTaskId',
];
const code = (kind: WorkKind, ref: Types.ObjectId) =>
  (kind === 'Project' ? 'PRJ-' : 'TSK-') +
  ref.toHexString().slice(-10).toUpperCase();

@Injectable()
export class WorkService {
  constructor(
    private readonly policy: WorkPolicy,
    private readonly config: WorkConfiguration,
    private readonly thread: ThreadService,
    private readonly live: CommunicationGateway,
    private readonly crm: CrmService,
  ) {}
  private get db() {
    return this.policy.db;
  }
  private get favorites() {
    return this.db.model('WorkFavorite');
  }
  async read(s: WorkScope, kind: WorkKind, ref: unknown) {
    const resolved = await this.policy.resolve(kind, ref, s);
    return this.present(resolved);
  }
  private async present(t: Resolved) {
    const { record, project, task, scope, permissions } = t;
    const kind = task ? 'ProjectTask' : 'Project';
    const [favorite, stage] = await Promise.all([
      this.favorites.exists({
        userId: scope.user._id,
        resModel: kind,
        resId: record._id,
        companyId: record.companyId,
      }),
      this.config
        .model(task ? 'TaskStage' : 'ProjectStage')
        .findById(record.stageId)
        .select('name')
        .lean(),
    ]);
    let opportunityId: Types.ObjectId | undefined;
    if (!task && project.opportunityId) {
      const allowed = await this.crm
        .read('CrmLead', String(project.opportunityId), {
          user: scope.user,
          companyId: String(project.companyId),
        })
        .catch(() => null);
      if (allowed) opportunityId = project.opportunityId;
    }
    return {
      ...record,
      allowTimesheets: !!project.allowTimesheets,
      allowSubtasks: !!project.allowSubtasks,
      ...(task &&
        !project.allowSubtasks && {
          hasHistoricalSubtasks: !!(await this.policy.tasks.exists({
            companyId: project.companyId,
            projectId: project._id,
            parentTaskId: task._id,
            active: true,
          })),
        }),
      opportunityId,
      stageName: stage?.name,
      projectName: project.name,
      favorite: !!favorite,
      _access: permissions,
    };
  }
  async favorite(s: WorkScope, kind: WorkKind, ref: string, raw: unknown) {
    const { record } = await this.policy.resolve(kind, ref, s);
    const favorite = bool(input(raw, ['favorite']).favorite, 'favorite');
    const filter = {
      companyId: record.companyId,
      resModel: kind,
      resId: record._id,
      userId: s.user._id,
    };
    if (favorite)
      await this.favorites.updateOne(
        filter,
        { $setOnInsert: filter },
        { upsert: true },
      );
    else await this.favorites.deleteOne(filter);
    await this.live.publish(
      recordKey(kind, ref),
      'favorite.updated',
      undefined,
      String(s.user._id),
    );
    return { favorite };
  }
  private async base(c: Types.ObjectId, d: Input, old?: WorkRecord) {
    const data: Input = {};
    if (!old || 'name' in d) data.name = str(d.name, 'name');
    if ('description' in d) data.description = description(d.description);
    if ('estimatedHours' in d)
      data.estimatedHours = numberField(
        d.estimatedHours,
        'estimatedHours',
        1000000,
        false,
      );
    for (const field of ['startDate', 'deadline'] as const)
      if (field in d)
        data[field] =
          d[field] === null || d[field] === '' ? null : date(d[field], field);
    const start = 'startDate' in data ? data.startDate : old?.startDate;
    const end = 'deadline' in data ? data.deadline : old?.deadline;
    if (typeof start === 'string' && typeof end === 'string' && end < start)
      invalid('deadline', 'Deadline must be on or after the start date.');
    if ('tagIds' in d) {
      const values = ids(d.tagIds, 'tagIds', 50);
      if (
        values.length &&
        (await this.config.model('ProjectTag').countDocuments({
          _id: { $in: values },
          companyId: c,
          active: true,
        })) !== values.length
      )
        invalid('tagIds', 'Select active project tags from this company.');
      data.tagIds = values;
    }
    return data;
  }
  private async projectValues(
    s: WorkScope,
    c: Types.ObjectId,
    d: Input,
    old?: Project,
  ) {
    const values = await this.base(c, d, old);
    for (const field of ['allowTimesheets', 'allowSubtasks'] as const) {
      if (!(field in d)) continue;
      if (old && !s.rights(old).configure) throw denied();
      values[field] = bool(d[field], field);
    }
    if (
      !old &&
      !(
        s.can(c, 'projects', 'create') &&
        (s.admin(c) || s.can(c, 'project_manage'))
      )
    )
      throw denied();
    const manager =
      'managerId' in d
        ? id(d.managerId, 'managerId')
        : (old?.managerId ?? s.user._id);
    if (!s.admin(c) && !eq(manager, s.user._id)) throw denied();
    if (!old || 'managerId' in d) {
      await this.policy.checkRoster(c, [manager], 'managerId');
      values.managerId = manager;
    }
    const members =
      'memberIds' in d ? ids(d.memberIds, 'memberIds') : (old?.memberIds ?? []);
    if ('memberIds' in d) {
      await this.policy.checkRoster(c, members, 'memberIds');
      values.memberIds = members;
    }
    if (old && ('managerId' in d || 'memberIds' in d)) {
      const removed = allMembers(old).filter(
        (v) => !includesId([manager, ...members], v),
      );
      if (
        removed.length &&
        (await this.policy.tasks.exists({
          projectId: old._id,
          assigneeIds: { $in: removed },
          active: true,
          completedAt: null,
        }))
      )
        invalid('memberIds', 'Reassign active tasks before removing a member.');
    }
    if ('customerName' in d)
      values.customerName = str(d.customerName, 'customerName', 500, false);
    if ('visibility' in d)
      values.visibility = choice(d.visibility, 'visibility', [
        'members',
        'company',
      ]);
    if ('color' in d) values.color = color(d.color) ?? '';
    if (!old || 'stageId' in d)
      values.stageId = (
        await this.config.stage(s, c, undefined, d.stageId)
      )._id;
    return values;
  }
  private async parent(
    project: Project,
    ref: Types.ObjectId,
    parent: Types.ObjectId,
  ) {
    const visited = new Set([String(ref)]);
    let next: Types.ObjectId | null | undefined = parent;
    while (next) {
      if (visited.has(String(next)))
        invalid('parentTaskId', 'This would create a circular subtask link.');
      visited.add(String(next));
      if (visited.size > 100)
        invalid('parentTaskId', 'The task hierarchy is too deep.');
      const record: Pick<Task, 'parentTaskId'> | null = await this.policy.tasks
        .findOne({
          _id: next,
          companyId: project.companyId,
          projectId: project._id,
          active: true,
        })
        .select('parentTaskId')
        .lean<Task>();
      if (!record)
        invalid(
          'parentTaskId',
          'Select an active parent task in this project.',
        );
      next = record.parentTaskId;
    }
  }
  private async taskValues(
    s: WorkScope,
    p: Project,
    ref: Types.ObjectId,
    d: Input,
    old?: Task,
  ) {
    const c = p.companyId;
    const rights = s.rights(p, old);
    if (!p.active || (!old && !rights.createTask)) throw denied();
    const values = await this.base(c, d, old);
    const moving = !!old && !eq(old.projectId, p._id);
    if (moving) {
      if (!rights.manager || !rights.createTask) throw denied();
      if (
        await this.db.model('Timesheet').exists({ taskId: ref, voidedAt: null })
      )
        invalid('projectId', 'A task with time logged cannot change projects.');
      if (await this.policy.tasks.exists({ parentTaskId: ref }))
        invalid('projectId', 'Move or detach this task’s subtasks first.');
    }
    if (!old || moving) values.projectId = p._id;
    if ('assigneeIds' in d || moving || !old) {
      const assignees = ids(
        d.assigneeIds ?? old?.assigneeIds ?? [],
        'assigneeIds',
        50,
      );
      if (
        !rights.manager &&
        (old || assignees.some((person) => !person.equals(s.user._id)))
      )
        throw denied();
      await this.policy.checkRoster(c, assignees, 'assigneeIds', p);
      values.assigneeIds = assignees;
    }
    if ('parentTaskId' in d || moving) {
      const parent = 'parentTaskId' in d ? d.parentTaskId : old?.parentTaskId;
      const parentId = parent == null ? null : id(parent, 'parentTaskId');
      if (
        !p.allowSubtasks &&
        (parentId || old?.parentTaskId) &&
        !eq(parentId, old?.parentTaskId)
      )
        invalid('parentTaskId', 'Subtasks are disabled for this project.');
      if (parentId) await this.parent(p, ref, parentId);
      values.parentTaskId = parentId;
    }
    if (!old || moving || 'stageId' in d) {
      const stage = await this.config.stage(s, c, p, d.stageId);
      values.stageId = stage._id;
      values.completedAt = stage.isDone
        ? (old?.completedAt ?? new Date())
        : null;
    }
    if (!old || moving || !eq(values.stageId ?? old.stageId, old.stageId))
      values.sequence = await this.rank(
        p,
        values.stageId as Types.ObjectId,
        ref,
      );
    if ('priority' in d)
      values.priority = numberField(d.priority, 'priority', 3);
    if ('isUrgent' in d) values.isUrgent = bool(d.isUrgent, 'isUrgent');
    if ('taskType' in d)
      values.taskType = choice(d.taskType, 'taskType', [
        'task',
        'bug',
        'feature',
        'research',
        'review',
      ]);
    return values;
  }
  async create(
    s: WorkScope,
    kind: WorkKind,
    raw: unknown,
    opportunityId?: Types.ObjectId,
  ) {
    const d = input(raw, [
      ...common,
      'companyId',
      ...(kind === 'Project' ? projectFields : taskFields),
    ]);
    const c = id(d.companyId, 'companyId');
    if (!s.can(c, 'projects')) throw denied();
    return this.config.locked(c, async () => {
      if (opportunityId) {
        const existing = await this.policy.projects
          .findOne({ opportunityId })
          .select('_id')
          .lean();
        if (existing) return this.read(s, 'Project', existing._id);
      }
      const ref = new Types.ObjectId();
      await this.config.defaults(s, c);
      const p =
        kind === 'ProjectTask'
          ? await this.policy.project(s, d.projectId)
          : undefined;
      if (p && !eq(p.companyId, c))
        invalid('projectId', 'Choose a project from this company.');
      const values = p
        ? await this.taskValues(s, p, ref, d)
        : await this.projectValues(s, c, d);
      await this.db.model(kind).create({
        ...values,
        _id: ref,
        reference: code(kind, ref),
        companyId: c,
        createdBy: s.user._id,
        ...(opportunityId ? { opportunityId } : {}),
      });
      await this.thread.system(
        kind,
        ref,
        c,
        s.user,
        (p ? 'Task' : 'Project') + ' created',
        [],
        0,
      );
      if (p)
        await this.live.publish(recordKey('Project', p._id), 'tasks.updated');
      return this.read(s, kind, ref);
    });
  }
  private async persist(t: Resolved, values: Input, label = 'Record updated') {
    const { record, scope: s, task } = t;
    const kind = task ? 'ProjectTask' : 'Project';
    const before = record as unknown as Input;
    const changes = tracked
      .filter(
        (k) =>
          k in values &&
          JSON.stringify(values[k] ?? null) !==
            JSON.stringify(before[k] ?? null),
      )
      .map((field) => ({
        field,
        before: before[field] ?? null,
        after: values[field] ?? null,
      }));
    const saved = await this.db
      .model(kind)
      .findOneAndUpdate(
        {
          _id: record._id,
          companyId: record.companyId,
          version: record.version,
        },
        { $set: values, $inc: { version: 1 } },
        { new: true, runValidators: true },
      )
      .lean<WorkRecord>();
    if (!saved) throw stale();
    if (changes.length)
      await this.thread.system(
        kind,
        record._id,
        record.companyId,
        s.user,
        label,
        changes,
        saved.version,
      );
    else
      await this.live.publish(
        recordKey(kind, record._id),
        'record.updated',
        saved.version,
      );
    if (task) {
      await this.live.publish(
        recordKey('Project', task.projectId),
        'tasks.updated',
      );
      if (values.projectId && !eq(values.projectId, task.projectId))
        await this.live.publish(
          recordKey('Project', values.projectId),
          'tasks.updated',
        );
    }
    if (
      !task &&
      ('memberIds' in values ||
        'allowSubtasks' in values ||
        'allowTimesheets' in values ||
        'managerId' in values ||
        'visibility' in values ||
        'active' in values)
    ) {
      await this.live.recheckProject(record._id);
    }
    return this.read(s, kind, record._id);
  }
  async update(s: WorkScope, kind: WorkKind, ref: string, raw: unknown) {
    const d = input(raw, [
      ...common,
      'version',
      'active',
      ...(kind === 'Project' ? projectFields : taskFields),
    ]);
    const initial = await this.policy.resolve(kind, ref, s);
    return this.config.locked(initial.project.companyId, async () => {
      const t = await this.policy.resolve(kind, ref, s);
      version(d, t.record);
      if ('active' in d) {
        if (
          !t.permissions.archive ||
          Object.keys(d).some((k) => !['active', 'version'].includes(k))
        )
          throw denied();
        const active = bool(d.active, 'active');
        if (t.task && active) {
          await this.policy.checkRoster(
            t.project.companyId,
            t.task.assigneeIds,
            'assigneeIds',
            t.project,
          );
          if (t.task.parentTaskId)
            await this.parent(t.project, t.task._id, t.task.parentTaskId);
        }
        return this.persist(
          t,
          { active },
          active ? 'Record restored' : 'Record archived',
        );
      }
      if (!t.permissions.write) throw denied();
      if (!t.task)
        return this.persist(
          t,
          await this.projectValues(s, t.project.companyId, d, t.project),
        );
      if (
        !t.permissions.manager &&
        ('projectId' in d || 'assigneeIds' in d || 'parentTaskId' in d)
      )
        throw denied();
      const project =
        'projectId' in d
          ? await this.policy.project(s, d.projectId)
          : t.project;
      if (!eq(project.companyId, t.project.companyId))
        invalid('projectId', 'Tasks cannot be moved across companies.');
      return this.persist(
        t,
        await this.taskValues(s, project, t.task._id, d, t.task),
      );
    });
  }
  private async rank(
    p: Project,
    stageId: Types.ObjectId,
    ref: Types.ObjectId,
    beforeId?: Types.ObjectId,
  ) {
    const where = {
      projectId: p._id,
      stageId,
      active: true,
      _id: { $ne: ref },
    };
    const before = beforeId
      ? await this.policy.tasks
          .findOne({ ...where, _id: { $eq: beforeId, $ne: ref } })
          .select('sequence')
          .lean()
      : null;
    if (beforeId && !before) throw stale();
    const previous = await this.policy.tasks
      .findOne({
        ...where,
        ...(before ? { sequence: { $lt: before.sequence } } : {}),
      })
      .sort({ sequence: -1 })
      .select('sequence')
      .lean();
    if (!before) return (previous?.sequence ?? 0) + 1024;
    if (!previous) return before.sequence - 1024;
    const midpoint = (before.sequence + previous.sequence) / 2;
    if (midpoint !== before.sequence && midpoint !== previous.sequence)
      return midpoint;
    // Only needed after repeated insertions in the same floating-point gap.
    const ordered = await this.policy.tasks
      .find(where)
      .select('_id')
      .sort({ sequence: 1, _id: 1 })
      .lean();
    await this.policy.tasks.bulkWrite(
      ordered.map((item, index) => ({
        updateOne: {
          filter: { _id: item._id },
          update: { $set: { sequence: (index + 1) * 1024 } },
          timestamps: false,
        },
      })),
    );
    return (ordered.findIndex((item) => eq(item._id, beforeId)) + 0.5) * 1024;
  }
  async action(s: WorkScope, ref: string, raw: unknown) {
    const d = input(raw, ['action', 'version', 'stageId', 'beforeId']);
    const action = choice(d.action, 'action', [
      'assign',
      'start',
      'done',
      'move',
    ]);
    const initial = await this.policy.resolve('ProjectTask', ref, s);
    return this.config.locked(initial.project.companyId, async () => {
      const t = await this.policy.resolve('ProjectTask', ref, s);
      const { project: p, task, permissions: a } = t;
      if (!task) throw missing();
      version(d, task);
      const values: Input = {};
      if (action === 'assign' || action === 'start') {
        if (!(action === 'assign' ? a.self : a.start)) throw denied();
        if (!task.assigneeIds.length) values.assigneeIds = [s.user._id];
        if (action === 'start' && !task.startedAt)
          values.startedAt = new Date();
      }
      if (action !== 'assign') {
        if ((action === 'move' && !a.write) || (action === 'done' && !a.done))
          throw denied();
        const stage = await this.config.stage(
          s,
          p.companyId,
          p,
          action === 'move' ? id(d.stageId, 'stageId') : undefined,
          action === 'move' ? undefined : action,
        );
        values.stageId = stage._id;
        values.completedAt = stage.isDone
          ? (task.completedAt ?? new Date())
          : null;
        values.sequence = await this.rank(
          p,
          stage._id,
          task._id,
          action === 'move' && d.beforeId ? id(d.beforeId) : undefined,
        );
      }
      return this.persist(
        t,
        values,
        {
          assign: 'Self-assigned',
          start: 'Task started',
          done: 'Task completed',
          move: 'Task moved',
        }[action],
      );
    });
  }
  async opportunity(s: WorkScope, ref: string, create: boolean) {
    const source = await this.crm.read('CrmLead', id(ref).toHexString(), {
      user: s.user,
    });
    if (
      source.type !== CrmType.Opportunity ||
      source.active === false ||
      !s.can(source.companyId, 'projects')
    )
      throw missing();
    const linked = await this.policy.projects
      .findOne({ ...s.projectFilter(), opportunityId: source._id })
      .select('_id name active')
      .lean();
    const canCreate =
      source.status !== CrmStatus.Lost &&
      s.can(source.companyId, 'projects', 'create') &&
      (s.admin(source.companyId) || s.can(source.companyId, 'project_manage'));
    if (!create) return { linked, canCreate };
    if (!canCreate) throw denied();
    return this.create(
      s,
      'Project',
      {
        name: source.name?.slice(0, 180),
        companyId: source.companyId,
        managerId: s.user._id,
        customerName: source.companyName || source.contactName || '',
        description: (source.description ?? '')
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('\n', '<br>'),
      },
      source._id,
    );
  }
}
