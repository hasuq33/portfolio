import { InferSchemaType, Schema, Types } from 'mongoose';

const ref = (name: string, required = false) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required,
});
const named = {
  name: { type: String, required: true, trim: true, maxlength: 180 },
  companyId: ref('Company', true),
  active: { type: Boolean, default: true },
  createdBy: ref('User', true),
  version: { type: Number, default: 0, min: 0 },
};
const stage = {
  ...named,
  sequence: { type: Number, default: 10, min: 0 },
  fold: { type: Boolean, default: false },
  isDone: { type: Boolean, default: false },
  seedKey: String,
};
export const ProjectStageSchema = new Schema(stage, {
  collection: 'project_stages',
  timestamps: true,
});
export const TaskStageSchema = new Schema(
  {
    ...stage,
    projectIds: [ref('Project')],
    isWorking: { type: Boolean, default: false },
  },
  { collection: 'task_stages', timestamps: true },
);
export const ProjectTagSchema = new Schema(
  {
    ...named,
    color: { type: String, match: /^#[0-9a-f]{6}$/i },
  },
  { collection: 'project_tags', timestamps: true },
);
for (const schema of [ProjectStageSchema, TaskStageSchema]) {
  schema.index({ companyId: 1, active: 1, sequence: 1 });
  schema.index(
    { companyId: 1, seedKey: 1 },
    { unique: true, partialFilterExpression: { seedKey: { $type: 'string' } } },
  );
}
ProjectTagSchema.index(
  { companyId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } },
);
const business = {
  ...named,
  reference: { type: String, required: true, immutable: true, unique: true },
  description: { type: String, maxlength: 100000, default: '' },
  startDate: String,
  deadline: String,
  estimatedHours: { type: Number, default: 0, min: 0 },
  tagIds: [ref('ProjectTag')],
};
export const ProjectSchema = new Schema(
  {
    ...business,
    allowTimesheets: { type: Boolean, default: false },
    allowSubtasks: { type: Boolean, default: false },
    managerId: ref('User', true),
    memberIds: [ref('User')],
    stageId: ref('ProjectStage', true),
    visibility: {
      type: String,
      enum: ['members', 'company'],
      default: 'members',
    },
    customerName: { type: String, trim: true, maxlength: 500 },
    opportunityId: ref('CrmLead'),
    color: { type: String, match: /^#[0-9a-f]{6}$/i },
  },
  { collection: 'projects', timestamps: true },
);
ProjectSchema.index({ companyId: 1, active: 1, managerId: 1 });
ProjectSchema.index({ companyId: 1, active: 1, memberIds: 1 });
ProjectSchema.index(
  { opportunityId: 1 },
  {
    unique: true,
    partialFilterExpression: { opportunityId: { $type: 'objectId' } },
  },
);
export const ProjectTaskSchema = new Schema(
  {
    ...business,
    projectId: ref('Project', true),
    stageId: ref('TaskStage', true),
    parentTaskId: ref('ProjectTask'),
    assigneeIds: [ref('User')],
    priority: { type: Number, default: 0, min: 0, max: 3 },
    isUrgent: { type: Boolean, default: false },
    taskType: {
      type: String,
      default: 'task',
      enum: ['task', 'bug', 'feature', 'research', 'review'],
    },
    sequence: { type: Number, required: true },
    completedAt: Date,
    startedAt: Date,
  },
  { collection: 'project_tasks', timestamps: true },
);
ProjectTaskSchema.index({
  companyId: 1,
  projectId: 1,
  active: 1,
  stageId: 1,
  sequence: 1,
});
ProjectTaskSchema.index({
  companyId: 1,
  active: 1,
  assigneeIds: 1,
  deadline: 1,
});
ProjectTaskSchema.index({ projectId: 1, parentTaskId: 1, active: 1 });
ProjectTaskSchema.index({ companyId: 1, active: 1, isUrgent: 1, deadline: 1 });
export const FavoriteSchema = new Schema(
  {
    userId: ref('User', true),
    companyId: ref('Company', true),
    resModel: {
      type: String,
      required: true,
      enum: ['Project', 'ProjectTask'],
    },
    resId: { type: Schema.Types.ObjectId, required: true },
  },
  { collection: 'work_favorites', timestamps: true },
);
FavoriteSchema.index({ userId: 1, resModel: 1, resId: 1 }, { unique: true });
export const workModels = [
  { name: 'Project', schema: ProjectSchema },
  { name: 'ProjectTask', schema: ProjectTaskSchema },
  { name: 'ProjectStage', schema: ProjectStageSchema },
  { name: 'TaskStage', schema: TaskStageSchema },
  { name: 'ProjectTag', schema: ProjectTagSchema },
  { name: 'WorkFavorite', schema: FavoriteSchema },
];
export type Project = InferSchemaType<typeof ProjectSchema> & {
  _id: Types.ObjectId;
};
export type Task = InferSchemaType<typeof ProjectTaskSchema> & {
  _id: Types.ObjectId;
};
export type WorkRecord = Project | Task;
export const workKinds = ['Project', 'ProjectTask'] as const;
export type WorkKind = (typeof workKinds)[number];
export const configKinds = ['ProjectStage', 'TaskStage', 'ProjectTag'] as const;
export type ConfigKind = (typeof configKinds)[number];
