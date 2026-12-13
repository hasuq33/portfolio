export const employeeRoot = "/web/employees";
export type Company = {
  _id: string;
  name: string;
  create: boolean;
  admin: boolean;
};
export type Rights = {
  self: boolean;
  admin: boolean;
  manage: boolean;
  archive: boolean;
  write: boolean;
  accounts: boolean;
  grant: boolean;
  link: boolean;
  revoke: boolean;
  internal: boolean;
  viewUser: boolean;
  timesheets: boolean;
};
export type Employee = Record<string, unknown> & {
  _id: string;
  name: string;
  companyId: string;
  employeeCode: string;
  companyName?: string;
  managerName?: string;
  department?: string;
  jobPosition?: string;
  workPhone?: string;
  workEmail?: string;
  mobile?: string;
  active: boolean;
  linked?: boolean;
  canArchive?: boolean;
  hasImage?: boolean;
  image?: File | string | null;
  userId?: string;
  contactId?: string;
  account?: {
    name: string;
    login: string;
    accountType: string;
    status: string;
  };
  contact?: { name: string; email: string };
  invitation?: "pending" | "accepted" | "failed";
  minutes?: number;
  version: number;
  _access: Rights;
};
export const imageUrl = (row: Employee) =>
  (process.env.NEXT_PUBLIC_BACKEND_URL ?? "") +
  "/hr/employees/" +
  row._id +
  "/image?v=" +
  row.version;
