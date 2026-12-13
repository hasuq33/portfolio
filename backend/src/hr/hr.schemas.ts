import { Schema, Types, type InferSchemaType } from 'mongoose';

const requiredRef = (ref: string) => ({
  type: Schema.Types.ObjectId,
  ref,
  required: true as const,
});
const optionalRef = (ref: string) => ({ type: Schema.Types.ObjectId, ref });
const audit = {
  companyId: requiredRef('Company'),
  createdBy: requiredRef('User'),
  updatedBy: requiredRef('User'),
  version: { type: Number, default: 0, min: 0 },
};
const text = { type: String, trim: true, maxlength: 180 };
const EmployeeSchema = new Schema(
  {
    ...audit,
    name: { ...text, required: true },
    employeeCode: { ...text, uppercase: true, required: true, maxlength: 40 },
    userId: optionalRef('User'),
    contactId: optionalRef('Partner'),
    managerId: optionalRef('Employee'),
    workEmail: { ...text, lowercase: true, maxlength: 254 },
    workPhone: text,
    mobile: text,
    department: text,
    jobPosition: text,
    joiningDate: String,
    active: { type: Boolean, default: true },
    image: { type: Buffer, select: false },
    hasImage: { type: Boolean, default: false },
    invitation: { type: String, enum: ['pending', 'accepted', 'failed'] },
  },
  { timestamps: true, collection: 'employees' },
);
EmployeeSchema.index({ companyId: 1, employeeCode: 1 }, { unique: true });
EmployeeSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } },
);
EmployeeSchema.index({ userId: 1 });
EmployeeSchema.index({ companyId: 1, active: 1, name: 1 });
EmployeeSchema.index({ companyId: 1, managerId: 1 });
const TimesheetSchema = new Schema(
  {
    ...audit,
    employeeId: requiredRef('Employee'),
    projectId: requiredRef('Project'),
    taskId: requiredRef('ProjectTask'),
    date: { type: String, required: true },
    description: { ...text, required: true, maxlength: 2000 },
    durationMinutes: {
      type: Number,
      min: 1,
      max: 1440,
      required: true,
      validate: Number.isInteger,
    },
    voidedAt: Date,
    voidedBy: optionalRef('User'),
    requestId: { type: String, required: true },
  },
  { timestamps: true, collection: 'timesheets' },
);
for (const field of ['employeeId', 'projectId', 'taskId', 'companyId'])
  TimesheetSchema.index({ [field]: 1, date: -1, _id: -1 });
TimesheetSchema.index({ createdBy: 1, requestId: 1 }, { unique: true });
const AuditSchema = new Schema(
  {
    companyId: requiredRef('Company'),
    employeeId: requiredRef('Employee'),
    timesheetId: optionalRef('Timesheet'),
    actorId: requiredRef('User'),
    action: { type: String, required: true },
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
  },
  { timestamps: true, collection: 'employee_audit' },
);
AuditSchema.index({ employeeId: 1, createdAt: -1 });
export type Employee = InferSchemaType<typeof EmployeeSchema> & {
  _id: Types.ObjectId;
};
export type Timesheet = InferSchemaType<typeof TimesheetSchema> & {
  _id: Types.ObjectId;
};
export const hrModels = [
  { name: 'Employee', schema: EmployeeSchema },
  { name: 'Timesheet', schema: TimesheetSchema },
  { name: 'EmployeeAudit', schema: AuditSchema },
];
