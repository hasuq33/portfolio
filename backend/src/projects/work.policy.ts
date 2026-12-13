import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, type HydratedDocument, Types } from 'mongoose';
import type { User } from '../schemas/user.schema';
import type { Group, ModelAccess } from '../schemas/groups.schema';
import type { Company } from '../schemas/company.schema';
import type {
  ModelPermission,
  ModelAccessKey,
} from '../access/access.constants';
import type { Project, Task, WorkKind, WorkRecord } from './work.schemas';
import { eq, id, includesId, invalid, today } from './work.validation';

export type Actor = HydratedDocument<User>;
export interface WorkRequest {
  user: Actor;
  headers: Record<string, string | undefined>;
}
type Grant = Pick<Group, 'companyIds' | 'modelAccess'>;
type Person = Pick<
  User,
  'name' | 'login' | 'companyIds' | 'groupIds' | 'allowedToAllCompanies'
> & { _id: Types.ObjectId };
export const denied = () =>
  new ForbiddenException('You do not have permission for this operation.');
export const missing = () =>
  new NotFoundException('This record is unavailable.');
export const allMembers = (p: Project) => [p.managerId, ...p.memberIds];
export const projectStageScope = (projectId?: Types.ObjectId) => ({
  $or: [
    { projectIds: { $size: 0 } },
    { projectIds: { $exists: false } },
    ...(projectId ? [{ projectIds: projectId }] : []),
  ],
});
export class WorkScope {
  readonly day: string;
  constructor(
    readonly user: Actor,
    readonly companies: Types.ObjectId[],
    private readonly grants: Grant[],
  ) {
    this.day = today(user.timezone);
  }
  ids(key: ModelAccessKey, permission: ModelPermission = 'read') {
    const ids = new Set(
      this.grants
        .filter((g) =>
          g.modelAccess.some((item) => item.model === key && item[permission]),
        )
        .flatMap((g) => g.companyIds.map(String)),
    );
    return this.companies.filter((c) => ids.has(String(c)));
  }
  can(
    companyId: Types.ObjectId,
    key: ModelAccessKey,
    action: ModelPermission = 'read',
  ) {
    return includesId(this.ids(key, action), companyId);
  }
  admin(c: Types.ObjectId) {
    return this.can(c, 'project_admin');
  }
  manages(p: Project) {
    return (
      this.admin(p.companyId) ||
      (this.can(p.companyId, 'project_manage') &&
        eq(p.managerId, this.user._id))
    );
  }
  projectFilter() {
    return {
      companyId: { $in: this.ids('projects') },
      $or: [
        { companyId: { $in: this.ids('project_admin') } },
        { visibility: 'company' },
        { managerId: this.user._id },
        { memberIds: this.user._id },
      ],
    };
  }
  rights(p: Project, task?: Task) {
    const c = p.companyId,
      admin = this.admin(c),
      manager = this.manages(p);
    const key = task ? 'project_tasks' : 'projects';
    const member = includesId(allMembers(p), this.user._id);
    const mine = Boolean(task && includesId(task.assigneeIds, this.user._id));
    const live = Boolean(p.active && (!task || task.active));
    const write = this.can(c, key, 'write') && (manager || mine);
    const assignSelf = Boolean(
      task &&
      live &&
      this.can(c, 'project_tasks', 'write') &&
      member &&
      !task.assigneeIds.length &&
      !task.completedAt,
    );
    const participate =
      live && (manager || member) && this.can(c, 'project_tasks', 'write');
    return {
      manager,
      admin,
      configure:
        !task && live && manager && write && this.can(c, 'projects', 'create'),
      time: this.can(c, 'timesheets') && this.can(c, 'project_tasks'),
      write: write && live,
      archive: manager && this.can(c, key, 'delete') && (!task || p.active),
      createTask:
        p.active &&
        (manager || member) &&
        this.can(c, 'project_tasks', 'create') &&
        this.can(c, 'project_tasks'),
      self: assignSelf,
      start: Boolean(
        task && live && !task.completedAt && (assignSelf || (mine && write)),
      ),
      done: Boolean(task && live && !task.completedAt && write),
      comment: participate,
      schedule: participate,
      manageThread: manager && participate,
      email: participate && this.can(c, 'project_email', 'create'),
    };
  }
}
export type Resolved = {
  record: WorkRecord;
  project: Project;
  task?: Task;
  scope: WorkScope;
  permissions: ReturnType<WorkScope['rights']>;
};
@Injectable()
export class WorkPolicy {
  constructor(@InjectConnection() readonly db: Connection) {}
  get projects() {
    return this.db.model<Project>('Project');
  }
  get tasks() {
    return this.db.model<Task>('ProjectTask');
  }
  async scope(user: Actor, selected?: string, includeMembership = false) {
    if (user.status !== 'active' || user.accountType === 'portal')
      throw denied();
    const groups = await this.db
      .model<Group>('Group')
      .find({ _id: { $in: user.groupIds }, active: true })
      .select('modelAccess companyIds')
      .lean<Grant[]>();
    const available = [
      ...new Set([
        ...groups.flatMap((g) => g.companyIds.map(String)),
        ...(includeMembership ? user.companyIds.map(String) : []),
      ]),
    ].filter(
      (c) => user.allowedToAllCompanies || includesId(user.companyIds, c),
    );
    const active = await this.db
      .model<Company>('Company')
      .find({
        ...(!(includeMembership && user.allowedToAllCompanies) && {
          _id: { $in: available },
        }),
        active: true,
      })
      .select('_id')
      .lean<{ _id: Types.ObjectId }[]>();
    const companies = active.map((c) => c._id);
    if (selected && !includesId(companies, id(selected, 'companyId')))
      throw denied();
    return new WorkScope(user, selected ? [id(selected)] : companies, groups);
  }
  async visibleProjects(s: WorkScope, tasks = false) {
    return this.projects
      .find({
        $and: [
          s.projectFilter(),
          ...(tasks ? [{ companyId: { $in: s.ids('project_tasks') } }] : []),
        ],
      })
      .select(
        '_id companyId managerId memberIds visibility name active allowTimesheets allowSubtasks',
      )
      .lean<Project[]>();
  }
  async project(s: WorkScope, ref: unknown) {
    const p = await this.projects
      .findOne({ _id: id(ref, 'projectId'), ...s.projectFilter() })
      .lean<Project>();
    if (!p) throw missing();
    return p;
  }
  async resolve(kind: WorkKind, ref: unknown, s: WorkScope): Promise<Resolved> {
    if (kind === 'Project') {
      const project = await this.project(s, ref);
      return {
        record: project,
        project,
        scope: s,
        permissions: s.rights(project),
      };
    }
    if (kind !== 'ProjectTask') throw missing();
    const task = await this.tasks
      .findOne({ _id: id(ref), companyId: { $in: s.ids('project_tasks') } })
      .lean<Task>();
    if (!task) throw missing();
    const project = await this.project(s, task.projectId);
    if (!eq(project.companyId, task.companyId)) throw missing();
    return {
      record: task,
      project,
      task,
      scope: s,
      permissions: s.rights(project, task),
    };
  }
  async members(
    companyId: Types.ObjectId,
    opts: {
      project?: Project;
      task?: boolean;
      ids?: Types.ObjectId[];
      query?: RegExp;
      limit?: number;
      manager?: boolean;
      responsible?: boolean;
    } = {},
  ) {
    // Resolve active grants in one batch; following, being assigned or being in a
    // roster never substitutes for a company grant.
    const groups = await this.db
      .model<Group>('Group')
      .find({ active: true, companyIds: companyId })
      .select('modelAccess')
      .lean();
    const matching = (keys: ModelAccessKey[]) =>
      groups
        .filter((g) =>
          g.modelAccess.some(
            (m: ModelAccess) => keys.includes(m.model) && m.read,
          ),
        )
        .map((g) => g._id);
    const project = opts.project;
    const filter = [
      { status: 'active', groupIds: { $in: matching(['projects']) } },
      { $or: [{ companyIds: companyId }, { allowedToAllCompanies: true }] },
      ...(opts.task
        ? [{ groupIds: { $in: matching(['project_tasks']) } }]
        : []),
      ...(opts.manager
        ? [{ groupIds: { $in: matching(['project_manage', 'project_admin']) } }]
        : []),
      ...(opts.ids ? [{ _id: { $in: opts.ids } }] : []),
      ...(project && (project.visibility === 'members' || opts.responsible)
        ? [
            {
              $or: [
                { _id: { $in: allMembers(project) } },
                { groupIds: { $in: matching(['project_admin']) } },
              ],
            },
          ]
        : []),
      ...(opts.responsible
        ? [
            {
              groupIds: {
                $in: groups
                  .filter((g) =>
                    g.modelAccess.some(
                      (m: ModelAccess) =>
                        m.model === 'project_tasks' && m.write,
                    ),
                  )
                  .map((g) => g._id),
              },
            },
          ]
        : []),
      ...(opts.query
        ? [{ $or: [{ name: opts.query }, { login: opts.query }] }]
        : []),
    ];
    return this.db
      .model<User>('User')
      .find({ $and: filter })
      .sort({ name: 1, _id: 1 })
      .limit(opts.limit ?? 0)
      .select('name login')
      .lean<Person[]>();
  }
  async checkRoster(
    companyId: Types.ObjectId,
    values: Types.ObjectId[],
    field: string,
    project?: Project,
  ) {
    if (!values.length) return;
    if (
      project &&
      !values.every((user) => includesId(allMembers(project), user))
    )
      invalid(field, 'Choose members of this project.');
    const matches = await this.members(companyId, {
      ids: values,
      task: !!project,
      manager: field === 'managerId',
    });
    if (matches.length !== values.length)
      invalid(
        field,
        'Choose active users with the appropriate access to this company.',
      );
  }
}
