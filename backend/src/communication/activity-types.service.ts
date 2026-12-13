import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from '../schemas/user.schema';
import {
  buildModelQuery,
  type ModelSearchOptions,
} from '../common/model-query';
import { WorkPolicy, WorkScope, denied } from '../projects/work.policy';
import {
  bool,
  choice,
  dueDay,
  id,
  input,
  invalid,
  list,
  numberField,
  stale,
  str,
  version,
} from '../projects/work.validation';
import type { ThreadRecord } from './record-registry';
import {
  activityModels,
  type ActivityModel,
  activityIcons,
  categories,
  delayUnits,
  type ActivityType,
} from './communication.schemas';

const fields = [
  'name',
  'code',
  'description',
  'icon',
  'category',
  'sequence',
  'defaultSummary',
  'defaultNote',
  'delayCount',
  'delayUnit',
  'defaultUserId',
  'resModels',
  'active',
];
@Injectable()
export class ActivityTypesService {
  constructor(
    @InjectModel('MailActivityType') readonly types: Model<ActivityType>,
    private readonly policy: WorkPolicy,
  ) {}
  access(scope: WorkScope) {
    const allowed = (action: 'read' | 'write' | 'create' | 'delete') =>
      scope.ids('settings_technical', action).length > 0;
    if (!allowed('read')) throw denied();
    return {
      read: true,
      create: allowed('create'),
      write: allowed('write'),
      delete: allowed('delete'),
    };
  }
  private userFilter(scope: WorkScope) {
    return {
      status: 'active',
      accountType: { $ne: 'portal' },
      $or: [
        { companyIds: { $in: scope.ids('settings_technical') } },
        { allowedToAllCompanies: true },
      ],
    };
  }
  async users(scope: WorkScope, options: ModelSearchOptions) {
    this.access(scope);
    const q = buildModelQuery(options, ['_id', 'name', 'createdAt'], ['name']);
    return this.policy.db
      .model<User>('User')
      .find({ $and: [this.userFilter(scope), q.filter] })
      .select('name')
      .sort(q.sort)
      .skip(q.offset)
      .limit(q.limit)
      .lean();
  }
  async read(scope: WorkScope, ref: unknown) {
    const access = this.access(scope);
    const item = await this.types.findById(id(ref)).lean();
    if (!item) throw new NotFoundException('Activity type not found.');
    return { ...item, _access: access };
  }
  async search(scope: WorkScope, raw: unknown) {
    this.access(scope);
    const { groupBy, ...options } = input(raw, [
      'domain',
      'order',
      'search',
      'offset',
      'limit',
      'groupBy',
      'fields',
      'withCount',
    ]);
    if (groupBy) choice(groupBy, 'groupBy', ['category']);
    const q = buildModelQuery(
      options,
      [...fields, 'createdAt', 'updatedAt', '_id', 'isSystem'],
      ['name', 'code', 'description'],
    );
    // Global types also appear under each specific model's filter.
    for (const term of q.filter.$and ?? []) {
      if (!term.resModels) continue;
      const model = choice(
        (term.resModels as { $eq?: unknown }).$eq,
        'resModels',
        activityModels,
      );
      delete term.resModels;
      term.$or = [{ resModels: model }, { resModels: { $size: 0 } }];
    }
    const query = this.types
      .find(q.filter)
      .sort(groupBy ? { category: 1, ...q.sort } : q.sort)
      .skip(q.offset)
      .limit(q.limit);
    const [records, total] = await Promise.all([
      query
        .populate({
          path: 'defaultUserId',
          select: 'name',
          match: this.userFilter(scope),
        })
        .lean(),
      this.types.countDocuments(q.filter),
    ]);
    return { records, total, limit: q.limit, offset: q.offset };
  }
  async save(scope: WorkScope, raw: unknown, ref?: string) {
    const access = this.access(scope);
    const data = input(raw, ref ? [...fields, 'version'] : fields);
    const old = ref ? await this.read(scope, ref) : null;
    if (old) {
      version(data, old);
      if ('active' in data && data.active === false && !access.delete)
        throw denied();
      if (
        !access.write &&
        !(
          access.delete &&
          data.active === false &&
          Object.keys(data).every((k) => ['active', 'version'].includes(k))
        )
      )
        throw denied();
    } else if (!access.create) throw denied();
    const values: Partial<ActivityType> = { updatedBy: scope.user._id };
    if (!old || 'code' in data) {
      const code = str(data.code, 'code', 50);
      if (!/^[a-z][a-z0-9_]*$/.test(code))
        invalid(
          'code',
          'Use lowercase letters, numbers and underscores, starting with a letter.',
        );
      if (old && code !== old.code)
        invalid('code', 'The technical code is permanent.');
      values.code = code;
    }
    if (!old || 'name' in data) values.name = str(data.name, 'name', 100);
    if (!old || 'icon' in data)
      values.icon = choice(data.icon, 'icon', activityIcons);
    if (!old || 'category' in data)
      values.category = choice(data.category, 'category', categories);
    if ('active' in data) values.active = bool(data.active, 'active');
    if ('sequence' in data)
      values.sequence = numberField(data.sequence, 'sequence');
    if ('delayUnit' in data)
      values.delayUnit = choice(data.delayUnit, 'delayUnit', delayUnits);
    if ('delayCount' in data)
      values.delayCount = numberField(data.delayCount, 'delayCount', 1200);
    for (const [key, max] of [
      ['defaultNote', 5000],
      ['defaultSummary', 200],
      ['description', 2000],
    ] as const)
      if (key in data) values[key] = str(data[key], key, max, false);
    if ('resModels' in data)
      values.resModels = [
        ...new Set(
          list(data.resModels, 'resModels', activityModels.length).map(
            (model) => choice(model, 'resModels', activityModels),
          ),
        ),
      ];
    if ('defaultUserId' in data) {
      const user =
        data.defaultUserId === null
          ? null
          : id(data.defaultUserId, 'defaultUserId');
      if (
        user &&
        !(await this.policy.db
          .model('User')
          .exists({ _id: user, ...this.userFilter(scope) }))
      )
        invalid(
          'defaultUserId',
          'Choose an active user in an authorized company.',
        );
      values.defaultUserId = user;
    }
    const saved = old
      ? await this.types.findOneAndUpdate(
          { _id: old._id, version: old.version },
          { $set: values, $inc: { version: 1 } },
          { new: true, runValidators: true },
        )
      : await this.types.create({
          ...values,
          createdBy: scope.user._id,
          isSystem: false,
        });
    if (!saved) throw stale();
    return this.read(scope, saved._id);
  }
  applicable(kind: ActivityModel) {
    return {
      active: true,
      $or: [{ resModels: { $size: 0 } }, { resModels: kind }],
    };
  }
  async operational(record: ThreadRecord, eligible: Set<string>) {
    const types = await this.types
      .find(this.applicable(record.activityModel))
      .sort({ sequence: 1, _id: 1 })
      .lean();
    return types.map(
      ({
        _id,
        name,
        icon,
        defaultSummary,
        defaultNote,
        delayCount,
        delayUnit,
        defaultUserId,
      }) => ({
        _id,
        name,
        icon,
        defaultSummary,
        defaultNote,
        dueDate: dueDay(record.scope.day, delayCount, delayUnit),
        assignedTo:
          defaultUserId &&
          eligible.has(String(defaultUserId)) &&
          (record.permissions.manageThread ||
            defaultUserId.equals(record.scope.user._id))
            ? defaultUserId
            : record.scope.user._id,
      }),
    );
  }
}
