export const MENU_ITEMS = [
  { key: "chat", label: "Discuss", href: "/web/discuss" },
  { key: "dashboard", label: "Dashboard", href: "/web/dashboard" },
  { key: "crm", label: "CRM", href: "/web/crm" },
  { key: "sales", label: "Sales", href: "/web/sales" },
  { key: "projects", label: "Projects", href: "/web/projects" },
  { key: "hr", label: "Employees", href: "/web/employees" },
  { key: "blogs", label: "Blog", href: "/web/blogs" },
  { key: "settings", label: "Settings", href: "/web/settings" },
  { key: "users", label: "Users", href: "/web/settings/users" },
  { key: "companies", label: "Company", href: "/web/settings/companies" },
  { key: "groups", label: "Groups", href: "/web/settings/groups" },
  { key: "settings.technical", label: "Technical Settings", href: "/web/settings/technical/communication/activity-types" },
] as const;

export type MenuItemKey = (typeof MENU_ITEMS)[number]["key"];

export const CRM_MENU_ITEMS = [
  { label: "Leads", href: "/web/crm/leads" },
  { label: "Opportunities", href: "/web/crm/opportunities" },
  { label: "Sales Teams", href: "/web/crm/sales-teams" },
] as const;
export const CRM_CONFIGURATION_ITEMS = [
  { label: "Pipeline Stages", href: "/web/crm/stages" },
  { label: "Tags", href: "/web/crm/tags" },
  { label: "Lost Reasons", href: "/web/crm/lost-reasons" },
] as const;

const menuKeys = <TKey extends MenuItemKey>(keys: readonly TKey[]) =>
  keys.map((key) => MENU_ITEMS.find((item) => item.key === key)!);

export const WEB_APP_MENU_ITEMS = menuKeys([
  "chat",
  "dashboard",
  "crm",
  "sales",
  "projects",
  "hr",
  "blogs",
  "settings",
] as const);

export const SETTINGS_MENU_ITEMS = menuKeys([
  "settings",
  "users",
  "companies",
  "groups",
] as const);

export const MENU_ACCESS_OPTIONS = MENU_ITEMS.map(({ key, label }) => ({
  value: key,
  label,
}));

export const MODEL_ACCESS_OPTIONS = [
  { value: "users", label: "Users" },
  { value:"hr_admin",label:"Employees · HR administration" },
  { value: "hr_email", label: "Employees · External email (Create)" },
  { value:"hr_accounts",label:"Employees · Portal and account links" },
  { value:"hr_internal",label:"Employees · Internal provisioning (Create)" },
  { value:"timesheets",label:"Timesheets · Own entries and managed summaries" },
  { value: "companies", label: "Companies" },
  { value: "groups", label: "Groups" },
  { value: "partners", label: "Partners" },
  { value: "leads", label: "CRM (Leads & Opportunities)" },
  { value: "projects", label: "Projects" },
  { value: "project_tasks", label: "Project Tasks" },
  { value: "project_manage", label: "Projects · Managed projects & stages" },
  { value: "project_admin", label: "Projects · Administration" },
  { value: "project_email", label: "Projects · External email (Create)" },
  { value: "settings_technical", label: "Technical Settings · Activity Types" },
  { value: "crm_team", label: "CRM (Managed team records)" },
  { value: "crm_email", label: "CRM · External email (Create)" },
  { value: "tags", label: "Tags" },
  { value: "blogs", label: "Blogs" },
  { value: "settings", label: "Settings" },
] as const;
