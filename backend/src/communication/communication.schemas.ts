import { Schema, type InferSchemaType } from 'mongoose';
import { workKinds } from '../projects/work.schemas';

// Conversion changes the kind of activity offered, not the record's identity.
export const threadModels = [...workKinds, 'CrmLead', 'Employee'] as const;
export const activityModels = [...threadModels, 'CrmOpportunity'] as const;
export type ThreadModel = (typeof threadModels)[number];
export type ActivityModel = (typeof activityModels)[number];

export const activityIcons = [
  'list-checks',
  'mail',
  'phone',
  'calendar',
  'calendar-clock',
  'file-check',
  'message-square',
  'clipboard-check',
  'bell',
  'flag',
];
export const categories = ['generic', 'email', 'call', 'meeting'];
export const delayUnits = ['days', 'weeks', 'months'];
const oid = { type: Schema.Types.ObjectId, required: true };
const text = { type: String, required: true, trim: true };
const thread = {
  companyId: oid,
  resModel: { ...text, enum: threadModels },
  resId: oid,
};
const threadIndex = { companyId: 1, resModel: 1, resId: 1 } as const;
export const ActivityTypeSchema = new Schema(
  {
    name: { ...text, maxlength: 100 },
    code: { ...text, unique: true, match: /^[a-z][a-z0-9_]{0,49}$/ },
    description: { type: String, maxlength: 2000 },
    icon: { ...text, enum: activityIcons },
    category: { ...text, enum: categories },
    sequence: { type: Number, default: 10, min: 0 },
    defaultSummary: { type: String, maxlength: 200 },
    defaultNote: { type: String, maxlength: 5000 },
    delayCount: { type: Number, min: 0, default: 0 },
    delayUnit: { ...text, enum: delayUnits, default: 'days' },
    defaultUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    resModels: [{ type: String, enum: activityModels }],
    active: { type: Boolean, default: true },
    isSystem: { type: Boolean, default: false },
    createdBy: Schema.Types.ObjectId,
    updatedBy: Schema.Types.ObjectId,
    version: { type: Number, default: 0 },
  },
  { collection: 'mail_activity_types', timestamps: true },
);
ActivityTypeSchema.index({ active: 1, sequence: 1 });
export const ActivitySchema = new Schema(
  {
    ...thread,
    typeId: oid,
    typeName: text,
    icon: text,
    assignedTo: oid,
    summary: { ...text, maxlength: 200 },
    description: { type: String, maxlength: 5000 },
    dueDate: text,
    createdBy: oid,
    status: {
      ...text,
      enum: ['planned', 'done', 'cancelled'],
      default: 'planned',
    },
    completedAt: Date,
    feedback: { type: String, maxlength: 2000 },
    version: { type: Number, default: 0 },
  },
  { collection: 'mail_activities', timestamps: true },
);
ActivitySchema.index({ ...threadIndex, status: 1, dueDate: 1 });
ActivitySchema.index({ companyId: 1, assignedTo: 1, status: 1, dueDate: 1 });
export const MessageSchema = new Schema(
  {
    ...thread,
    authorId: oid,
    authorName: text,
    kind: { ...text, enum: ['note', 'system', 'email'] },
    body: { ...text, maxlength: 20000 },
    changes: [
      {
        _id: false,
        field: String,
        before: Schema.Types.Mixed,
        after: Schema.Types.Mixed,
      },
    ],
    mentionedIds: [Schema.Types.ObjectId],
    attachmentIds: [Schema.Types.ObjectId],
    requestId: String,
    recipients: [String],
    subject: String,
    delivery: {
      type: String,
      enum: ['queued', 'sending', 'accepted', 'failed', 'uncertain'],
    },
    attempts: { type: Number, default: 0 },
    attemptedAt: Date,
    providerId: String,
    failure: String,
  },
  { collection: 'mail_messages', timestamps: true },
);
MessageSchema.index({ ...threadIndex, _id: -1 });
MessageSchema.index(
  { authorId: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);
MessageSchema.index(
  { delivery: 1, createdAt: 1 },
  { partialFilterExpression: { kind: 'email' } },
);
export const FollowerSchema = new Schema(
  { ...thread, userId: oid, notify: { type: Boolean, default: true } },
  { collection: 'mail_followers', timestamps: true },
);
FollowerSchema.index({ ...threadIndex, userId: 1 }, { unique: true });
export const NotificationSchema = new Schema(
  {
    ...thread,
    userId: oid,
    sourceId: oid,
    kind: text,
    seen: { type: Boolean, default: false },
  },
  { collection: 'mail_notifications', timestamps: true },
);
NotificationSchema.index({ userId: 1, sourceId: 1, kind: 1 }, { unique: true });
NotificationSchema.index({ userId: 1, seen: 1, createdAt: -1 });
// Private, record-bound files must never use the public editor-media endpoint.
export const ThreadFileSchema = new Schema(
  {
    ...thread,
    authorId: oid,
    name: text,
    data: { type: Buffer, required: true, select: false },
    expiresAt: Date,
  },
  { collection: 'mail_files', timestamps: true },
);
ThreadFileSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const mailModels = [
  { name: 'MailActivityType', schema: ActivityTypeSchema },
  { name: 'MailActivity', schema: ActivitySchema },
  { name: 'MailMessage', schema: MessageSchema },
  { name: 'MailFollower', schema: FollowerSchema },
  { name: 'MailNotification', schema: NotificationSchema },
  { name: 'MailFile', schema: ThreadFileSchema },
];
export type ActivityType = InferSchemaType<typeof ActivityTypeSchema>;
export type Activity = InferSchemaType<typeof ActivitySchema>;
export type Message = InferSchemaType<typeof MessageSchema>;
export type Follower = InferSchemaType<typeof FollowerSchema>;
export type Notification = InferSchemaType<typeof NotificationSchema>;
export type ThreadFile = InferSchemaType<typeof ThreadFileSchema>;
