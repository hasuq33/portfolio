export const MENU_ITEM_IDS = [
  'chat',
  'dashboard',
  'crm',
  'sales',
  'projects',
  'hr',
  'blogs',
  'settings',
  'users',
  'companies',
  'groups',
  'settings.technical',
] as const;

export type MenuItemId = (typeof MENU_ITEM_IDS)[number];

export const MODEL_ACCESS_KEYS = [
  'users',
  'companies',
  'groups',
  'partners',
  'leads',
  'crm_team',
  'crm_email',
  'projects',
  'project_tasks',
  'project_manage',
  'project_admin',
  'project_email',
  'settings_technical',
  'hr_admin',
  'hr_email',
  'hr_accounts',
  'hr_internal',
  'timesheets',
  'tags',
  'blogs',
  'settings',
] as const;

export type ModelAccessKey = (typeof MODEL_ACCESS_KEYS)[number];
export type ModelPermission = 'read' | 'create' | 'write' | 'delete';

export const MODEL_NAME_TO_ACCESS_KEY: Record<string, ModelAccessKey> = {
  User: 'users',
  Company: 'companies',
  Group: 'groups',
  Partner: 'partners',
  Lead: 'leads',
  CrmLead: 'leads',
  CrmStage: 'leads',
  CrmTag: 'leads',
  CrmSalesTeam: 'leads',
  CrmLostReason: 'leads',
  Tags: 'tags',
  Blogs: 'blogs',
  BlogCategory: 'blogs',
  'ir.configuration': 'settings',
};

export const ADMIN_MODEL_ACCESS = MODEL_ACCESS_KEYS.map((model) => ({
  model,
  read: true,
  create: true,
  write: true,
  delete: true,
}));
