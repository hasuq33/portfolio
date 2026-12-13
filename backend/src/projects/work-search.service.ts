import { Injectable } from '@nestjs/common';
import { Types, type PipelineStage } from 'mongoose';
import { type WorkKind, type Task, type Project } from './work.schemas';
import {
  WorkPolicy,
  WorkScope,
  denied,
  missing,
  allMembers,
} from './work.policy';
import { WorkConfiguration, type Stage } from './work-configuration.service';
import {
  choice,
  id,
  input,
  invalid,
  list,
  paging,
  regex,
  str,
  type Input,
  eq,
} from './work.validation';
import type { Activity } from '../communication/communication.schemas';

type Row = Project & Partial<Task>;
const commonFilters = [
  'mine',
  'favorite',
  'open',
  'done',
  'archived',
  'overdue',
  'today',
  'due',
  'active',
];
const taskFilters = ['urgent', 'normal', 'unassigned', 'high'];
const commonGroups = ['stageId', 'tagIds', 'companyId', 'deadline'];
const taskGroups = [
  'projectId',
  'assigneeIds',
  'priority',
  'isUrgent',
  'taskType',
];
const orders: Record<string, Record<string, 1 | -1>> = {
  recent: { updatedAt: -1 },
  name: { name: 1 },
  deadline: { deadline: 1 },
  urgent: { isUrgent: -1, priority: -1 },
  priority: { priority: -1 },
  sequence: { sequence: 1 },
  reference: { reference: 1 },
  hours: { estimatedHours: -1 },
};
const sum = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const overdue = (day: string) => ({
  $and: [
    { $gt: ['$deadline', ''] },
    { $lt: ['$deadline', day] },
    { $eq: [{ $ifNull: ['$completedAt', null] }, null] },
  ],
});
const activeDeadline = (day: string) => ({
  deadline: { $exists: true, $ne: null, $lt: day, $gt: '' },
});

@Injectable()
export class WorkSearch {
  constructor(
    private readonly policy: WorkPolicy,
    private readonly config: WorkConfiguration,
  ) {}
  private get db() {
    return this.policy.db;
  }
  private get activities() {
    return this.db.model<Activity>('MailActivity');
  }
  async options(s: WorkScope) {
    const companies = s.ids('projects');
    if (!companies.length) throw denied();
    const [companyList, projects, projectAccess, taskAccess, tagsAccess] =
      await Promise.all([
        this.db
          .model('Company')
          .find({ _id: { $in: companies } })
          .select('name')
          .sort({ name: 1 })
          .lean<{ _id: Types.ObjectId; name: string }[]>(),
        this.policy.visibleProjects(s),
        this.config.access(s, 'ProjectStage'),
        this.config.access(s, 'TaskStage'),
        this.config.access(s, 'ProjectTag'),
      ]);
    return {
      today: s.day,
      companies: companyList.map((c) => ({
        ...c,
        canCreate:
          s.can(c._id, 'projects', 'create') &&
          (s.admin(c._id) || s.can(c._id, 'project_manage')),
        admin: s.admin(c._id),
      })),
      projects: projects
        .filter((p) => s.can(p.companyId, 'project_tasks'))
        .map((p) => ({
          _id: p._id,
          name: p.name,
          companyId: p.companyId,
          active: p.active,
          allowSubtasks: !!p.allowSubtasks,
          ...s.rights(p),
        })),
      configuration: {
        ProjectStage: projectAccess.read,
        TaskStage: taskAccess.read,
        ProjectTag: tagsAccess.read,
      },
    };
  }
  async search(s: WorkScope, kind: WorkKind, raw: unknown) {
    const d = input(raw, [
      'q',
      'filters',
      'project',
      'person',
      'parent',
      'order',
      'groupBy',
      'group',
      'offset',
      'limit',
      'company',
      'board',
    ]);
    const { offset, limit } = paging(d);
    const task = kind === 'ProjectTask';
    const filters = list(d.filters ?? [], 'filters', 20).map((v) =>
      choice(
        v,
        'filters',
        task ? [...commonFilters, ...taskFilters] : commonFilters,
      ),
    );
    const has = (value: string) => filters.includes(value);
    const order = choice(
      d.order ?? (task ? 'sequence' : 'recent'),
      'order',
      Object.keys(orders),
    );
    const group = d.groupBy
      ? choice(
          d.groupBy,
          'groupBy',
          task
            ? [...commonGroups, ...taskGroups]
            : [...commonGroups, 'managerId'],
        )
      : '';
    const stageModel = task ? 'TaskStage' : 'ProjectStage';
    const db = this.db.model<Row>(kind);
    const companyIds = s
      .ids('projects')
      .filter((c) => !task || s.can(c, 'project_tasks'));
    if (!companyIds.length) throw denied();
    const projectSelection =
      task && d.project ? id(d.project, 'project') : null;
    const projects = task ? await this.policy.visibleProjects(s, true) : [];
    const projectMap = new Map(projects.map((p) => [String(p._id), p]));
    const selected = projectSelection
      ? projectMap.get(String(projectSelection))
      : null;
    if (projectSelection && !selected) throw missing();
    const allowedProjects = projects
      .filter((p) => p.active || has('archived'))
      .filter((p) => !projectSelection || eq(p._id, projectSelection));
    const accessibleIds = allowedProjects.map((p) => p._id);
    const companies = selected ? [selected.companyId] : companyIds;
    const tasksWithAccess = task ? accessibleIds : [];
    const where: Input[] = [
      { companyId: { $in: companies } },
      { active: !has('archived') },
      task ? { projectId: { $in: accessibleIds } } : s.projectFilter(),
    ];
    if (task && d.parent) where.push({ parentTaskId: id(d.parent, 'parent') });
    if (d.person)
      where.push({
        [task ? 'assigneeIds' : 'managerId']: id(d.person, 'person'),
      });
    if (has('mine'))
      where.push(
        task
          ? { assigneeIds: s.user._id }
          : { $or: [{ managerId: s.user._id }, { memberIds: s.user._id }] },
      );
    if (has('urgent') || has('normal')) where.push({ isUrgent: has('urgent') });
    if (has('unassigned')) where.push({ assigneeIds: { $size: 0 } });
    if (has('high')) where.push({ priority: { $gte: 2 } });
    if (has('today')) where.push({ deadline: s.day });
    if (has('overdue')) where.push(activeDeadline(s.day));
    const visibleTasks = task
      ? {
          $or: [
            { 'projectIds.0': { $exists: false } },
            { projectIds: { $in: tasksWithAccess } },
          ],
        }
      : {};
    const stageFilter = {
      companyId: { $in: companies },
      active: true,
      ...visibleTasks,
    };
    const stages = await this.config
      .model(stageModel)
      .find(stageFilter)
      .sort({ sequence: 1, _id: 1 })
      .lean<Stage[]>();
    const done = stages
      .filter((stage) => stage.isDone)
      .map((stage) => stage._id);
    if (has('done')) where.push({ stageId: { $in: done } });
    if (has('open') || has('overdue')) where.push({ stageId: { $nin: done } });
    const favoriteFilter = {
      companyId: { $in: companies },
      resModel: kind,
      userId: s.user._id,
    };
    if (has('favorite'))
      where.push({
        _id: {
          $in: await this.db
            .model('WorkFavorite')
            .distinct('resId', favoriteFilter),
        },
      });
    if (has('due'))
      where.push({
        _id: {
          $in: await this.activities.distinct('resId', {
            companyId: { $in: companies },
            resModel: kind,
            status: 'planned',
            dueDate: { $lte: s.day },
          }),
        },
      });
    if (d.q) {
      const pattern = regex(d.q);
      const [tags, people] = await Promise.all([
        this.config
          .model('ProjectTag')
          .distinct('_id', { companyId: { $in: companies }, name: pattern }),
        this.db.model('User').distinct('_id', {
          $and: [
            {
              $or: [
                { companyIds: { $in: companies } },
                { allowedToAllCompanies: true },
              ],
            },
            { $or: [{ name: pattern }, { login: pattern }] },
          ],
        }),
      ]);
      where.push({
        $or: [
          { name: pattern },
          { reference: pattern },
          { description: pattern },
          { tagIds: { $in: tags } },
          { [task ? 'assigneeIds' : 'managerId']: { $in: people } },
          ...(task
            ? [
                {
                  projectId: {
                    $in: allowedProjects
                      .filter((p) => pattern.test(p.name))
                      .map((p) => p._id),
                  },
                },
              ]
            : []),
        ],
      });
    }
    const filter = { $and: where };
    const bucket: Input[] = [];
    if ('group' in d) {
      if (!group) invalid('group', 'Select a grouping field.');
      const value = d.group;
      if (value === null)
        bucket.push(
          ['assigneeIds', 'tagIds'].includes(group)
            ? { [group]: { $size: 0 } }
            : { [group]: null },
        );
      else if (group.endsWith('Id') || group.endsWith('Ids'))
        bucket.push({ [group]: id(value) });
      else if (group === 'isUrgent')
        bucket.push({
          isUrgent: choice(value, 'group', ['true', 'false']) === 'true',
        });
      else if (group === 'priority')
        bucket.push({
          priority: Number(choice(value, 'group', ['0', '1', '2', '3'])),
        });
      else bucket.push({ [group]: str(value, 'group', 100) });
    }
    const actual = { $and: [...where, ...bucket] };
    const pipeline: PipelineStage[] = [{ $match: filter }];
    if (group === 'assigneeIds' || group === 'tagIds')
      pipeline.push({
        $unwind: { path: '$' + group, preserveNullAndEmptyArrays: true },
      });
    if (group)
      pipeline.push(
        {
          $group: {
            _id: { $ifNull: ['$' + group, null] },
            count: { $sum: 1 },
            urgent: sum('$isUrgent'),
          },
        },
        { $sort: { _id: 1 } },
      );
    const sort = { ...orders[order], _id: 1 as const };
    // Fetch a bounded first page for each lane in one pass. Additional pages
    // use the ordinary indexed stage query, with the same permissions and sort.
    const page =
      d.board === true && task && group === 'stageId' && !bucket.length
        ? db
            .aggregate<Row>([
              { $match: actual },
              { $project: { description: 0 } },
              {
                $setWindowFields: {
                  partitionBy: '$stageId',
                  sortBy: sort,
                  output: {
                    laneRow: {
                      $sum: 1,
                      window: { documents: ['unbounded', 'current'] },
                    },
                  },
                },
              },
              { $match: { laneRow: { $lte: Math.min(limit, 24) } } },
              { $sort: { stageId: 1, laneRow: 1 } },
            ])
            .allowDiskUse(true)
        : db
            .find(actual)
            .select('-description')
            .sort(sort)
            .skip(offset)
            .limit(limit)
            .lean<Row[]>();
    type GroupRow = {
      _id: Types.ObjectId | string | number | boolean | null;
      count: number;
      urgent: number;
    };
    const [records, total, groupRows, filteredTotal]: [
      Row[],
      number,
      GroupRow[],
      number | undefined,
    ] = await Promise.all([
      page,
      db.countDocuments(filter),
      group && !('group' in d) ? db.aggregate<GroupRow>(pipeline).exec() : [],
      bucket.length ? db.countDocuments(actual) : undefined,
    ]);
    const pageIds = records.map((r) => r._id);
    const peopleIds = records.flatMap((r) =>
      task ? (r.assigneeIds ?? []) : allMembers(r),
    );
    const tagIds = records.flatMap((r) => r.tagIds);
    const groupedIds = groupRows
      .map((g) => g._id)
      .filter((v): v is Types.ObjectId => v instanceof Types.ObjectId);
    if (group === 'assigneeIds' || group === 'managerId')
      peopleIds.push(...groupedIds);
    if (group === 'tagIds') tagIds.push(...groupedIds);
    const taskPageCompanies = companies.filter((c) =>
      s.can(c, 'project_tasks'),
    );
    const parentKey = task ? 'parentTaskId' : 'projectId';
    const [users, tags, favorites, activities, counts, companyList] =
      await Promise.all([
        this.db
          .model('User')
          .find({
            _id: { $in: peopleIds },
            $or: [
              { companyIds: { $in: companies } },
              { allowedToAllCompanies: true },
            ],
          })
          .select('name login hasAvatar')
          .lean<
            {
              _id: Types.ObjectId;
              name: string;
              login: string;
              hasAvatar: boolean;
            }[]
          >(),
        this.config
          .model('ProjectTag')
          .find({ _id: { $in: tagIds }, companyId: { $in: companies } })
          .select('name color')
          .lean(),
        this.db
          .model('WorkFavorite')
          .distinct('resId', { ...favoriteFilter, resId: { $in: pageIds } }),
        this.activities.aggregate<{
          _id: Types.ObjectId;
          summary: string;
          dueDate: string;
          icon: string;
        }>([
          {
            $match: {
              companyId: { $in: companies },
              resModel: kind,
              resId: { $in: pageIds },
              status: 'planned',
            },
          },
          { $sort: { dueDate: 1, _id: 1 } },
          {
            $group: {
              _id: '$resId',
              summary: { $first: '$summary' },
              dueDate: { $first: '$dueDate' },
              icon: { $first: '$icon' },
            },
          },
        ]),
        this.policy.tasks.aggregate<{
          _id: Types.ObjectId;
          total: number;
          done: number;
          overdue: number;
          urgent: number;
        }>([
          {
            $match: {
              companyId: { $in: taskPageCompanies },
              [parentKey]: { $in: pageIds },
              active: true,
              ...(task ? { projectId: { $in: accessibleIds } } : {}),
            },
          },
          {
            $group: {
              _id: '$' + parentKey,
              total: { $sum: 1 },
              done: sum({ $ne: [{ $ifNull: ['$completedAt', null] }, null] }),
              overdue: sum(overdue(s.day)),
              urgent: sum('$isUrgent'),
            },
          },
        ]),
        this.db
          .model('Company')
          .find({ _id: { $in: companies } })
          .select('name')
          .lean<{ _id: Types.ObjectId; name: string }[]>(),
      ]);
    const index = <T extends { _id: unknown }>(rows: T[]) =>
      new Map(rows.map((row) => [String(row._id), row]));
    const people = index(users),
      tagMap = index(tags),
      stageMap = index(stages),
      companiesById = index(companyList),
      next = index(activities),
      totals = index(counts);
    const starred = new Set(favorites.map(String));
    const grouped = groupRows.map((g) => {
      const key = String(g._id);
      let label = g._id == null ? 'Unassigned' : key;
      if (g._id != null) {
        if (group === 'projectId')
          label = projectMap.get(key)?.name ?? 'Project';
        if (group === 'managerId' || group === 'assigneeIds')
          label = people.get(key)?.name ?? 'Former user';
        if (group === 'companyId')
          label = companiesById.get(key)?.name ?? 'Company';
        if (group === 'tagIds') label = tagMap.get(key)?.name ?? 'Archived tag';
        if (group === 'stageId')
          label = stageMap.get(key)?.name ?? 'Former stage';
        if (group === 'isUrgent') label = g._id ? 'Urgent' : 'Normal';
        if (group === 'priority')
          label = ['Normal', 'Low', 'High', 'Very high'][Number(g._id)];
      }
      return {
        key: g._id == null ? null : key,
        label,
        count: g.count,
        urgent: g.urgent,
      };
    });
    const groups =
      group === 'stageId' && !bucket.length
        ? stages.map(
            (stage) =>
              grouped.find((g) => g.key === String(stage._id)) ?? {
                key: String(stage._id),
                label: stage.name,
                count: 0,
                urgent: 0,
              },
          )
        : grouped;
    return {
      total,
      filteredTotal: filteredTotal ?? total,
      offset,
      limit,
      groups,
      today: s.day,
      stages: stages.map((stage) => ({
        _id: stage._id,
        name: stage.name,
        fold: stage.fold,
        isDone: stage.isDone,
        companyId: stage.companyId,
        projectIds: (stage.projectIds ?? []).filter((p) =>
          projectMap.has(String(p)),
        ),
        restricted: Boolean(stage.projectIds?.length),
        manage:
          s.admin(stage.companyId) ||
          Boolean(
            stage.projectIds?.length &&
            stage.projectIds.every((v) => {
              const p = projectMap.get(String(v));
              return (
                p &&
                s.manages(p) &&
                s.can(p.companyId, 'project_manage', 'write')
              );
            }),
          ),
      })),
      records: records.map((row) => {
        const project = task ? projectMap.get(String(row.projectId))! : row;
        const members = (task ? (row.assigneeIds ?? []) : allMembers(row))
          .map((x) => people.get(String(x)))
          .filter(Boolean);
        const {
          _id,
          name,
          reference,
          deadline,
          estimatedHours,
          active,
          version,
          stageId,
          companyId,
        } = row;
        return {
          _id,
          name,
          reference,
          deadline,
          estimatedHours,
          active,
          version,
          stageId,
          companyId,
          ...(task
            ? {
                projectId: row.projectId,
                projectName: project.name,
                isUrgent: row.isUrgent,
                priority: row.priority,
                taskType: row.taskType,
                sequence: row.sequence,
                completedAt: row.completedAt,
              }
            : {
                managerName: people.get(String(row.managerId))?.name,
                color: row.color,
              }),
          members,
          companyName: companiesById.get(String(companyId))?.name,
          stageName: stageMap.get(String(stageId))?.name,
          favorite: starred.has(String(_id)),
          tags: row.tagIds.map((v) => tagMap.get(String(v))).filter(Boolean),
          counts: totals.get(String(_id)) ?? {
            total: 0,
            done: 0,
            overdue: 0,
            urgent: 0,
          },
          nextActivity: next.get(String(_id)),
          _access: s.rights(project, task ? (row as Task) : undefined),
        };
      }),
    };
  }
}
