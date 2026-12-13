import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import {
  Connection,
  FilterQuery,
  HydratedDocument,
  Model,
  Types,
} from 'mongoose';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AccessService } from '../access/access.service';
import { ModelPermission } from '../access/access.constants';
import { User } from '../schemas/user.schema';
import type { Group } from '../schemas/groups.schema';
import { validationExceptionFactory } from '../common/validation-exception.factory';
import { buildModelQuery, ModelSearchOptions } from '../common/model-query';
import {
  CreateCrmLeadDto,
  UpdateCrmLeadDto,
  CrmStageDto,
  CrmTagDto,
  ConvertLeadDto,
  UpdateOpportunityStatusDto,
  MoveOpportunityDto,
  CrmSalesTeamDto,
  CrmLostReasonDto,
  CreateCrmInquiryDto,
} from './dto/crm.dto';
import { CrmStageSeeder } from './crm-stage.seeder';
import { CrmStatus, CrmType, type CrmLead } from './schemas/crm-lead.schema';
import type { CrmStage } from './schemas/crm-stage.schema';
import type { CrmTag } from './schemas/crm-tag.schema';
import type { CrmSalesTeam } from './schemas/crm-sales-team.schema';
import {
  activeRecord,
  addCurrencyAmount,
  crmSearchFields,
  defaultRecordFilter,
  defaultStageState,
  emptyTotals,
  isWonStage,
  openStageFilter,
  stageApplicability,
  wonStageFilter,
  type CrmId,
  type StageTotals,
} from './crm-workflow';

type CrmRecord = Pick<CrmLead, 'companyId'> &
  Partial<Omit<CrmLead & CrmStage & CrmTag & CrmSalesTeam, 'companyId'>> & {
    _id: Types.ObjectId;
    updatedAt: Date;
  };
type CrmInput = {
  companyId?: string;
  type?: CrmLead['type'];
  userId?: CrmId | null;
  salesTeamId?: CrmId | null;
  stageId?: CrmId | null;
  tagIds?: CrmId[];
  dateDeadline?: string | null;
  version?: number;
  active?: boolean;
  memberIds?: CrmId[];
  teamLeaderId?: CrmId;
  salesTeamIds?: CrmId[];
  useLeads?: boolean;
  useOpportunities?: boolean;
  isWon?: boolean;
  probability?: number;
};
type PipelineRow = Pick<CrmRecord, '_id'> & Record<string, unknown>;
type StageRef = Pick<CrmStage, 'probability' | 'isWon' | 'seedKey'> & {
  _id: Types.ObjectId;
  updatedAt: Date;
};
type Assignment = { salesTeamId?: CrmId | null; userId?: CrmId | null };
const normalizedId = (value: unknown): string => {
  if (typeof value === 'string') return value.toLowerCase();
  return value instanceof Types.ObjectId ? value.toHexString() : '';
};
const sameId = (a: unknown, b: unknown) => normalizedId(a) === normalizedId(b);
const configModels = ['CrmStage', 'CrmSalesTeam', 'CrmLostReason'];
const crmDtos = {
  CrmLead: CreateCrmLeadDto,
  CrmStage: CrmStageDto,
  CrmTag: CrmTagDto,
  CrmSalesTeam: CrmSalesTeamDto,
  CrmLostReason: CrmLostReasonDto,
};

export interface CrmContext {
  user: HydratedDocument<User>;
  companyId?: string;
}
export interface CrmRequest {
  user: HydratedDocument<User>;
  headers: Record<string, string | string[] | undefined>;
}
export const crmContext = (request: CrmRequest): CrmContext => ({
  user: request.user,
  companyId: Array.isArray(request.headers['x-company-id'])
    ? request.headers['x-company-id'][0]
    : request.headers['x-company-id'],
});
export const isCrmModel = (model: string): model is keyof typeof crmDtos =>
  Object.hasOwn(crmDtos, model);

export interface PipelineSearchOptions extends Pick<
  ModelSearchOptions,
  'domain' | 'order' | 'offset' | 'search'
> {
  lane?: string | null;
  salesTeamId?: string;
}

@Injectable()
export class CrmService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly access: AccessService,
    private readonly seeder: CrmStageSeeder,
    private readonly config: ConfigService,
  ) {}
  private model(name: string): Model<CrmRecord> {
    if (!isCrmModel(name)) throw new BadRequestException('Unknown CRM model.');
    return this.connection.model<CrmRecord>(name);
  }
  private id(value: unknown) {
    if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value))
      throw new BadRequestException('Invalid record ID.');
    return new Types.ObjectId(value);
  }
  private async scope(context: CrmContext, permission: ModelPermission) {
    const ids = await this.access.permittedCompanyIds(
      context.user,
      'leads',
      permission,
      context.companyId,
    );
    if (!ids.length)
      throw new ForbiddenException(
        `You do not have ${permission} access to CRM in any allowed company.`,
      );
    return { companyId: { $in: ids } };
  }
  private async administratorCompanies(context: CrmContext) {
    const group = await this.connection
      .model('Group')
      .findOne({
        _id: { $in: context.user.groupIds ?? [] },
        name: 'Administrator',
        active: true,
      })
      .select('companyIds')
      .lean<{ companyIds: Types.ObjectId[] }>();
    return group?.companyIds ?? [];
  }
  private async managedTeams(context: CrmContext, permission: ModelPermission) {
    if (permission !== 'read' && permission !== 'write') return [];
    const companies = await this.access.permittedCompanyIds(
      context.user,
      'crm_team',
      'read',
      context.companyId,
    );
    if (!companies.length) return [];
    const writable =
      permission === 'write'
        ? await this.access.permittedCompanyIds(
            context.user,
            'crm_team',
            'write',
            context.companyId,
          )
        : companies;
    const ids = companies.filter((id) =>
      writable.some((other) => other.equals(id)),
    );
    return this.model('CrmSalesTeam').distinct('_id', {
      companyId: { $in: ids },
      teamLeaderId: context.user._id,
      active: true,
    });
  }
  private async ownership(
    context: CrmContext,
    permission: ModelPermission = 'read',
  ) {
    const [admins, teams] = await Promise.all([
      this.administratorCompanies(context),
      this.managedTeams(context, permission),
    ]);
    return {
      $or: [
        { userId: context.user._id },
        { companyId: { $in: admins } },
        { salesTeamId: { $in: teams } },
      ],
    };
  }
  /** Inverse of ownership() for mentions, followers and activity assignees.
   * A team member is not automatically allowed to see a colleague's deal.
   * Resolve grants in batches, including grants split across separate groups.
   */
  async communicationParticipants(
    record: Pick<CrmRecord, 'companyId' | 'userId' | 'salesTeamId'>,
    options: { ids?: Types.ObjectId[]; responsible?: boolean } = {},
  ) {
    const { companyId, userId, salesTeamId } = record;
    const [groups, team] = await Promise.all([
      this.connection
        .model<Group>('Group')
        .find({ active: true, companyIds: companyId })
        .select('name modelAccess')
        .lean(),
      salesTeamId
        ? this.model('CrmSalesTeam')
            .findOne({ _id: salesTeamId, companyId, active: true })
            .select('teamLeaderId')
            .lean()
        : null,
    ]);
    const grants = (
      model: 'leads' | 'crm_team',
      permission: 'read' | 'write',
    ) => ({
      groupIds: {
        $in: groups
          .filter((g) =>
            g.modelAccess.some((m) => m.model === model && m[permission]),
          )
          .map((g) => g._id),
      },
    });
    const required = (model: 'leads' | 'crm_team') => [
      grants(model, 'read'),
      ...(options.responsible ? [grants(model, 'write')] : []),
    ];
    return this.connection
      .model<User>('User')
      .find({
        status: 'active',
        ...(options.ids && { _id: { $in: options.ids } }),
        $and: [
          { $or: [{ companyIds: companyId }, { allowedToAllCompanies: true }] },
          ...required('leads'),
          {
            $or: [
              {
                groupIds: {
                  $in: groups
                    .filter((g) => g.name === 'Administrator')
                    .map((g) => g._id),
                },
              },
              ...(userId ? [{ _id: userId }] : []),
              ...(team?.teamLeaderId
                ? [{ _id: team.teamLeaderId, $and: required('crm_team') }]
                : []),
            ],
          },
        ],
      })
      .select('name login')
      .sort({ name: 1, _id: 1 })
      .lean<{ _id: Types.ObjectId; name: string; login: string }[]>();
  }
  // Authorize the page as a set. Neither a supplied record id nor the client's
  // ability to move a pipeline card proves access to its activities.
  async activityTargets(context: CrmContext, refs: Types.ObjectId[]) {
    const companyId = await this.requireCompany(
      context,
      context.companyId,
      'read',
    );
    const [owned, writable, grants] = await Promise.all([
      this.ownership(context),
      this.ownership(context, 'write'),
      this.access.permittedCompanyIds(
        context.user,
        'leads',
        'write',
        String(companyId),
      ),
    ]);
    const filter = { companyId, _id: { $in: refs } };
    const db = this.model('CrmLead');
    const [readable, editable] = await Promise.all([
      db.distinct('_id', { $and: [filter, owned] }),
      grants.length
        ? db.distinct('_id', {
            $and: [filter, writable, { active: { $ne: false } }],
          })
        : [],
    ]);
    const allowed = new Set(editable.map(String));
    return {
      companyId,
      records: readable.map((ref) => ({
        _id: ref,
        canSchedule: allowed.has(String(ref)),
      })),
    };
  }
  private async teamVisibility(context: CrmContext) {
    return {
      $or: [
        { companyId: { $in: await this.administratorCompanies(context) } },
        { teamLeaderId: context.user._id },
        { memberIds: context.user._id },
      ],
    };
  }
  private async readableModelFilter(model: string, context: CrmContext) {
    if (model === 'CrmSalesTeam') return this.teamVisibility(context);
    if (model === 'CrmStage') {
      const admins = await this.administratorCompanies(context);
      const teams = await this.model('CrmSalesTeam').distinct('_id', {
        ...(await this.scope(context, 'read')),
        $or: [
          { teamLeaderId: context.user._id },
          { memberIds: context.user._id },
        ],
      });
      return {
        $or: [
          { companyId: { $in: admins } },
          stageApplicability(),
          { salesTeamIds: { $in: teams } },
        ],
      };
    }
    return {};
  }
  private async isAdministrator(
    context: CrmContext,
    companyId: Types.ObjectId,
  ) {
    return (await this.administratorCompanies(context)).some((id) =>
      id.equals(companyId),
    );
  }
  private async requireConfigAdmin(
    context: CrmContext,
    companyId: Types.ObjectId,
  ) {
    if (!(await this.isAdministrator(context, companyId)))
      throw new ForbiddenException(
        'Only company administrators can manage CRM configuration.',
      );
  }
  async configurationAccess(context: CrmContext) {
    const admins = await this.administratorCompanies(context);
    const permissions = await Promise.all(
      (['read', 'create', 'write', 'delete'] as const).map(
        async (permission) => {
          const companies = await this.access.permittedCompanyIds(
            context.user,
            'leads',
            permission,
            context.companyId,
          );
          return [
            permission,
            permission === 'read'
              ? companies.length > 0
              : companies.some((id) =>
                  admins.some((admin) => admin.equals(id)),
                ),
          ] as const;
        },
      ),
    );
    return Object.fromEntries(permissions);
  }
  private async reserveStage(stage: StageRef, companyId: Types.ObjectId) {
    const result = await this.model('CrmStage').updateOne(
      { _id: stage._id, companyId, active: true, updatedAt: stage.updatedAt },
      { $set: { everReferenced: true } },
      { timestamps: false },
    );
    if (!result.matchedCount)
      throw new ConflictException(
        'The stage changed. Refresh and choose a stage again.',
      );
  }
  private async dto<T extends object>(
    ctor: new () => T,
    raw: unknown,
    partial = false,
  ) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadRequestException('Expected a record object.');
    // Optional clearing is allowed only for nullable references/date, not required/numeric fields.
    const nullable = [
      'userId',
      'stageId',
      'salesTeamId',
      'lostReasonId',
      'dateDeadline',
    ];
    for (const [field, value] of Object.entries(raw)) {
      if (value === null && !nullable.includes(field))
        throw new BadRequestException({
          message: 'The submitted data is invalid.',
          errors: [{ field, message: `${field} cannot be null.` }],
        });
    }
    const data = plainToInstance(ctor, raw);
    const errors = await validate(data, {
      whitelist: true,
      forbidNonWhitelisted: true,
      skipMissingProperties: partial,
    });
    if (errors.length) throw validationExceptionFactory(errors);
    return Object.fromEntries(
      Object.entries(data).filter(([, v]) => v !== undefined),
    ) as T;
  }
  private async requireCompany(
    context: CrmContext,
    id: unknown,
    permission: ModelPermission,
  ) {
    const scope = await this.scope(context, permission);
    const companyId = this.id(id);
    if (!scope.companyId.$in.some((item) => item.equals(companyId)))
      throw new ForbiddenException('You do not have access to this company.');
    if (
      !(await this.connection
        .model('Company')
        .exists({ _id: companyId, active: true }))
    )
      throw new BadRequestException('Choose an active company.');
    return companyId;
  }
  private eligibleUsers(companyId: Types.ObjectId) {
    return {
      status: 'active',
      $or: [{ companyIds: companyId }, { allowedToAllCompanies: true }],
    };
  }
  private async relations(record: {
    companyId: Types.ObjectId;
    tagIds?: CrmId[];
  }) {
    const companyId = record.companyId;
    if (record.tagIds?.length) {
      const count = await this.model('CrmTag')
        .countDocuments({ _id: { $in: record.tagIds }, companyId })
        .exec();
      if (count !== record.tagIds.length)
        this.fieldError('tagIds', 'All tags must belong to this company.');
    }
  }
  private async teamForAssignment(
    companyId: Types.ObjectId,
    teamId: CrmId,
    type: CrmType,
  ) {
    const team = await this.model('CrmSalesTeam')
      .findOne({
        _id: teamId,
        companyId,
        active: true,
        [type === CrmType.Lead ? 'useLeads' : 'useOpportunities']: true,
      })
      .lean();
    if (!team)
      this.fieldError(
        'salesTeamId',
        `Choose an active team in this company that handles ${type === CrmType.Lead ? 'leads' : 'opportunities'}.`,
      );
    return team;
  }
  private async validateAssignment(
    companyId: Types.ObjectId,
    data: Assignment,
    type: CrmType,
    context: CrmContext,
    previous?: CrmRecord,
  ) {
    const admin = await this.isAdministrator(context, companyId);
    const managed = admin ? [] : await this.managedTeams(context, 'write');
    const manages = (id: unknown) => managed.some((team) => sameId(team, id));
    if (
      !admin &&
      previous &&
      !sameId(previous.userId, context.user._id) &&
      !(manages(previous.salesTeamId) && manages(data.salesTeamId))
    ) {
      throw new ForbiddenException(
        'Assignments for other salespeople must stay within your managed teams.',
      );
    }
    const team = data.salesTeamId
      ? await this.teamForAssignment(companyId, data.salesTeamId, type)
      : null;
    if (
      team &&
      !admin &&
      !sameId(team.teamLeaderId, context.user._id) &&
      !team.memberIds?.some((id) => sameId(id, context.user._id))
    ) {
      this.fieldError('salesTeamId', 'Choose a sales team you belong to.');
    }
    if (
      !admin &&
      !sameId(data.userId, context.user._id) &&
      !(
        team &&
        manages(team._id) &&
        (!previous || manages(previous.salesTeamId))
      )
    ) {
      throw new ForbiddenException(
        'You can assign this record only to yourself or within a team you manage.',
      );
    }
    if (
      data.userId &&
      !(await this.connection.model('User').exists({
        _id: data.userId,
        ...this.eligibleUsers(companyId),
      }))
    )
      this.fieldError(
        'userId',
        'Choose an active salesperson with access to this company.',
      );
    if (
      team &&
      data.userId &&
      !sameId(team.teamLeaderId, data.userId) &&
      !team.memberIds?.some((id) => sameId(id, data.userId))
    ) {
      this.fieldError(
        'userId',
        'The salesperson must be a member or leader of the selected team.',
      );
    }
  }
  private async validateConfiguration(
    model: string,
    companyId: Types.ObjectId,
    data: CrmInput,
    old?: CrmRecord,
  ) {
    if (model === 'CrmSalesTeam') {
      const leader = data.teamLeaderId ?? old?.teamLeaderId;
      if (
        (!old || 'teamLeaderId' in data) &&
        (!leader ||
          !(await this.connection.model('User').exists({
            _id: leader,
            ...this.eligibleUsers(companyId),
          })))
      )
        this.fieldError(
          'teamLeaderId',
          'Choose an active team leader from this company.',
        );
      const members = data.memberIds ?? old?.memberIds ?? [];
      const ids = [...new Set(members.map(String))];
      if (
        (!old || 'memberIds' in data) &&
        ids.length &&
        (await this.connection.model('User').countDocuments({
          _id: { $in: ids },
          ...this.eligibleUsers(companyId),
        })) !== ids.length
      )
        this.fieldError(
          'memberIds',
          'All team members must be active users in this company.',
        );
      if (
        (data.useLeads ?? old?.useLeads ?? true) === false &&
        (data.useOpportunities ?? old?.useOpportunities ?? true) === false
      )
        this.fieldError(
          'useOpportunities',
          'Enable leads, opportunities, or both.',
        );
      if (old && ('teamLeaderId' in data || 'memberIds' in data)) {
        const allowed = new Set([...ids, String(leader)]);
        const removed = [old.teamLeaderId, ...(old.memberIds ?? [])].filter(
          (id) => id && !allowed.has(String(id)),
        );
        if (
          removed.length &&
          (await this.model('CrmLead').exists({
            salesTeamId: old._id,
            ...activeRecord,
            status: CrmStatus.Open,
            userId: { $in: removed },
          }))
        )
          this.fieldError(
            'memberIds',
            'Reassign open CRM records before removing their salesperson from this team.',
          );
      }
    }
    if (model === 'CrmStage' && data.salesTeamIds?.length) {
      const ids = [...new Set(data.salesTeamIds.map(String))];
      if (
        (await this.model('CrmSalesTeam').countDocuments({
          _id: { $in: ids },
          companyId,
          active: true,
        })) !== ids.length
      )
        this.fieldError(
          'salesTeamIds',
          'Choose active teams from the stage’s company.',
        );
    }
  }
  private fieldError(field: string, message: string): never {
    throw new BadRequestException({
      message: 'The submitted data is invalid.',
      errors: [{ field, message }],
    });
  }
  private async present(record: CrmRecord, context: CrmContext) {
    const access = await this.access.getModelAccess(
      context.user,
      'leads',
      String(record.companyId),
    );
    const result = { ...record, _access: { ...access } };
    if (!record.type) return result;
    const admin = await this.isAdministrator(context, record.companyId);
    const owner = sameId(record.userId, context.user._id);
    const manager =
      !admin &&
      Boolean(record.salesTeamId) &&
      (
        await this.managedTeams(
          { ...context, companyId: String(record.companyId) },
          'write',
        )
      ).some((id) => sameId(id, record.salesTeamId));
    const stage = record.stageId
      ? await this.model('CrmStage')
          .findOne({
            _id: record.stageId,
            companyId: record.companyId,
          })
          .select('name active')
          .lean()
      : null;
    return {
      ...result,
      version: record.version ?? 0,
      active: record.active !== false,
      canAssign: access.write && (admin || manager),
      stageName: stage
        ? `${stage.name}${stage.active === false ? ' (archived)' : ''}`
        : null,
      _access: {
        ...access,
        write:
          access.write &&
          record.active !== false &&
          (admin || owner || manager),
        delete:
          access.delete && record.status !== CrmStatus.Lost && (admin || owner),
      },
    };
  }
  private async presentConfiguration(
    model: string,
    record: CrmRecord,
    context: CrmContext,
  ) {
    const result = await this.present(record, context);
    const admin = await this.isAdministrator(context, record.companyId);
    if (!admin)
      Object.assign(result._access, {
        create: false,
        write: false,
        delete: false,
      });
    if (model !== 'CrmStage') return result;
    const canDeleteStage =
      result._access.delete &&
      Boolean(
        await this.model('CrmStage').exists({
          _id: record._id,
          seedKey: { $exists: false },
          everReferenced: { $ne: true },
        }),
      ) &&
      !(await this.model('CrmLead').exists({ stageId: record._id }));
    const { seedKey, ...publicRecord } = result;
    return {
      ...publicRecord,
      isWon: isWonStage({ isWon: record.isWon, seedKey }),
      canDeleteStage,
    };
  }
  private assertVersion(record: CrmRecord, version?: number) {
    if (version !== undefined && version !== (record.version ?? 0))
      throw new ConflictException(
        'This CRM record has changed. Reload it and try again.',
      );
  }
  private versionFilter(record: CrmRecord) {
    return {
      updatedAt: record.updatedAt,
      version: record.version ?? { $exists: false },
    };
  }
  private audit(
    event: CrmLead['history'][number]['event'],
    at: Date,
    record: CrmRecord,
    changes: Record<string, unknown>,
    context: CrmContext,
  ) {
    return {
      event,
      at,
      by: context.user._id,
      fromStageId: record.stageId,
      stageId: 'stageId' in changes ? changes.stageId : record.stageId,
      fromTeamId: record.salesTeamId,
      salesTeamId:
        'salesTeamId' in changes ? changes.salesTeamId : record.salesTeamId,
      userId: 'userId' in changes ? changes.userId : record.userId,
    };
  }
  private async writeRecord(
    record: CrmRecord,
    changes: Record<string, unknown>,
    context: CrmContext,
    event?: object,
  ) {
    const saved = await this.model('CrmLead')
      .findOneAndUpdate(
        {
          $and: [
            {
              _id: record._id,
              type: record.type,
              ...activeRecord,
              ...this.versionFilter(record),
            },
            await this.scope(context, 'write'),
            await this.ownership(context, 'write'),
          ],
        },
        {
          $set: changes,
          $inc: { version: 1 },
          ...(event ? { $push: { history: event } } : {}),
        },
        { new: true, runValidators: true },
      )
      .lean()
      .exec();
    if (!saved)
      throw new ConflictException(
        'This CRM record changed or was already converted. Reload it.',
      );
    return this.present(saved, context);
  }
  async create(model: string, raw: unknown, context: CrmContext) {
    if (!isCrmModel(model)) throw new BadRequestException('Unknown CRM model.');
    const data = (await this.dto<object>(crmDtos[model], raw)) as CrmInput;
    const companyId = await this.requireCompany(
      context,
      data.companyId,
      'create',
    );
    if (configModels.includes(model)) {
      await this.requireConfigAdmin(context, companyId);
      await this.validateConfiguration(model, companyId, data);
    }
    if (model === 'CrmLead') {
      const type = data.type ?? CrmType.Lead;
      if (
        data.userId == null &&
        !(await this.isAdministrator(context, companyId))
      )
        data.userId = context.user._id;
      await this.validateAssignment(companyId, data, type, context);
      await this.seeder.ensureDefaults(companyId);
      if (!data.dateDeadline) data.dateDeadline = null;
      await this.relations({ ...data, companyId });
      if (type === CrmType.Opportunity || data.stageId) {
        const stage = await this.resolveStage(
          companyId,
          data.salesTeamId,
          data.stageId,
          'open',
        );
        await this.reserveStage(stage, companyId);
        data.stageId = stage._id;
        if (type === CrmType.Opportunity)
          Object.assign(data, {
            lastStageChangedAt: new Date(),
            probability: Math.min(
              data.probability ?? stage.probability ?? 0,
              99,
            ),
          });
      }
    }
    const created = (
      await this.model(model).create({
        ...data,
        companyId,
        ...(model === 'CrmSalesTeam'
          ? { createdBy: context.user._id, updatedBy: context.user._id }
          : {}),
      })
    ).toObject();
    return configModels.includes(model)
      ? this.presentConfiguration(model, created, context)
      : this.present(created, context);
  }
  async read(
    model: string,
    id: string,
    context: CrmContext,
    permission: ModelPermission = 'read',
  ) {
    const scope = await this.scope(context, permission);
    const filters: FilterQuery<CrmRecord>[] = [{ _id: this.id(id) }, scope];
    if (model === 'CrmLead') {
      filters.push(await this.ownership(context, permission));
      if (permission !== 'read')
        filters.push(await this.scope(context, 'read'));
    } else if (permission === 'read')
      filters.push(await this.readableModelFilter(model, context));
    const record = await this.model(model)
      .findOne({ $and: filters })
      .select(model === 'CrmStage' ? '+seedKey' : '')
      .lean()
      .exec();
    if (!record)
      throw new NotFoundException(
        'CRM record not found or unavailable in your companies.',
      );
    if (configModels.includes(model) && permission !== 'read')
      await this.requireConfigAdmin(context, record.companyId);
    if (permission !== 'read') return record;
    return configModels.includes(model)
      ? this.presentConfiguration(model, record, context)
      : this.present(record, context);
  }
  async update(model: string, id: string, raw: unknown, context: CrmContext) {
    const permission =
      configModels.includes(model) &&
      (raw as { active?: boolean } | null)?.active === false
        ? 'delete'
        : 'write';
    const old = await this.read(model, id, context, permission);
    if (
      permission === 'delete' &&
      Object.keys(raw as object).some((field) => field !== 'active')
    ) {
      await this.read(model, id, context, 'write');
    }
    if (!isCrmModel(model)) throw new BadRequestException('Unknown CRM model.');
    const data = (await this.dto<object>(
      model === 'CrmLead' ? UpdateCrmLeadDto : crmDtos[model],
      raw,
      true,
    )) as CrmInput;
    // Moving a record between companies is deliberately not part of this first CRM version.
    if (data.companyId && String(data.companyId) !== String(old.companyId))
      this.fieldError(
        'companyId',
        'The company cannot be changed after creation.',
      );
    delete data.companyId;
    if (model === 'CrmLead') {
      this.assertVersion(old, data.version);
      delete data.version;
      return this.updateRecord(old, data, context);
    }
    // ModelWorkspace can submit a complete form. Do not revalidate unchanged
    // historical relationships when renaming or archiving a record.
    const baseline = old as unknown as Record<string, unknown>;
    for (const field of Object.keys(data)) {
      if (JSON.stringify(data[field]) === JSON.stringify(baseline[field]))
        delete data[field];
    }
    // Applicability and the Won designation cannot be changed underneath a record.
    // The reservation predicate also covers races between this check and the write.
    const stagePolicyChanged =
      model === 'CrmStage' &&
      (('isWon' in data && data.isWon !== isWonStage(old)) ||
        ('salesTeamIds' in data &&
          (data.salesTeamIds ?? []).map(String).sort().join(',') !==
            (old.salesTeamIds ?? []).map(String).sort().join(',')));
    if (
      stagePolicyChanged &&
      (await this.model('CrmLead').exists({ stageId: old._id }))
    )
      throw new ConflictException(
        'This stage is in use. Create a replacement and move the records before changing the pipeline.',
      );
    if (
      configModels.includes(model) &&
      Object.keys(data).some((field) => field !== 'active')
    )
      await this.validateConfiguration(model, old.companyId, data, old);
    const result = await this.model(model)
      .findOneAndUpdate(
        {
          _id: this.id(id),
          ...(await this.scope(context, permission)),
          updatedAt: old.updatedAt,
          ...(stagePolicyChanged ? { everReferenced: { $ne: true } } : {}),
        },
        {
          $set: {
            ...data,
            ...(model === 'CrmSalesTeam'
              ? { updatedBy: context.user._id }
              : {}),
          },
        },
        { new: true, runValidators: true },
      )
      .select(model === 'CrmStage' ? '+seedKey' : '')
      .lean()
      .exec();
    if (!result)
      throw new ConflictException(
        'This record changed. Reload it before saving.',
      );
    return configModels.includes(model)
      ? this.presentConfiguration(model, result, context)
      : this.present(result, context);
  }
  async remove(model: string, id: string, context: CrmContext) {
    const record = await this.read(model, id, context, 'delete');
    if (model === 'CrmStage') {
      if (await this.model('CrmLead').exists({ stageId: record._id }))
        throw new ConflictException(
          'This stage is in use. Archive it to keep its records intact.',
        );
      const deleted = await this.model(model).findOneAndDelete({
        _id: record._id,
        updatedAt: record.updatedAt,
        seedKey: { $exists: false },
        everReferenced: { $ne: true },
      });
      if (!deleted)
        throw new ConflictException(
          'This stage is protected or changed. Refresh the stage or archive it.',
        );
      return { _id: deleted._id };
    }
    if (model !== 'CrmLead')
      throw new BadRequestException(
        'This configuration may have references. Archive it where supported.',
      );
    if (record.status === CrmStatus.Lost)
      throw new ConflictException(
        'Lost opportunities are retained for history. Reopen the record to work on it again.',
      );
    const removed = await this.model(model)
      .findOneAndDelete({
        _id: record._id,
        ...(await this.scope(context, 'delete')),
        ...(await this.ownership(context, 'delete')),
        ...this.versionFilter(record),
      })
      .exec();
    if (!removed)
      throw new ConflictException('This CRM record changed. Reload it.');
    return removed;
  }
  async search(
    model: string,
    options: ModelSearchOptions,
    context: CrmContext,
  ) {
    const scope = await this.scope(context, 'read');
    const db = this.model(model);
    const allowed = Object.keys(db.schema.paths).filter(
      (f) => !['__v', 'seedKey', 'everReferenced', 'history'].includes(f),
    );
    const searchable = model === 'CrmLead' ? crmSearchFields : ['name'];
    const query = buildModelQuery(options, allowed, searchable);
    const filter = {
      $and: [
        scope,
        query.filter,
        ...(model === 'CrmLead'
          ? [await this.ownership(context), defaultRecordFilter(options)]
          : [await this.readableModelFilter(model, context)]),
      ],
    };
    let result = db
      .find(filter)
      .sort(query.sort)
      .skip(query.offset)
      .limit(query.limit);
    if (query.fields.length) result = result.select(query.fields.join(' '));
    if (model === 'CrmLead')
      result = result
        .populate({
          path: 'userId',
          select: 'name',
          match: {
            $or: [
              { companyIds: scope.companyId },
              { allowedToAllCompanies: true },
            ],
          },
        })
        .populate({ path: 'stageId', select: 'name', match: scope })
        .populate({ path: 'salesTeamId', select: 'name', match: scope });
    else {
      if (
        model === 'CrmSalesTeam' &&
        (!query.fields.length || query.fields.includes('teamLeaderId'))
      )
        result = result.populate({
          path: 'teamLeaderId',
          select: 'name',
          match: {
            $or: [
              { companyIds: scope.companyId },
              { allowedToAllCompanies: true },
            ],
          },
        });
      if (!query.fields.length || query.fields.includes('companyId'))
        result = result.populate({
          path: 'companyId',
          select: 'name',
          match: { _id: scope.companyId },
        });
    }
    const records = await result.lean().exec();
    if (!options.withCount) return records;
    return {
      records,
      total: await db.countDocuments(filter).exec(),
      limit: query.limit,
      offset: query.offset,
    };
  }
  async pipeline(raw: PipelineSearchOptions, context: CrmContext) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadRequestException('Invalid pipeline search.');
    const { lane, salesTeamId, ...options } = raw;
    const companyId = await this.requireCompany(
      context,
      context.companyId,
      'read',
    );
    const db = this.model('CrmLead');
    const searchable = crmSearchFields;
    const query = buildModelQuery(
      { ...options, limit: 12 },
      [
        '_id',
        ...searchable,
        'companyId',
        'salesTeamId',
        'stageId',
        'userId',
        'tagIds',
        'priority',
        'dateDeadline',
        'status',
        'expectedRevenue',
        'updatedAt',
        'createdAt',
      ],
      searchable,
    );
    const admin = await this.isAdministrator(context, companyId);
    const teamId = salesTeamId === undefined ? undefined : this.id(salesTeamId);
    if (
      teamId &&
      !(await this.model('CrmSalesTeam').exists({
        $and: [{ _id: teamId, companyId }, await this.teamVisibility(context)],
      }))
    )
      throw new NotFoundException(
        'This sales team is not available in the selected company.',
      );
    const filter = {
      $and: [
        {
          companyId,
          type: CrmType.Opportunity,
          ...(teamId ? { salesTeamId: teamId } : {}),
        },
        await this.ownership(context),
        defaultRecordFilter(options),
        query.filter,
      ],
    };
    const stageModel = this.model('CrmStage');
    const activeStages = {
      companyId,
      active: true,
      ...stageApplicability(teamId),
    };
    if (lane === undefined && !(await stageModel.exists({ companyId }))) {
      await this.seeder.ensureDefaults(companyId);
    }
    if (lane !== undefined) {
      const stageId = lane === null ? null : this.id(lane);
      if (
        stageId &&
        !(await stageModel.exists({ ...activeStages, _id: stageId }))
      )
        throw new ConflictException(
          'This stage changed. Refresh the pipeline.',
        );
      const writeCompanies = await this.access.permittedCompanyIds(
        context.user,
        'leads',
        'write',
        String(companyId),
      );
      const managed = await this.managedTeams(context, 'write');
      const laneStages = stageId ?? {
        $nin: (await stageModel.find(activeStages).select('_id').lean()).map(
          (stage) => stage._id,
        ),
      };
      const laneQuery = db.find({
        $and: [filter, { stageId: laneStages }],
      });
      const fields = [
        'name',
        'contactName',
        'companyName',
        'expectedRevenue',
        'currencyCode',
        'probability',
        'userId',
        'tagIds',
        'priority',
        'dateDeadline',
        'status',
        'stageId',
        'salesTeamId',
        'updatedAt',
        'version',
      ];
      const limit = query.limit + 1;
      const sortRank =
        options.order === 'priority desc'
          ? { $indexOfArray: [['low', 'medium', 'high'], '$priority'] }
          : options.order === 'dateDeadline asc'
            ? {
                $ifNull: [
                  '$dateDeadline',
                  new Date('9999-12-31T23:59:59.999Z'),
                ],
              }
            : null;
      const rows = sortRank
        ? await db.aggregate<PipelineRow>([
            { $match: laneQuery.cast(db) as FilterQuery<CrmRecord> },
            { $set: { rank: sortRank } },
            {
              $sort: {
                rank: options.order === 'priority desc' ? -1 : 1,
                _id: 1,
              },
            },
            { $skip: query.offset },
            { $limit: limit },
            { $project: Object.fromEntries(fields.map((field) => [field, 1])) },
          ])
        : await laneQuery
            .select(fields.join(' '))
            .sort(query.sort)
            .skip(query.offset)
            .limit(limit)
            .lean<PipelineRow[]>();
      const page = rows.slice(0, query.limit).map((row) => ({
        ...row,
        version: row.version ?? 0,
        canMove:
          writeCompanies.length > 0 &&
          row.status !== CrmStatus.Lost &&
          (admin ||
            sameId(row.userId, context.user._id) ||
            managed.some((id) => sameId(id, row.salesTeamId))),
      }));
      const records = await db.populate(page, [
        {
          path: 'userId',
          select: 'name hasAvatar updatedAt',
          match: {
            $or: [{ companyIds: companyId }, { allowedToAllCompanies: true }],
          },
        },
        { path: 'tagIds', select: 'name color', match: { companyId } },
      ]);
      return {
        records,
        hasMore: rows.length > query.limit,
      };
    }
    // Aggregation does not cast domain filters automatically (e.g. salesperson IDs and dates).
    const castFilter = db.find(filter).cast(db) as FilterQuery<CrmRecord>;
    const [stages, totals, access] = await Promise.all([
      stageModel
        .find(activeStages)
        .select('name color sequence fold isWon +seedKey')
        .sort({ sequence: 1, _id: 1 })
        .lean(),
      db.aggregate<{
        _id: { stageId: Types.ObjectId | null; currencyCode: string | null };
        count: number;
        revenue: number;
      }>([
        { $match: castFilter },
        {
          $group: {
            _id: {
              stageId: '$stageId',
              currencyCode: { $ifNull: ['$currencyCode', null] },
            },
            count: { $sum: 1 },
            revenue: { $sum: '$expectedRevenue' },
          },
        },
      ]),
      this.access.getModelAccess(context.user, 'leads', String(companyId)),
    ]);
    const byStage = new Map<string, StageTotals>();
    const activeIds = new Set(stages.map((stage) => String(stage._id)));
    const fallback = emptyTotals();
    for (const total of totals) {
      const stageId = String(total._id.stageId);
      const bucket = activeIds.has(stageId)
        ? (byStage.get(stageId) ?? emptyTotals())
        : fallback;
      bucket.count += total.count;
      addCurrencyAmount(bucket, total._id.currencyCode || null, total.revenue);
      if (bucket !== fallback) byStage.set(stageId, bucket);
    }
    return {
      stages: stages.map(({ seedKey, ...stage }) => ({
        ...stage,
        isWon: isWonStage({ isWon: stage.isWon, seedKey }),
        ...(byStage.get(String(stage._id)) ?? emptyTotals()),
      })),
      fallback: fallback.count ? fallback : null,
      admin,
      canCreate: access.create,
      canManage: admin && (access.create || access.write || access.delete),
      canCreateStage: admin && access.create,
      canEditStage: admin && (access.write || access.delete),
    };
  }
  async moveOpportunity(id: string, raw: unknown, context: CrmContext) {
    const data = await this.dto(MoveOpportunityDto, raw);
    const record = await this.read('CrmLead', id, context, 'write');
    if (record.type !== CrmType.Opportunity)
      throw new NotFoundException('Opportunity not found.');
    this.assertVersion(record, data.version);
    if (new Date(data.updatedAt).getTime() !== record.updatedAt.getTime())
      throw new ConflictException(
        'This opportunity changed. Refresh the pipeline and try again.',
      );
    if (sameId(data.stageId, record.stageId)) {
      if (record.active === false || record.status === CrmStatus.Lost)
        throw new ConflictException(
          'Reopen this opportunity before changing its stage.',
        );
      await this.resolveStage(
        record.companyId,
        record.salesTeamId,
        data.stageId,
      );
      return this.present(record, context);
    }
    return this.updateRecord(record, { stageId: data.stageId }, context);
  }
  private findStage(
    companyId: Types.ObjectId,
    teamId?: CrmId | null,
    stageId?: CrmId | null,
    mode: 'open' | 'won' | 'any' = 'any',
  ) {
    return this.model('CrmStage')
      .findOne({
        $and: [
          { companyId, active: true, ...(stageId ? { _id: stageId } : {}) },
          stageApplicability(teamId),
          mode === 'open'
            ? openStageFilter
            : mode === 'won'
              ? wonStageFilter
              : {},
        ],
      })
      .select('probability isWon updatedAt +seedKey')
      .sort({ sequence: 1, _id: 1 })
      .lean<StageRef | null>();
  }
  private async resolveStage(
    companyId: Types.ObjectId,
    teamId?: CrmId | null,
    stageId?: CrmId | null,
    mode: 'open' | 'won' | 'any' = 'any',
  ) {
    const stage = await this.findStage(companyId, teamId, stageId, mode);
    if (!stage)
      this.fieldError(
        'stageId',
        stageId
          ? `Choose an active ${mode === 'open' ? 'open ' : mode === 'won' ? 'Won ' : ''}stage available to this company and sales team.`
          : `No ${mode === 'won' ? 'Won' : 'open'} stage is configured for this company and sales team.`,
      );
    return stage;
  }
  private async updateRecord(
    old: CrmRecord,
    data: CrmInput,
    context: CrmContext,
  ) {
    if (old.active === false)
      throw new ConflictException('Archived CRM records cannot be changed.');
    const teamId = 'salesTeamId' in data ? data.salesTeamId : old.salesTeamId;
    const userId = 'userId' in data ? data.userId : old.userId;
    const teamChanged = !sameId(teamId, old.salesTeamId);
    const assignmentChanged = teamChanged || !sameId(userId, old.userId);
    if (assignmentChanged)
      await this.validateAssignment(
        old.companyId,
        { salesTeamId: teamId, userId },
        old.type ?? CrmType.Lead,
        context,
        old,
      );
    if ('tagIds' in data)
      await this.relations({ ...data, companyId: old.companyId });
    if ('dateDeadline' in data && !data.dateDeadline) data.dateDeadline = null;
    const changes: Record<string, unknown> = { ...data };
    const now = new Date();
    let event: string | undefined = assignmentChanged
      ? 'assignment'
      : undefined;
    const opportunity = old.type === CrmType.Opportunity;
    const stageChanged =
      'stageId' in data && !sameId(data.stageId, old.stageId);
    if (stageChanged || (teamChanged && (opportunity || old.stageId))) {
      if (opportunity && old.status === CrmStatus.Lost)
        throw new ConflictException(
          'Reopen this opportunity before changing its stage or team.',
        );
      const mode = opportunity ? 'any' : 'open';
      const stage =
        stageChanged && data.stageId
          ? await this.resolveStage(old.companyId, teamId, data.stageId, mode)
          : ((!stageChanged && old.stageId
              ? await this.findStage(old.companyId, teamId, old.stageId, mode)
              : null) ??
            (opportunity
              ? await this.resolveStage(
                  old.companyId,
                  teamId,
                  null,
                  old.status === CrmStatus.Won && teamChanged ? 'won' : 'open',
                )
              : null));
      if (stage) await this.reserveStage(stage, old.companyId);
      if (!sameId(stage?._id, old.stageId)) {
        changes.stageId = stage?._id ?? null;
        changes.lastStageChangedAt = now;
        event = 'stage';
        if (
          opportunity &&
          stage &&
          (isWonStage(stage) || old.status === CrmStatus.Won)
        ) {
          const wasWon = old.status === CrmStatus.Won;
          const becomesWon = isWonStage(stage);
          if (!wasWon || !becomesWon) {
            Object.assign(changes, defaultStageState(stage, now));
            event = becomesWon ? 'won' : 'reopened';
          }
        } else if (
          opportunity &&
          stage?.probability != null &&
          data.probability === undefined
        ) {
          changes.probability = Math.min(stage.probability, 99);
        }
      }
    }
    if (opportunity) {
      const status = changes.status ?? old.status;
      if (status === CrmStatus.Won) changes.probability = 100;
      else if (status === CrmStatus.Lost) changes.probability = 0;
      else if (typeof changes.probability === 'number')
        changes.probability = Math.min(changes.probability, 99);
    }
    if (
      Object.entries(changes).every(
        ([key, value]) =>
          JSON.stringify(value ?? null) ===
          JSON.stringify(
            (old as unknown as Record<string, unknown>)[key] ?? null,
          ),
      )
    )
      return this.present(old, context);
    return this.writeRecord(
      old,
      changes,
      context,
      event ? this.audit(event, now, old, changes, context) : undefined,
    );
  }
  async convert(id: string, raw: unknown, context: CrmContext) {
    const data = await this.dto(ConvertLeadDto, raw);
    const lead = await this.read('CrmLead', id, context, 'write');
    if (lead.type !== CrmType.Lead)
      throw new ConflictException('This lead is already an opportunity.');
    if (lead.active === false)
      throw new ConflictException('Archived leads cannot be converted.');
    this.assertVersion(lead, data.version);
    await this.requireCompany(context, String(lead.companyId), 'write');
    const salesTeamId =
      'salesTeamId' in data ? data.salesTeamId : lead.salesTeamId;
    const userId = 'userId' in data ? data.userId : lead.userId;
    await this.validateAssignment(
      lead.companyId,
      { userId, salesTeamId },
      CrmType.Opportunity,
      context,
      lead,
    );
    await this.seeder.ensureDefaults(lead.companyId);
    const inheritedStage =
      !('stageId' in data) && lead.stageId
        ? await this.findStage(
            lead.companyId,
            salesTeamId,
            lead.stageId,
            'open',
          )
        : null;
    const stage =
      inheritedStage ??
      (await this.resolveStage(
        lead.companyId,
        salesTeamId,
        data.stageId,
        'open',
      ));
    await this.reserveStage(stage, lead.companyId);
    const now = new Date();
    const changes = {
      ...defaultStageState(stage, now),
      probability: Math.min(stage.probability ?? lead.probability ?? 0, 99),
      type: CrmType.Opportunity,
      convertedAt: now,
      convertedBy: context.user._id,
      salesTeamId: salesTeamId ?? null,
      userId: userId ?? null,
      stageId: stage._id,
      lastStageChangedAt: now,
    };
    // One conditional business-document write. The audit and conversion cannot diverge.
    return this.writeRecord(
      lead,
      changes,
      context,
      this.audit('conversion', now, lead, changes, context),
    );
  }
  async changeStatus(id: string, raw: unknown, context: CrmContext) {
    const data = await this.dto(UpdateOpportunityStatusDto, raw);
    const record = await this.read('CrmLead', id, context, 'write');
    if (record.type !== CrmType.Opportunity)
      throw new BadRequestException(
        'Convert this lead before changing its opportunity status.',
      );
    this.assertVersion(record, data.version);
    if (
      data.status === record.status ||
      (record.status !== CrmStatus.Open && data.status !== CrmStatus.Open)
    )
      throw new ConflictException(
        'Reopen a closed opportunity before marking it won or lost.',
      );
    if (
      (data.lostReason !== undefined || data.lostReasonId || data.notes) &&
      data.status !== CrmStatus.Lost
    )
      this.fieldError(
        'lostReason',
        'A lost reason is only accepted when marking an opportunity lost.',
      );
    const now = new Date();
    if (data.status === CrmStatus.Lost) {
      const reason = data.lostReasonId
        ? await this.model('CrmLostReason')
            .findOne({
              _id: data.lostReasonId,
              companyId: record.companyId,
              active: true,
            })
            .select('name')
            .lean()
        : null;
      if (data.lostReasonId && !reason)
        this.fieldError(
          'lostReasonId',
          'Choose an active lost reason from this company.',
        );
      const changes = {
        status: CrmStatus.Lost,
        probability: 0,
        dateClosed: now,
        lostAt: now,
        wonAt: null,
        lostReasonId: reason?._id ?? null,
        lostReason: reason?.name ?? data.lostReason?.trim() ?? '',
      };
      return this.writeRecord(record, changes, context, {
        ...this.audit('lost', now, record, changes, context),
        reason: changes.lostReason,
        notes: data.notes?.trim(),
      });
    }
    const mode = data.status === CrmStatus.Won ? 'won' : 'open';
    const existing = record.stageId
      ? await this.findStage(
          record.companyId,
          record.salesTeamId,
          record.stageId,
          mode,
        )
      : null;
    const stage =
      existing ??
      (await this.resolveStage(
        record.companyId,
        record.salesTeamId,
        null,
        mode,
      ));
    await this.reserveStage(stage, record.companyId);
    const changes = {
      ...defaultStageState(stage, now),
      stageId: stage._id,
      ...(!sameId(stage._id, record.stageId)
        ? { lastStageChangedAt: now }
        : {}),
    };
    return this.writeRecord(
      record,
      changes,
      context,
      this.audit(
        mode === 'won' ? 'won' : 'reopened',
        now,
        record,
        changes,
        context,
      ),
    );
  }
  async lookup(
    kind: string,
    options: ModelSearchOptions,
    context: CrmContext,
    includeInactive = false,
  ) {
    const scope = await this.scope(context, 'read');
    if (!['companies', 'users', 'stages'].includes(kind))
      throw new NotFoundException('Unknown lookup.');
    // This virtual selector is deliberately limited to equality and valid IDs.
    const teamTerms = Array.isArray(options?.domain)
      ? options.domain.filter(
          (term) => Array.isArray(term) && term[0] === 'salesTeamId',
        )
      : [];
    if (
      teamTerms.length > 1 ||
      (teamTerms.length &&
        (kind === 'companies' ||
          teamTerms[0].length !== 3 ||
          teamTerms[0][1] !== '='))
    )
      throw new BadRequestException('Invalid sales team filter.');
    const value = teamTerms[0]?.[2];
    const team =
      value == null
        ? null
        : await this.model('CrmSalesTeam')
            .findOne({
              $and: [
                { _id: this.id(value) },
                scope,
                await this.teamVisibility(context),
              ],
            })
            .lean();
    if (value != null && !team)
      throw new NotFoundException('Sales team not available.');
    const rest = teamTerms.length
      ? {
          ...options,
          domain: options.domain!.filter((term) => !teamTerms.includes(term)),
        }
      : options;
    if (kind === 'stages') {
      const isWonTerms = Array.isArray(rest?.domain)
        ? rest.domain.filter(
            (term) =>
              Array.isArray(term) &&
              term.length === 3 &&
              term[0] === 'isWon' &&
              term[1] === '=' &&
              term[2] === false,
          )
        : [];
      const query = buildModelQuery(
        isWonTerms.length
          ? {
              ...rest,
              domain: rest.domain!.filter((term) => !isWonTerms.includes(term)),
            }
          : rest,
        ['_id', 'name', 'sequence', 'active', 'isWon', 'createdAt'],
        ['name'],
      );
      return this.model('CrmStage')
        .find({
          $and: [
            scope,
            team ? { companyId: team.companyId } : {},
            stageApplicability(team?._id),
            includeInactive ? {} : { active: true },
            isWonTerms.length ? openStageFilter : {},
            query.filter,
          ],
        })
        .select('name sequence isWon +seedKey')
        .sort(query.sort)
        .skip(query.offset)
        .limit(query.limit)
        .lean()
        .then((stages) =>
          stages.map(({ _id, name, sequence, isWon, seedKey }) => ({
            _id,
            name,
            sequence,
            isWon: isWonStage({ isWon, seedKey }),
          })),
        );
    }
    const fields =
      kind === 'companies'
        ? ['_id', 'name', 'code', 'active', 'createdAt']
        : ['_id', 'name', 'status', 'createdAt'];
    const query = buildModelQuery(rest, fields, ['name']);
    const admin =
      kind === 'users'
        ? (await this.administratorCompanies(context)).filter((id) =>
            scope.companyId.$in.some((candidate) => candidate.equals(id)),
          )
        : [];
    const managed =
      kind === 'users' ? await this.managedTeams(context, 'read') : [];
    const rosters = managed.length
      ? await this.model('CrmSalesTeam')
          .find({
            _id: { $in: managed },
            ...scope,
          })
          .select('teamLeaderId memberIds')
          .lean()
      : [];
    const filter =
      kind === 'companies'
        ? { _id: scope.companyId, ...(includeInactive ? {} : { active: true }) }
        : {
            ...(includeInactive ? {} : { status: 'active' }),
            $or: [
              { companyIds: scope.companyId },
              { allowedToAllCompanies: true },
            ],
          };
    return this.connection
      .model(kind === 'companies' ? 'Company' : 'User')
      .find({
        $and: [
          filter,
          query.filter,
          ...(kind === 'users'
            ? [
                {
                  $or: [
                    {
                      _id: {
                        $in: [
                          context.user._id,
                          ...rosters.flatMap((item) =>
                            [
                              item.teamLeaderId,
                              ...(item.memberIds ?? []),
                            ].filter(Boolean),
                          ),
                        ],
                      },
                    },
                    { companyIds: { $in: admin } },
                    ...(admin.length ? [{ allowedToAllCompanies: true }] : []),
                  ],
                },
                ...(team
                  ? [
                      {
                        _id: {
                          $in: [
                            team.teamLeaderId,
                            ...(team.memberIds ?? []),
                          ].filter(Boolean),
                        },
                      },
                      {
                        $or: [
                          { companyIds: team.companyId },
                          { allowedToAllCompanies: true },
                        ],
                      },
                    ]
                  : []),
              ]
            : []),
        ],
      })
      .select(kind === 'companies' ? 'name code active' : 'name status')
      .sort(query.sort)
      .skip(query.offset)
      .limit(query.limit)
      .lean()
      .exec();
  }
  async teamOverview(options: ModelSearchOptions, context: CrmContext) {
    if (!options || typeof options !== 'object' || Array.isArray(options))
      throw new BadRequestException('Invalid team search.');
    const list = await this.search(
      'CrmSalesTeam',
      {
        ...options,
        fields: [],
        withCount: true,
      },
      context,
    );
    if (Array.isArray(list)) throw new Error('Expected a paginated team list.');
    const records = list.records;
    const { create: canCreate } = await this.configurationAccess(context);
    if (!records.length) return { ...list, canCreate };
    const firstOfMonth = new Date();
    firstOfMonth.setUTCDate(1);
    firstOfMonth.setUTCHours(0, 0, 0, 0);
    const metrics = await this.model('CrmLead').aggregate<{
      _id: {
        team: Types.ObjectId;
        type: CrmType;
        status: CrmStatus;
        currency: string | null;
      };
      count: number;
      revenue: number;
    }>([
      {
        $match: {
          $and: [
            {
              salesTeamId: { $in: records.map((team) => team._id) },
              ...activeRecord,
            },
            await this.scope(context, 'read'),
            await this.ownership(context),
            {
              $or: [
                { type: CrmType.Lead, status: CrmStatus.Open },
                { type: CrmType.Opportunity, status: CrmStatus.Open },
                {
                  type: CrmType.Opportunity,
                  status: CrmStatus.Won,
                  dateClosed: { $gte: firstOfMonth },
                },
              ],
            },
          ],
        },
      },
      {
        $group: {
          _id: {
            team: '$salesTeamId',
            type: '$type',
            status: '$status',
            currency: { $ifNull: ['$currencyCode', null] },
          },
          count: { $sum: 1 },
          revenue: { $sum: '$expectedRevenue' },
        },
      },
    ]);
    const admins = await this.administratorCompanies(context);
    const writable = await this.access.permittedCompanyIds(
      context.user,
      'leads',
      'write',
      context.companyId,
    );
    const totals = new Map<
      string,
      { leads: number; open: StageTotals; won: StageTotals }
    >();
    for (const metric of metrics) {
      const team = String(metric._id.team);
      const current = totals.get(team) ?? {
        leads: 0,
        open: emptyTotals(),
        won: emptyTotals(),
      };
      if (metric._id.type === CrmType.Lead) current.leads += metric.count;
      else {
        const bucket =
          metric._id.status === CrmStatus.Won ? current.won : current.open;
        bucket.count += metric.count;
        addCurrencyAmount(bucket, metric._id.currency || null, metric.revenue);
      }
      totals.set(team, current);
    }
    return {
      ...list,
      canCreate,
      records: records.map(({ memberIds, companyId, ...team }) => {
        const company =
          companyId && typeof companyId === 'object' && '_id' in companyId
            ? companyId._id
            : companyId;
        return {
          ...team,
          companyId,
          memberCount: new Set(
            [
              team.teamLeaderId && (team.teamLeaderId._id ?? team.teamLeaderId),
              ...(memberIds ?? []),
            ]
              .filter(Boolean)
              .map(String),
          ).size,
          canEdit:
            admins.some((id) => sameId(id, company)) &&
            writable.some((id) => sameId(id, company)),
          metrics: totals.get(String(team._id)) ?? {
            leads: 0,
            open: emptyTotals(),
            won: emptyTotals(),
          },
        };
      }),
    };
  }
  async createWebsiteInquiry(input: CreateCrmInquiryDto) {
    const code = this.config
      .get<string>('CRM_CONTACT_COMPANY_CODE')
      ?.trim()
      .toUpperCase();
    const companies = await this.connection
      .model('Company')
      .find({
        active: true,
        ...(code ? { code } : {}),
      })
      .select('_id')
      .limit(2)
      .lean();
    if (companies.length !== 1)
      throw new ServiceUnavailableException(
        'The contact form is temporarily unavailable. Please try again later.',
      );
    const companyId = companies[0]._id as Types.ObjectId;
    const teamId = this.config.get<string>('CRM_CONTACT_SALES_TEAM_ID')?.trim();
    const team =
      teamId && /^[a-f\d]{24}$/i.test(teamId)
        ? await this.model('CrmSalesTeam')
            .findOne({ _id: teamId, companyId, active: true })
            .lean()
        : null;
    const type =
      team?.useLeads === false && team.useOpportunities
        ? CrmType.Opportunity
        : CrmType.Lead;
    let stage: StageRef | null = null;
    if (type === CrmType.Opportunity) {
      await this.seeder.ensureDefaults(companyId);
      stage = await this.findStage(companyId, team?._id, null, 'open');
      if (!stage)
        throw new ServiceUnavailableException(
          'The contact form is temporarily unavailable. Please try again later.',
        );
      await this.reserveStage(stage, companyId);
    }
    await this.model('CrmLead').create({
      name: `${input.name} — Website enquiry`,
      contactName: input.name,
      email: input.email.toLowerCase(),
      phone: input.phone,
      description: input.message,
      source: 'Website',
      companyId,
      type,
      salesTeamId: team?._id ?? null,
      ...(stage
        ? {
            stageId: stage._id,
            lastStageChangedAt: new Date(),
            probability: Math.min(stage.probability ?? 0, 99),
          }
        : {}),
    });
    return { received: true };
  }
}
