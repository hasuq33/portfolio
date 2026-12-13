import { ConflictException, Injectable } from '@nestjs/common';
import type { Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import type { Company } from '../schemas/company.schema';
import type { Partner } from '../schemas/partner.schema';
import { WorkScope, denied } from '../projects/work.policy';
import { id, includesId } from '../projects/work.validation';
import { HrPolicy } from './hr.policy';

type Source = Awaited<ReturnType<UsersService['forEmployment']>>;

@Injectable()
export class UserEmployeesService {
  constructor(
    private readonly hr: HrPolicy,
    private readonly users: UsersService,
  ) {}

  // Intersect all permissions in the same company, not the combined app menu.
  async scope(s: WorkScope, ref: unknown) {
    const readable = s.companies.filter(
      (c) => this.hr.companyRights(s, c).viewUser,
    );
    if (!readable.length) throw denied();
    const user = await this.users.forEmployment(id(ref, 'userId'), readable);
    const companies = readable.filter(
      (c) => user.allowedToAllCompanies || includesId(user.companyIds, c),
    );
    return { user, companies };
  }

  private canCreate(s: WorkScope, user: Source, company: Types.ObjectId) {
    const a = this.hr.companyRights(s, company);
    return (
      user.status === 'active' &&
      a.viewUser &&
      a.create &&
      a.accounts &&
      a.link &&
      (user.accountType === 'portal' || a.internal)
    );
  }

  private async profile(user: Source) {
    // partnerId is optional. An email or a name alone isn't an identity link.
    const contact = user.partnerId
      ? await this.hr.db
          .model<Partner>('Partner')
          .findById(user.partnerId)
          .select('name email phone')
          .lean()
      : null;
    if (user.partnerId && !contact)
      throw new ConflictException(
        'Review the missing contact on this User before linking an employee.',
      );
    return {
      name: user.name || contact?.name || user.login || '',
      workEmail: user.email || contact?.email || '',
      workPhone: user.phone || contact?.phone || '',
      department: user.department || '',
      jobPosition: user.jobTitle || '',
      joiningDate: user.joinedAt?.toISOString().slice(0, 10) ?? '',
      contactName: contact?.name || contact?.email,
    };
  }

  async summary(s: WorkScope, ref: string) {
    const { user, companies } = await this.scope(s, ref);
    const [existing, choices] = await Promise.all([
      this.hr.employees
        .find({ userId: user._id, companyId: { $in: companies } })
        .select('companyId active version')
        .lean(),
      this.hr.db
        .model<Company>('Company')
        .find({ _id: { $in: companies }, active: true })
        .select('name')
        .sort({ name: 1 })
        .lean(),
    ]);
    const linked = new Map(existing.map((e) => [String(e.companyId), e]));
    const eligible = choices.filter(
      (c) => !linked.has(String(c._id)) && this.canCreate(s, user, c._id),
    );
    const preferred = user.companyIds.find((c) =>
      eligible.some((option) => option._id.equals(c)),
    );
    const restore = choices.flatMap((c) => {
      const record = linked.get(String(c._id));
      return record && !record.active && this.hr.companyRights(s, c._id).archive
        ? [{ _id: record._id, version: record.version, companyName: c.name }]
        : [];
    });
    return {
      count: existing.length,
      singleId: existing.length === 1 ? existing[0]._id : undefined,
      restore,
      companies: eligible,
      ...(eligible.length && {
        defaults: {
          ...(await this.profile(user)),
          companyId: preferred ?? eligible[0]._id,
          login: user.login,
          hasAvatar: !!user.hasAvatar,
        },
      }),
    };
  }

  // Called inside the Employee write lease. Never rely on a previous dialog preview.
  async prepare(s: WorkScope, ref: string, companyId: Types.ObjectId) {
    const { user, companies } = await this.scope(s, ref);
    if (
      !includesId(companies, companyId) ||
      !this.canCreate(s, user, companyId)
    )
      throw denied();
    const duplicate = await this.hr.employees
      .findOne({ userId: user._id, companyId })
      .select('active')
      .lean();
    if (duplicate)
      throw new ConflictException(
        duplicate.active
          ? 'This user already has an employee in this company.'
          : 'An archived employee already exists. Restore it instead.',
      );
    const profile = await this.profile(user);
    const image = user.hasAvatar
      ? (await this.users.getAvatar(String(user._id))).buffer
      : undefined;
    return { userId: user._id, contactId: user.partnerId, profile, image };
  }
}
