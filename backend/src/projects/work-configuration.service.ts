import { Injectable, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  buildModelQuery,
  type ModelSearchOptions,
} from '../common/model-query';
import type { ModelPermission } from '../access/access.constants';
import { WorkSeeder } from './work.seeder';
import {
  WorkPolicy,
  WorkScope,
  denied,
  missing,
  projectStageScope,
  allMembers,
} from './work.policy';
import { type Project, type ConfigKind } from './work.schemas';
import {
  bool,
  color,
  eq,
  id,
  ids,
  input,
  invalid,
  numberField,
  stale,
  str,
  version,
} from './work.validation';

export interface Stage {
  _id: Types.ObjectId;
  name: string;
  companyId: Types.ObjectId;
  sequence: number;
  fold: boolean;
  isWorking?: boolean;
  isDone: boolean;
  projectIds?: Types.ObjectId[];
  active: boolean;
  version: number;
  seedKey?: string;
  createdBy: Types.ObjectId;
  color?: string;
}
@Injectable()
export class WorkConfiguration {
  constructor(
    private readonly policy: WorkPolicy,
    private readonly seeder: WorkSeeder,
  ) {}
  // Serializes cross-document invariants (hierarchy, roster, move order, stage use)
  // on both standalone MongoDB and replica sets without a global process lock.
  async locked<T>(companyId: Types.ObjectId, fn: () => Promise<T>) {
    const locks = this.policy.db.collection('project_write_leases');
    const owner = randomUUID();
    for (let attempt = 0; attempt < 30; attempt++) {
      let acquired = false;
      try {
        const result = await locks.updateOne(
          { _id: companyId, until: { $lte: new Date() } },
          { $set: { owner, until: new Date(Date.now() + 60000) } },
          { upsert: true },
        );
        acquired = !!(result.matchedCount || result.upsertedCount);
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
      if (acquired) {
        try {
          return await fn();
        } finally {
          await locks.deleteOne({ _id: companyId, owner });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 35 + attempt * 4));
    }
    throw new ConflictException(
      'Another project change is in progress. Try again.',
    );
  }
  model(kind: ConfigKind) {
    return this.policy.db.model<Stage>(kind);
  }
  async defaults(s: WorkScope, c: Types.ObjectId) {
    if (!s.can(c, 'projects')) throw denied();
    await this.seeder.stages(c, s.user._id);
  }
  async stage(
    s: WorkScope,
    c: Types.ObjectId,
    project?: Project,
    ref?: unknown,
    action?: 'start' | 'done',
  ) {
    const kind = project ? 'TaskStage' : 'ProjectStage';
    const stage = await this.model(kind)
      .findOne({
        companyId: c,
        active: true,
        ...(project ? projectStageScope(project._id) : {}),
        ...(ref ? { _id: id(ref, 'stageId') } : {}),
        ...(action === 'start'
          ? { isWorking: true, isDone: false }
          : action === 'done'
            ? { isDone: true }
            : !ref
              ? { isDone: false }
              : {}),
      })
      .sort({ sequence: 1, _id: 1 })
      .lean<Stage>();
    if (!stage)
      invalid(
        'stageId',
        action
          ? 'No active ' +
              (action === 'start' ? 'working' : 'completion') +
              ' stage is configured.'
          : 'Choose an active stage for this workflow.',
      );
    return stage;
  }
  async managed(s: WorkScope) {
    const projects = await this.policy.visibleProjects(s);
    return projects.filter((p) => s.manages(p) && p.active);
  }
  private allowed(
    s: WorkScope,
    kind: ConfigKind,
    c: Types.ObjectId,
    projects: Types.ObjectId[],
    managed: Project[],
    permission: ModelPermission,
  ) {
    if (!s.can(c, 'projects')) return false;
    if (s.admin(c) && s.can(c, 'project_admin', permission)) return true;
    return (
      kind === 'TaskStage' &&
      projects.length > 0 &&
      s.can(c, 'project_manage', permission) &&
      projects.every((project) =>
        managed.some((p) => eq(p._id, project) && eq(p.companyId, c)),
      )
    );
  }
  async access(s: WorkScope, kind: ConfigKind) {
    const managed = await this.managed(s);
    const allowed = (p: ModelPermission) =>
      s
        .ids('projects')
        .some(
          (c) =>
            this.allowed(s, kind, c, [], managed, p) ||
            managed.some((project) =>
              this.allowed(s, kind, c, [project._id], managed, p),
            ),
        );
    return {
      read: allowed('read'),
      create: allowed('create'),
      write: allowed('write'),
      delete: allowed('delete'),
    };
  }
  async read(s: WorkScope, kind: ConfigKind, ref: unknown) {
    const doc = await this.model(kind)
      .findOne({ _id: id(ref), companyId: { $in: s.ids('projects') } })
      .lean<Stage>();
    if (!doc) throw missing();
    const managed = await this.managed(s);
    const can = (p: ModelPermission) =>
      this.allowed(s, kind, doc.companyId, doc.projectIds ?? [], managed, p);
    if (!can('read')) throw missing();
    return {
      ...doc,
      _access: {
        read: true,
        create: can('create'),
        write: can('write'),
        delete: can('delete'),
      },
    };
  }
  async search(s: WorkScope, kind: ConfigKind, raw: ModelSearchOptions) {
    const access = await this.access(s, kind);
    if (!access.read) throw denied();
    const q = buildModelQuery(
      raw,
      [
        '_id',
        'name',
        'color',
        'companyId',
        'sequence',
        'active',
        'fold',
        'isDone',
        'isWorking',
        'projectIds',
        'createdAt',
        'updatedAt',
      ],
      ['name'],
    );
    const managed = await this.managed(s);
    const filter = {
      $and: [
        { companyId: { $in: s.ids('projects') } },
        q.filter,
        {
          $or: [
            { companyId: { $in: s.ids('project_admin') } },
            ...(kind === 'TaskStage'
              ? [
                  {
                    companyId: { $in: s.ids('project_manage') },
                    'projectIds.0': { $exists: true },
                    projectIds: {
                      $not: { $elemMatch: { $nin: managed.map((p) => p._id) } },
                    },
                  },
                ]
              : []),
          ],
        },
      ],
    };
    const db = this.model(kind);
    const [records, total] = await Promise.all([
      db
        .find(filter)
        .sort(q.sort)
        .skip(q.offset)
        .limit(q.limit)
        .populate('companyId', 'name')
        .lean(),
      db.countDocuments(filter),
    ]);
    return { records, total, limit: q.limit, offset: q.offset };
  }
  async save(s: WorkScope, kind: ConfigKind, raw: unknown, ref?: string) {
    const d = input(raw, [
      'companyId',
      'name',
      'active',
      ...(ref ? ['version'] : []),
      ...(kind === 'ProjectTag' ? ['color'] : ['fold', 'sequence', 'isDone']),
      ...(kind === 'TaskStage' ? ['isWorking', 'projectIds'] : []),
    ]);
    const c = ref
      ? (await this.read(s, kind, ref)).companyId
      : id(d.companyId, 'companyId');
    if (!s.can(c, 'projects')) throw denied();
    return this.locked(c, async () => {
      const old = ref ? await this.read(s, kind, ref) : null;
      if (old) version(d, old);
      const action = !old ? 'create' : d.active === false ? 'delete' : 'write';
      if (
        old &&
        (!old._access[action] ||
          (Object.keys(d).some((k) => !['active', 'version'].includes(k)) &&
            !old._access.write))
      )
        throw denied();
      if ('companyId' in d && !eq(c, id(d.companyId)))
        invalid('companyId', 'Company cannot change.');
      const projectIds =
        'projectIds' in d
          ? ids(d.projectIds, 'projectIds')
          : (old?.projectIds ?? []);
      const managed = await this.managed(s);
      if (!this.allowed(s, kind, c, projectIds, managed, action))
        throw denied();
      if (
        projectIds.some(
          (project) =>
            !managed.some((p) => eq(p._id, project) && eq(p.companyId, c)),
        )
      )
        invalid(
          'projectIds',
          'Select active, managed projects from this company.',
        );
      const values: Partial<Stage> = { companyId: c };
      if (!old || 'name' in d) values.name = str(d.name, 'name', 100);
      for (const key of ['fold', 'active', 'isWorking', 'isDone'] as const)
        if (key in d) values[key] = bool(d[key], key);
      if ('sequence' in d)
        values.sequence = numberField(d.sequence, 'sequence');
      if ('color' in d) values.color = color(d.color) ?? '';
      if (kind === 'TaskStage') values.projectIds = projectIds;
      if (
        (values.isDone ?? old?.isDone) &&
        (values.isWorking ?? old?.isWorking)
      )
        invalid(
          'isWorking',
          'A working stage cannot also be a completion stage.',
        );
      if (old && kind !== 'ProjectTag') {
        const records =
          kind === 'ProjectStage' ? this.policy.projects : this.policy.tasks;
        const used = await records.exists({ stageId: old._id });
        if (
          used &&
          (values.active === false ||
            ('isDone' in values && values.isDone !== old.isDone) ||
            (kind === 'TaskStage' &&
              JSON.stringify(projectIds) !== JSON.stringify(old.projectIds)))
        )
          throw new ConflictException(
            'Reassign records before archiving or changing the scope or completion status of this stage.',
          );
      }
      const model = this.model(kind);
      if (!old) await this.defaults(s, c);
      const saved = old
        ? await model.findOneAndUpdate(
            { _id: old._id, version: old.version },
            { $set: values, $inc: { version: 1 } },
            { new: true, runValidators: true },
          )
        : await model.create({ ...values, createdBy: s.user._id });
      if (!saved) throw stale();
      return this.read(s, kind, saved._id);
    });
  }
  async lookup(s: WorkScope, kind: string, raw: ModelSearchOptions) {
    const fields = [
      'name',
      '_id',
      'sequence',
      'createdAt',
      'projectId',
      'companyId',
      'active',
      'color',
      'login',
    ];
    const q = buildModelQuery(raw, fields, ['name', 'login']);
    const condition = raw.domain?.find(([k]) => k === 'projectId');
    if (condition && condition[1] !== '=')
      invalid('projectId', 'Choose a single project.');
    const project = condition?.[2]
      ? await this.policy.project(s, condition[2])
      : undefined;
    const c =
      project?.companyId ?? (s.companies.length === 1 ? s.companies[0] : null);
    const opts = {
      ...raw,
      domain: raw.domain?.filter(([k]) => k !== 'projectId'),
    };
    const filter = buildModelQuery(opts, fields, ['name', 'login']).filter;
    const companies = s.ids('projects');
    const companyId = c ?? { $in: companies };
    if (c && !s.can(c, 'projects')) throw denied();
    const search = (name: string, where: object, projection = 'name') =>
      this.policy.db
        .model(name)
        .find({ $and: [where, filter] })
        .select(projection)
        .sort(q.sort)
        .skip(q.offset)
        .limit(q.limit)
        .lean();
    if (kind === 'companies')
      return search('Company', { _id: { $in: companies }, active: true });
    if (kind === 'projects' || kind === 'managed')
      return search(
        'Project',
        {
          $and: [
            s.projectFilter(),
            { active: true, companyId },
            ...(kind === 'managed'
              ? [{ _id: { $in: (await this.managed(s)).map((p) => p._id) } }]
              : []),
          ],
        },
        'name companyId',
      );
    if (kind === 'parents') {
      if (!project || !c || !s.can(c, 'project_tasks')) return [];
      return search('ProjectTask', {
        companyId: c,
        projectId: project._id,
        active: true,
      });
    }
    if (!c) return [];
    if (kind === 'people' || kind === 'managers' || kind === 'assignees') {
      if (kind === 'assignees' && !project) return [];
      if (
        kind !== 'assignees' &&
        !s.can(c, 'project_manage') &&
        !s.admin(c) &&
        !s.can(c, 'projects', 'create')
      ) {
        const visible = await this.policy.visibleProjects(s);
        const roster = [
          ...new Set(visible.flatMap((p) => allMembers(p).map(String))),
        ];
        return search('User', {
          _id: { $in: roster },
          status: 'active',
          $or: [{ companyIds: c }, { allowedToAllCompanies: true }],
        });
      }
      const eligible = await this.policy.members(c, {
        ids: kind === 'assignees' && project ? allMembers(project) : undefined,
        task: kind === 'assignees',
        manager: kind === 'managers',
      });
      return search('User', { _id: { $in: eligible.map((u) => u._id) } });
    }
    if (kind === 'tags')
      return search('ProjectTag', { companyId: c, active: true }, 'name color');
    if (kind === 'project-stages' || kind === 'task-stages') {
      await this.defaults(s, c);
      return search(
        kind === 'project-stages' ? 'ProjectStage' : 'TaskStage',
        {
          companyId: c,
          active: true,
          ...(kind === 'task-stages' ? projectStageScope(project?._id) : {}),
        },
        'name sequence isDone isWorking',
      );
    }
    throw missing();
  }
}
