import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, Types } from 'mongoose';
import type { Group } from '../schemas/groups.schema';
import type { ModelAccessKey } from '../access/access.constants';
import { ADMIN_MODEL_ACCESS } from '../access/access.constants';
import type { ActivityType } from '../communication/communication.schemas';

export const defaultTypes = [
  ['To Do', 'todo', 'generic', 'list-checks', 0],
  ['Email', 'email', 'email', 'mail', 0],
  ['Call', 'call', 'call', 'phone', 0],
  ['Meeting', 'meeting', 'meeting', 'calendar', 1],
  ['Follow-up', 'follow_up', 'generic', 'calendar-clock', 3],
  ['Review', 'review', 'generic', 'file-check', 1],
] as const;
const grant = (
  model: ModelAccessKey,
  create = true,
  write = true,
  remove = false,
) => ({ model, read: true, create, write, delete: remove });
const templates = [
  {
    name: 'HR Administrator',
    menuItemIds: ['hr'],
    modelAccess: [grant('hr_admin', true, true, true)],
  },
  {
    name: 'Employee Account Provisioning',
    menuItemIds: [],
    modelAccess: [grant('hr_accounts', true, true, true)],
  },
  {
    name: 'Internal Account Provisioning',
    menuItemIds: [],
    modelAccess: [grant('hr_internal', true, false)],
  },
  {
    name: 'Timesheet User',
    menuItemIds: [],
    modelAccess: [grant('timesheets', true, true, true)],
  },
  {
    name: 'Technical Settings',
    menuItemIds: ['settings', 'settings.technical'],
    modelAccess: [grant('settings_technical', true, true, true)],
  },
  {
    name: 'Project Administrator',
    menuItemIds: ['projects'],
    modelAccess: [
      grant('projects', true, true, true),
      grant('project_tasks', true, true, true),
      grant('project_admin', true, true, true),
      grant('project_manage', true, true, true),
      grant('project_email'),
    ],
  },
  {
    name: 'Project Manager',
    menuItemIds: ['projects'],
    modelAccess: [
      grant('projects', true, true, true),
      grant('project_tasks', true, true, true),
      grant('project_manage', true, true, true),
    ],
  },
  {
    name: 'Project User',
    menuItemIds: ['projects'],
    modelAccess: [grant('projects', false, false), grant('project_tasks')],
  },
];
export async function insertMissing(run: () => PromiseLike<unknown>) {
  try {
    await run();
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
  }
}
@Injectable()
export class WorkSeeder implements OnApplicationBootstrap {
  constructor(@InjectConnection() private readonly db: Connection) {}
  async onApplicationBootstrap() {
    const types = this.db.model<ActivityType>('MailActivityType');
    await types.init();
    await Promise.all(
      defaultTypes.map(([name, code, category, icon, delayCount], index) =>
        insertMissing(() =>
          types.updateOne(
            { code },
            {
              $setOnInsert: {
                name,
                code,
                category,
                icon,
                delayCount,
                delayUnit: 'days',
                sequence: 10 * (index + 1),
                active: true,
                isSystem: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            },
            { upsert: true, timestamps: false },
          ),
        ),
      ),
    );
    const companies = await this.db
      .model('Company')
      .distinct('_id', { active: true });
    if (!companies.length) return;
    const groups = this.db.model<Group>('Group');
    await groups.init();
    for (const template of templates)
      await insertMissing(() =>
        groups.updateOne(
          { name: template.name },
          {
            $setOnInsert: {
              ...template,
              companyIds: companies,
              active: true,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
          { upsert: true, timestamps: false },
        ),
      );
    // Upgrade existing Administrator grants without replacing unrelated permissions.
    for (const item of ADMIN_MODEL_ACCESS.filter(
      (x) =>
        x.model === 'projects' ||
        x.model === 'settings_technical' ||
        x.model.startsWith('hr_') ||
        x.model === 'timesheets' ||
        x.model === 'crm_email' ||
        x.model.startsWith('project_'),
    )) {
      await groups.updateOne(
        { name: 'Administrator', 'modelAccess.model': { $ne: item.model } },
        { $push: { modelAccess: item } },
        { timestamps: false },
      );
    }
    await groups.updateOne(
      { name: 'Administrator' },
      {
        $addToSet: {
          menuItemIds: { $each: ['settings.technical', 'projects', 'hr'] },
        },
      },
      { timestamps: false },
    );
  }
  async stages(companyId: Types.ObjectId, actor: Types.ObjectId) {
    for (const [model, names] of [
      ['ProjectStage', ['Planning', 'In Progress', 'On Hold', 'Completed']],
      [
        'TaskStage',
        ['Backlog', 'To Do', 'In Progress', 'Review', 'Testing', 'Done'],
      ],
    ] as const) {
      const stages = this.db.model(model);
      const seeded = await stages.distinct('seedKey', { companyId });
      if (seeded.length === names.length) continue;
      if (!seeded.length && (await stages.exists({ companyId }))) continue;
      await Promise.all(
        names.map(async (name, index) => {
          const seedKey = String(index + 1);
          if (seeded.includes(seedKey)) return;
          return insertMissing(() =>
            stages.updateOne(
              { companyId, seedKey },
              {
                $setOnInsert: {
                  name,
                  companyId,
                  seedKey,
                  createdBy: actor,
                  sequence: 10 * (index + 1),
                  isDone: index === names.length - 1,
                  ...(model === 'TaskStage' ? { isWorking: index === 2 } : {}),
                },
              },
              { upsert: true },
            ),
          );
        }),
      );
    }
  }
}
