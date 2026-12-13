import { ConflictException, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { isEmail } from 'class-validator';
import sharp from 'sharp';
import { validateBlogImage } from '../blogs/blogs.service';
import type { UploadedImage } from '../attachments/types/uploaded-image.type';
import type { User } from '../schemas/user.schema';
import type { Company } from '../schemas/company.schema';
import { WorkConfiguration } from '../projects/work-configuration.service';
import { CommunicationGateway } from '../communication/communication.gateway';
import { WorkScope, denied, missing } from '../projects/work.policy';
import {
  bool,
  choice,
  date,
  id,
  input,
  invalid,
  list,
  paging,
  regex,
  stale,
  str,
  version,
  type Input,
} from '../projects/work.validation';
import {
  buildModelQuery,
  type ModelSearchOptions,
} from '../common/model-query';
import { HrPolicy } from './hr.policy';
import { UserEmployeesService } from './user-employees.service';
import type { Employee } from './hr.schemas';

const fields = [
  'name',
  'employeeCode',
  'workEmail',
  'workPhone',
  'mobile',
  'department',
  'jobPosition',
  'managerId',
  'joiningDate',
];
const groups = ['companyId', 'department', 'jobPosition', 'managerId'];
const labels = (records: { _id: Types.ObjectId; name?: string }[]) =>
  new Map(records.map((r) => [String(r._id), r.name]));

@Injectable()
export class EmployeesService {
  constructor(
    private readonly hr: HrPolicy,
    private readonly locks: WorkConfiguration,
    private readonly live: CommunicationGateway,
    private readonly linked: UserEmployeesService,
  ) {}
  refreshDiscussion(employeeId: Types.ObjectId) {
    return this.live.publish(
      { resModel: 'Employee', resId: String(employeeId) },
      'permissions.updated',
    );
  }
  private get db() {
    return this.hr.db;
  }
  private get employees() {
    return this.hr.employees;
  }
  async options(s: WorkScope) {
    const own = await this.employees.distinct('companyId', {
      userId: s.user._id,
      companyId: { $in: s.companies },
    });
    const companies = await this.db
      .model<Company>('Company')
      .find({ _id: { $in: [...s.ids('hr_admin'), ...own] } })
      .select('name')
      .sort({ name: 1 })
      .lean();
    if (!companies.length) throw denied();
    return {
      companies: companies.map((c) => ({
        ...c,
        admin: s.can(c._id, 'hr_admin'),
        create: this.hr.companyRights(s, c._id).create,
      })),
    };
  }
  async managers(s: WorkScope, raw: ModelSearchOptions) {
    const q = buildModelQuery(
      raw,
      ['_id', 'name', 'createdAt', 'active'],
      ['name'],
    );
    return this.employees
      .find({
        $and: [
          { companyId: { $in: s.ids('hr_admin') }, active: true },
          q.filter,
        ],
      })
      .select('name')
      .sort(q.sort)
      .skip(q.offset)
      .limit(q.limit)
      .lean();
  }
  async search(s: WorkScope, raw: unknown) {
    const d = input(raw, [
      'q',
      'filters',
      'order',
      'groupBy',
      'companyId',
      'userId',
      'offset',
      'limit',
    ]);
    const { offset, limit } = paging(d);
    const filters = list(d.filters ?? [], 'filters', 6).map((f) =>
      choice(f, 'filters', [
        'active',
        'archived',
        'mine',
        'linked',
        'unlinked',
      ]),
    );
    const order = choice(d.order ?? 'name', 'order', [
      'name',
      'employeeCode',
      'department',
      'jobPosition',
      'joiningDate',
      'recent',
    ]);
    const group = d.groupBy ? choice(d.groupBy, 'groupBy', groups) : undefined;
    const filter: Input[] = [this.hr.visibility(s)];
    const linked = 'userId' in d ? await this.linked.scope(s, d.userId) : null;
    if (linked)
      filter.push({
        userId: linked.user._id,
        companyId: { $in: linked.companies },
      });
    // The smart button counts active and archived links; keep that set on initial navigation.
    if (!linked || filters.includes('active') || filters.includes('archived'))
      filter.push({ active: !filters.includes('archived') });
    if (d.companyId) filter.push({ companyId: id(d.companyId) });
    if (filters.includes('mine')) filter.push({ userId: s.user._id });
    if (filters.includes('linked') || filters.includes('unlinked')) {
      if (!s.ids('hr_admin').length) throw denied();
      filter.push({
        companyId: { $in: s.ids('hr_admin') },
        userId: filters.includes('linked') ? { $ne: null } : null,
      });
    }
    if (d.q) {
      const q = regex(d.q);
      filter.push({
        $or: [
          'name',
          'employeeCode',
          'workEmail',
          'workPhone',
          'department',
          'jobPosition',
        ].map((k) => ({ [k]: q })),
      });
    }
    const where = { $and: filter };
    const sort: Record<string, 1 | -1> = {
      ...(group ? { [group]: 1 } : {}),
      ...(order === 'recent'
        ? { updatedAt: -1 as const }
        : { [order]: 1 as const }),
      _id: 1,
    };
    const [records, total] = await Promise.all([
      this.employees
        .find(where)
        .sort(sort)
        .skip(offset)
        .limit(limit)
        .lean<Employee[]>(),
      this.employees.countDocuments(where),
    ]);
    const [companies, managers] = await Promise.all([
      this.db
        .model<Company>('Company')
        .find({ _id: { $in: records.map((r) => r.companyId) } })
        .select('name')
        .lean(),
      this.employees
        .find({
          _id: { $in: records.map((r) => r.managerId).filter(Boolean) },
          companyId: { $in: s.companies },
        })
        .select('name')
        .lean(),
    ]);
    const companyMap = labels(companies),
      managerMap = labels(managers);
    return {
      total,
      ...(linked && { linkedUser: linked.user.login }),
      records: records.map((e) => ({
        _id: e._id,
        companyId: e.companyId,
        employeeCode: e.employeeCode,
        name: e.name,
        workEmail: e.workEmail,
        workPhone: e.workPhone,
        active: e.active,
        companyName: companyMap.get(String(e.companyId)),
        managerName: managerMap.get(String(e.managerId)),
        department: e.department,
        jobPosition: e.jobPosition,
        hasImage: e.hasImage,
        version: e.version,
        ...(s.can(e.companyId, 'hr_admin') && {
          linked: !!e.userId,
          canArchive: s.can(e.companyId, 'hr_admin', 'delete'),
          managerId: e.managerId,
        }),
      })),
    };
  }
  async read(s: WorkScope, ref: unknown) {
    const e = await this.hr.employee(s, ref),
      rights = this.hr.rights(s, e);
    const [company, manager, user, totals] = await Promise.all([
      this.db
        .model<Company>('Company')
        .findById(e.companyId)
        .select('name')
        .lean(),
      e.managerId
        ? this.employees
            .findOne({ _id: e.managerId, companyId: e.companyId })
            .select('name')
            .lean()
        : null,
      rights.admin && e.userId
        ? this.db
            .model<User>('User')
            .findById(e.userId)
            .select('login name status accountType')
            .lean()
        : null,
      rights.timesheets
        ? this.hr.entries.aggregate<{ total: number }>([
            {
              $match: {
                employeeId: e._id,
                companyId: e.companyId,
                voidedAt: null,
              },
            },
            { $group: { _id: null, total: { $sum: '$durationMinutes' } } },
          ])
        : [],
    ]);
    return {
      _id: e._id,
      name: e.name,
      employeeCode: e.employeeCode,
      companyId: e.companyId,
      companyName: company?.name,
      managerName: manager?.name,
      workPhone: e.workPhone,
      mobile: e.mobile,
      workEmail: e.workEmail,
      joiningDate: e.joiningDate,
      department: e.department,
      jobPosition: e.jobPosition,
      active: e.active,
      version: e.version,
      hasImage: e.hasImage,
      _access: rights,
      ...(rights.timesheets && { minutes: totals[0]?.total ?? 0 }),
      ...(rights.admin && {
        managerId: e.managerId,
        userId: e.userId,
        contactId: e.contactId,
        invitation: e.invitation,
        account: user
          ? { ...user, accountType: user.accountType ?? 'internal' }
          : null,
        contact: e.contactId
          ? await this.db
              .model('Partner')
              .findById(e.contactId)
              .select('name email')
              .lean()
          : null,
      }),
    };
  }
  private async manager(
    c: Types.ObjectId,
    ref: Types.ObjectId,
    manager: Types.ObjectId,
  ) {
    const seen = new Set([String(ref)]);
    let next: Types.ObjectId | null | undefined = manager;
    while (next) {
      if (seen.has(String(next)) || seen.size > 100)
        invalid('managerId', 'Choose a manager outside this reporting chain.');
      seen.add(String(next));
      const parent: Employee | null = await this.employees
        .findOne({
          _id: next,
          companyId: c,
          ...(seen.size === 2 && { active: true }),
        })
        .select('managerId')
        .lean<Employee>();
      if (!parent)
        invalid('managerId', 'Choose an active manager in this company.');
      next = parent.managerId;
    }
  }
  async save(s: WorkScope, raw: unknown, ref?: string) {
    const d = input(raw, [
      ...fields,
      ...(ref ? ['version', 'active'] : ['companyId']),
    ]);
    const companyId = ref
      ? (await this.hr.employee(s, ref)).companyId
      : id(d.companyId, 'companyId');
    return this.persist(s, companyId, d, ref);
  }

  async createForUser(s: WorkScope, userId: string, raw: unknown) {
    const d = input(raw, [
      'companyId',
      'name',
      'department',
      'jobPosition',
      'managerId',
      'joiningDate',
    ]);
    const companyId = id(d.companyId, 'companyId');
    if (!this.hr.companyRights(s, companyId).viewUser) throw denied();
    return this.persist(s, companyId, d, undefined, userId);
  }

  private async persist(
    s: WorkScope,
    companyId: Types.ObjectId,
    values: Input,
    ref?: string,
    userId?: string,
  ) {
    const result = await this.locks.locked(companyId, async () => {
      const source = userId
        ? await this.linked.prepare(s, userId, companyId)
        : undefined;
      const d: Input = source ? { ...source.profile, ...values } : values;
      const old = ref ? await this.hr.employee(s, ref) : null;
      const key = old ? old._id : new Types.ObjectId();
      const patch: Input = {};
      if (old) {
        version(d, old);
        const access = this.hr.rights(s, old);
        if ('active' in d) {
          if (!access.archive || Object.keys(d).length !== 2) throw denied();
          patch.active = bool(d.active, 'active');
        } else if (
          !access.write ||
          (!access.manage &&
            Object.keys(d).some(
              (k) => !['version', 'workPhone', 'mobile'].includes(k),
            ))
        )
          throw denied();
      } else if (!this.hr.companyRights(s, companyId).create) throw denied();
      if (source) {
        patch.userId = source.userId;
        if (source.contactId) patch.contactId = source.contactId;
      }
      if (!old || 'name' in d) patch.name = str(d.name, 'name');
      if (!old || 'employeeCode' in d) {
        const code =
          str(d.employeeCode ?? '', 'employeeCode', 40, false).toUpperCase() ||
          'EMP-' + key.toHexString().slice(-10).toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(code))
          invalid(
            'employeeCode',
            'Use letters, digits, dots, underscores or dashes.',
          );
        if (
          await this.employees.exists({
            companyId,
            employeeCode: code,
            _id: { $ne: key },
          })
        )
          invalid(
            'employeeCode',
            'This reference is already used in this company.',
          );
        patch.employeeCode = code;
      }
      for (const field of ['department', 'jobPosition', 'workPhone', 'mobile'])
        if (field in d) patch[field] = str(d[field], field, 180, false);
      if ('workEmail' in d) {
        const value = str(d.workEmail, 'workEmail', 254, false).toLowerCase();
        if (value && !isEmail(value))
          invalid('workEmail', 'Enter a valid work email.');
        if (old?.userId && value !== old.workEmail)
          invalid(
            'workEmail',
            'Revoke the employee link before changing the login email.',
          );
        patch.workEmail = value;
      }
      if ('joiningDate' in d)
        patch.joiningDate = d.joiningDate
          ? date(d.joiningDate, 'joiningDate')
          : null;
      if ('managerId' in d) {
        const manager = d.managerId ? id(d.managerId, 'managerId') : null;
        if (manager) await this.manager(companyId, key, manager);
        patch.managerId = manager;
      }
      const image = source?.image
        ? await this.profileImage(source.image)
        : undefined;
      const saved = old
        ? await this.employees
            .findOneAndUpdate(
              { _id: key, version: old.version },
              {
                $set: { ...patch, updatedBy: s.user._id },
                $inc: { version: 1 },
              },
              { new: true, runValidators: true },
            )
            .lean<Employee>()
        : (
            await this.employees
              .create({
                ...patch,
                ...(image && { image, hasImage: true }),
                companyId,
                _id: key,
                createdBy: s.user._id,
                updatedBy: s.user._id,
              })
              .catch((error: unknown) => {
                if ((error as { code?: number }).code === 11000)
                  throw new ConflictException(
                    'This employee reference or user link already exists in this company.',
                  );
                throw error;
              })
          ).toObject();
      if (!saved) throw stale();
      await this.hr.audit(
        s,
        saved,
        !old
          ? source
            ? 'created from user'
            : 'created'
          : 'active' in patch
            ? patch.active
              ? 'restored'
              : 'archived'
            : 'updated',
        old
          ? Object.fromEntries(
              Object.keys(patch).map((k) => [k, old[k as keyof Employee]]),
            )
          : undefined,
        patch,
      );
      return this.read(s, key);
    });
    if ('active' in values) await this.refreshDiscussion(result._id);
    return result;
  }

  async image(s: WorkScope, ref: string) {
    const e = await this.hr.employee(s, ref);
    const saved = await this.employees.findById(e._id).select('+image').exec();
    if (!saved?.image) throw missing();
    return saved.image;
  }
  private profileImage(buffer: Buffer) {
    return sharp(buffer, { limitInputPixels: 25000000 })
      .rotate()
      .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer()
      .catch(() => invalid('image', 'Invalid image.'));
  }
  async changeImage(
    s: WorkScope,
    ref: string,
    revision: unknown,
    file?: UploadedImage,
    remove = false,
  ) {
    const e = await this.hr.employee(s, ref);
    if (!this.hr.rights(s, e).write) throw denied();
    if (String(e.version) !== revision) throw stale();
    let image: Buffer | undefined;
    if (!remove) {
      if (!file) invalid('image', 'Select an image.');
      validateBlogImage(file);
      image = await this.profileImage(file.buffer);
    }
    const updated = await this.employees.updateOne(
      { _id: e._id, version: e.version },
      {
        $set: {
          updatedBy: s.user._id,
          hasImage: !remove,
          ...(!remove && { image }),
        },
        ...(remove && { $unset: { image: 1 } }),
        $inc: { version: 1 },
      },
    );
    if (!updated.matchedCount) throw stale();
    await this.hr.audit(s, e, remove ? 'image removed' : 'image updated');
    return this.read(s, ref);
  }
}
