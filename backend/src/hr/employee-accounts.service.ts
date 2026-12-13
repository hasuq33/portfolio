import { ConflictException, Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { Types } from 'mongoose';
import type { User } from '../schemas/user.schema';
import type { Company } from '../schemas/company.schema';
import type { Partner } from '../schemas/partner.schema';
import { CommonService } from '../common/common.service';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { WorkConfiguration } from '../projects/work-configuration.service';
import { WorkScope, denied } from '../projects/work.policy';
import {
  choice,
  eq,
  id,
  includesId,
  input,
  invalid,
  stale,
  version,
} from '../projects/work.validation';
import type { Employee } from './hr.schemas';
import { HrPolicy } from './hr.policy';
import { EmployeesService } from './employees.service';

@Injectable()
export class EmployeeAccounts {
  constructor(
    private readonly hr: HrPolicy,
    private readonly staff: EmployeesService,
    private readonly locks: WorkConfiguration,
    private readonly common: CommonService,
    private readonly users: UsersService,
    private readonly auth: AuthService,
  ) {}
  private get accounts() {
    return this.hr.db.model<User>('User');
  }
  private async match(s: WorkScope, e: Employee) {
    const access = this.hr.rights(s, e);
    if (!access.accounts || !e.active || e.userId) throw denied();
    const email = e.workEmail;
    if (!email || !isEmail(email))
      invalid('workEmail', 'Save a valid work email before granting access.');
    const [users, partner, company] = await Promise.all([
      this.accounts
        .find({ $or: [{ email }, { login: email }] })
        .collation({ locale: 'en', strength: 2 })
        .select('+provisionedEmployeeId')
        .limit(2),
      this.hr.db
        .model<Partner>('Partner')
        .findOne({ email })
        .collation({ locale: 'en', strength: 2 })
        .lean(),
      this.hr.db
        .model<Company>('Company')
        .findById(e.companyId)
        .select('name')
        .lean(),
    ]);
    const account = users[0];
    const owned = account && eq(account.provisionedEmployeeId, e._id);
    const blocked = () =>
      new ConflictException(
        'An existing identity requires review by the user administrator.',
      );
    if (!company || users.length > 1) throw blocked();
    if (account) {
      if (
        account.email !== email ||
        (!owned && account.status !== 'active') ||
        (!account.allowedToAllCompanies &&
          !includesId(account.companyIds, e.companyId)) ||
        (account.partnerId && !eq(account.partnerId, partner?._id)) ||
        (await this.hr.employees.exists({
          userId: account._id,
          companyId: e.companyId,
          _id: { $ne: e._id },
        }))
      )
        throw blocked();
    }
    if (
      partner &&
      !eq(account?.partnerId, partner._id) &&
      (partner.companyName !== company.name ||
        (await this.accounts.exists({ partnerId: partner._id })))
    )
      throw blocked();
    return { account, partner, company, email, owned };
  }
  async preview(s: WorkScope, ref: string) {
    const e = await this.hr.employee(s, ref);
    const { account, partner, email, owned } = await this.match(s, e);
    return {
      email,
      version: e.version,
      contact: partner ? { _id: partner._id, name: partner.name, email } : null,
      user: account
        ? {
            _id: account._id,
            name: account.name,
            login: account.login,
            accountType: account.accountType ?? 'internal',
            reactivate: owned && account.status === 'inactive',
          }
        : null,
    };
  }
  async apply(s: WorkScope, ref: string, raw: unknown) {
    const d = input(raw, [
      'action',
      'version',
      'confirmEmail',
      'userId',
      'contactId',
    ]);
    const action = choice(d.action, 'action', [
      'portal',
      'internal',
      'link',
      'revoke',
      'resend',
    ]);
    const first = await this.hr.employee(s, ref);
    const result = await this.locks.locked(first.companyId, async () => {
      const e = await this.hr.employee(s, ref),
        access = this.hr.rights(s, e);
      if (!access.accounts) throw denied();
      if (action === 'revoke') {
        if (!access.revoke) throw denied();
        if (!e.userId) return this.staff.read(s, ref);
        version(d, e);
        if (!eq(e.userId, d.userId)) throw stale();
        const changed = await this.hr.employees.updateOne(
          { _id: e._id, version: e.version, userId: e.userId },
          {
            $unset: { userId: 1, contactId: 1, invitation: 1 },
            $inc: { version: 1 },
            $set: { updatedBy: s.user._id },
          },
        );
        if (!changed.matchedCount) throw stale();
        const hasOther = await this.hr.employees.exists({ userId: e.userId });
        // Only an account created by this employee action, with no separate
        // business entitlements, may be suspended by unlinking the employee.
        const disabled = hasOther
          ? false
          : await this.accounts.findOneAndUpdate(
              {
                _id: e.userId,
                provisionedEmployeeId: e._id,
                groupIds: { $size: 0 },
                companyIds: [e.companyId],
                allowedToAllCompanies: { $ne: true },
              },
              {
                $set: { status: 'inactive' },
                $inc: { authVersion: 1 },
                $unset: {
                  passwordResetTokenHash: 1,
                  passwordResetExpiresAt: 1,
                },
              },
            );
        await this.hr.audit(
          s,
          e,
          'access revoked',
          { userId: e.userId, contactId: e.contactId },
          { accountSuspended: !!disabled },
        );
        return this.staff.read(s, ref);
      }
      if (!e.active || !e.workEmail || d.confirmEmail !== e.workEmail)
        invalid('workEmail', 'Confirm the saved work email.');
      if (action === 'resend') {
        version(d, e);
        if (!access.grant || !e.userId || !eq(e.userId, d.userId))
          throw denied();
        if (e.invitation !== 'failed') throw denied();
        await this.inviteAccount(s, e);
        const queued = await this.hr.employees
          .findOneAndUpdate(
            { _id: e._id, version: e.version, userId: e.userId },
            {
              $set: { invitation: 'pending', updatedBy: s.user._id },
              $inc: { version: 1 },
            },
            { new: true },
          )
          .lean<Employee>();
        if (!queued) throw stale();
        return { send: queued };
      }
      if (action === 'link' ? !access.link : !access.grant) throw denied();
      if (action === 'internal' && !access.internal) throw denied();
      if (e.userId) {
        const current = await this.accounts
          .findById(e.userId)
          .select('+provisionedEmployeeId');
        if (
          current &&
          ((action === 'link' && eq(e.userId, d.userId)) ||
            (action === current.accountType &&
              eq(current.provisionedEmployeeId, e._id)))
        )
          return this.staff.read(s, ref);
        throw stale();
      }
      version(d, e);
      const { account, partner, email, company, owned } = await this.match(
        s,
        e,
      );
      if (partner ? !eq(partner._id, d.contactId) : !!d.contactId)
        throw stale();
      if (account) {
        if (action !== 'link' || !eq(account._id, d.userId))
          throw new ConflictException(
            'Review and explicitly link the existing user.',
          );
        if (account.accountType !== 'portal' && !access.internal)
          throw denied();
      } else if (action === 'link' || d.userId) throw stale();
      const contactId = partner
        ? partner._id
        : id(
            (
              (await this.common.create('Partner', {
                email,
                name: e.name,
                companyName: company.name,
                phone: e.workPhone,
              })) as { _id: Types.ObjectId }
            )._id,
          );
      let userId: Types.ObjectId;
      let invite = false;
      if (account) {
        userId = account._id;
        invite = !!owned && account.status === 'inactive';
        if (
          invite &&
          (!access.grant ||
            account.groupIds.length ||
            account.allowedToAllCompanies ||
            account.companyIds.length !== 1)
        )
          throw denied();
        const linked = await this.accounts.updateOne(
          {
            _id: userId,
            email,
            status: account.status,
            $or: [{ partnerId: null }, { partnerId: contactId }],
          },
          {
            $set: { partnerId: contactId, ...(invite && { status: 'active' }) },
          },
        );
        if (!linked.matchedCount) throw stale();
      } else {
        userId = await this.users.createForEmployee(
          e.name,
          email,
          e.companyId,
          contactId,
          e._id,
          action === 'portal' ? 'portal' : 'internal',
        );
        invite = true;
      }
      const saved = await this.hr.employees
        .findOneAndUpdate(
          { _id: e._id, version: e.version, userId: null, active: true },
          {
            $set: {
              userId,
              contactId,
              updatedBy: s.user._id,
              ...(invite && { invitation: 'pending' }),
            },
            $inc: { version: 1 },
          },
          { new: true },
        )
        .lean<Employee>();
      if (!saved) throw stale();
      await this.hr.audit(s, e, 'account ' + action, undefined, {
        userId,
        contactId,
      });
      return invite ? { send: saved } : this.staff.read(s, ref);
    });
    // Recheck existing subscribers immediately on link changes, outside the lease.
    if (action !== 'resend') await this.staff.refreshDiscussion(first._id);
    // Never hold the project write lease during network delivery.
    return 'send' in result ? this.invite(s, result.send) : result;
  }
  private async inviteAccount(s: WorkScope, e: Employee) {
    const account = await this.accounts.findOne({
      _id: e.userId,
      provisionedEmployeeId: e._id,
      email: e.workEmail,
      status: 'active',
      groupIds: { $size: 0 },
      companyIds: [e.companyId],
      allowedToAllCompanies: { $ne: true },
    });
    if (
      !account ||
      (account.accountType !== 'portal' && !this.hr.rights(s, e).internal)
    )
      throw denied();
    return account;
  }
  private async invite(s: WorkScope, e: Employee) {
    const account = await this.inviteAccount(s, e);
    const accepted = await this.auth.sendSetupLink(account, true);
    const invitation = accepted ? 'accepted' : 'failed';
    await this.hr.employees.updateOne(
      { _id: e._id, userId: account._id, invitation: 'pending' },
      { $set: { invitation, updatedBy: s.user._id }, $inc: { version: 1 } },
    );
    await this.hr.audit(s, e, 'invitation ' + invitation, undefined, {
      userId: account._id,
    });
    return this.staff.read(s, e._id);
  }
}
