import {
  Injectable,
  ConflictException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { Types } from 'mongoose';
import sharp from 'sharp';
import { MailService } from '../mail/mail.service';
import { validateBlogImage } from '../blogs/blogs.service';
import type { UploadedImage } from '../attachments/types/uploaded-image.type';
import { type User } from '../schemas/user.schema';
import { type Actor, denied, missing } from '../projects/work.policy';
import type { ThreadModel } from './communication.schemas';
import {
  bool,
  choice,
  date,
  emailList,
  eq,
  id,
  ids,
  input,
  invalid,
  stale,
  str,
  textBody,
  version,
} from '../projects/work.validation';
import { ActivityTypesService } from './activity-types.service';
import { CommunicationGateway } from './communication.gateway';
import {
  RecordRegistry,
  recordKey,
  type ThreadRecord,
} from './record-registry';
import type {
  Message,
  Activity,
  Notification,
  Follower,
  ThreadFile,
} from './communication.schemas';

const stamp = (user: Actor) => ({
  authorId: user._id,
  authorName: user.name || user.login || 'ERP user',
});
type Change = { field: string; before: unknown; after: unknown };
@Injectable()
export class ThreadService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(ThreadService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(
    private readonly registry: RecordRegistry,
    private readonly gateway: CommunicationGateway,
    private readonly typeService: ActivityTypesService,
    private readonly mail: MailService,
  ) {}
  private get db() {
    return this.registry.policy.db;
  }
  private get messages() {
    return this.db.model<Message>('MailMessage');
  }
  private get activities() {
    return this.db.model<Activity>('MailActivity');
  }
  private get files() {
    return this.db.model<ThreadFile>('MailFile');
  }
  private get followers() {
    return this.db.model<Follower>('MailFollower');
  }
  private get alerts() {
    return this.db.model<Notification>('MailNotification');
  }
  onApplicationBootstrap() {
    this.timer = setInterval(
      () =>
        void this.drain().catch(() =>
          this.log.error('Could not process the email queue.'),
        ),
      5000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      // SMTP does not provide exactly-once delivery. Never retry an ambiguous send.
      await this.messages.updateMany(
        {
          kind: 'email',
          delivery: 'sending',
          attemptedAt: { $lt: new Date(Date.now() - 900000) },
        },
        {
          $set: {
            delivery: 'uncertain',
            failure: 'Check your mail provider before resending.',
          },
        },
      );
      for (let n = 0; n < 10; n++) {
        const msg = await this.messages.findOneAndUpdate(
          { kind: 'email', delivery: 'queued' },
          {
            $set: { delivery: 'sending', attemptedAt: new Date() },
            $inc: { attempts: 1 },
          },
          { sort: { createdAt: 1 }, new: true },
        );
        if (!msg) break;
        const key = recordKey(msg.resModel, msg.resId);
        let sent = false;
        try {
          const actor = await this.db
            .model<User>('User')
            .findOne({ _id: msg.authorId, status: 'active' });
          if (!actor) throw denied();
          const record = await this.registry.resolve(actor, key);
          if (!record.permissions.email) throw denied();
          const files = await this.files
            .find({
              ...record.filter,
              _id: { $in: msg.attachmentIds },
              authorId: actor._id,
            })
            .select('+data');
          if (files.length !== msg.attachmentIds.length) throw missing();
          sent = true;
          const result = await this.mail.sendRecordEmail({
            recipients: msg.recipients,
            subject: msg.subject!,
            body: msg.body,
            messageId: '<erp-' + String(msg._id) + '@outbox.local>',
            attachments: files.map((file) => ({
              filename: file.name,
              content: file.data,
            })),
          });
          const success =
            result.accepted === msg.recipients.length && !result.rejected;
          await this.messages.updateOne(
            { _id: msg._id, delivery: 'sending' },
            {
              $set: {
                delivery: success ? 'accepted' : 'uncertain',
                providerId: result.providerId,
                ...(!success
                  ? {
                      failure:
                        'Some recipients may not have been accepted. Check the provider.',
                    }
                  : {}),
              },
            },
          );
        } catch (error) {
          const code = (error as { code?: string }).code;
          const definite =
            !sent ||
            ['ENOCONFIG', 'ECONNECTION', 'EAUTH', 'EDNS', 'EENVELOPE'].includes(
              code ?? '',
            );
          await this.messages.updateOne(
            { _id: msg._id, delivery: 'sending' },
            {
              $set: {
                delivery: definite ? 'failed' : 'uncertain',
                failure: !sent
                  ? 'Access or attachments unavailable.'
                  : code === 'ENOCONFIG'
                    ? 'SMTP is not configured.'
                    : definite
                      ? 'The mail provider did not accept this email.'
                      : 'Delivery unknown. Check the mail provider before resending.',
              },
            },
          );
        }
        await this.gateway.publish(key, 'chatter.message.updated');
      }
    } finally {
      this.busy = false;
    }
  }
  async history(t: ThreadRecord, before?: string) {
    const messages = await this.messages
      .find({
        ...t.filter,
        ...(before ? { _id: { $lt: id(before, 'before') } } : {}),
      })
      .sort({ _id: -1 })
      .limit(31)
      .lean();
    return {
      messages: messages.slice(0, 30).reverse(),
      more: messages.length > 30,
    };
  }
  async activitySummary({
    day,
    companyId,
    resModel,
    records,
  }: Awaited<ReturnType<RecordRegistry['activityTargets']>>) {
    const rows = await this.activities.aggregate<{
      _id: Types.ObjectId;
      overdue: number;
      today: number;
      upcoming: number;
      next: { dueDate: string; summary: string; icon: string };
    }>([
      {
        $match: {
          resModel,
          companyId,
          resId: { $in: records.map((r) => r._id) },
          status: 'planned',
        },
      },
      { $sort: { resId: 1, dueDate: 1, _id: 1 } },
      {
        $group: {
          _id: '$resId',
          overdue: { $sum: { $cond: [{ $lt: ['$dueDate', day] }, 1, 0] } },
          today: { $sum: { $cond: [{ $eq: ['$dueDate', day] }, 1, 0] } },
          upcoming: { $sum: { $cond: [{ $gt: ['$dueDate', day] }, 1, 0] } },
          next: {
            $first: { dueDate: '$dueDate', summary: '$summary', icon: '$icon' },
          },
        },
      },
    ]);
    const byId = new Map(rows.map((row) => [String(row._id), row]));
    return records.map((record) => ({
      overdue: 0,
      today: 0,
      upcoming: 0,
      ...record,
      ...byId.get(String(record._id)),
    }));
  }
  async activityContext(t: ThreadRecord) {
    const responsible: ReturnType<ThreadRecord['participants']> = t.permissions
      .schedule
      ? t.participants({ responsible: true })
      : Promise.resolve([]);
    const [people, assignees, activities] = await Promise.all([
      t.participants(),
      responsible,
      this.activities
        .find({ ...t.filter, status: 'planned' })
        .sort({ dueDate: 1, _id: 1 })
        .lean(),
    ]);
    const assignable = new Set(assignees.map((u) => String(u._id)));
    const types = t.permissions.schedule
      ? await this.typeService.operational(t, assignable)
      : [];
    return {
      today: t.scope.day,
      people: people.map((p) => ({
        ...p,
        assignable: assignable.has(String(p._id)),
      })),
      activities,
      types,
      permissions: t.permissions,
    };
  }
  async overview(t: ThreadRecord) {
    const [context, followers, history, unread] = await Promise.all([
      this.activityContext(t),
      this.followers.find(t.filter).lean(),
      this.history(t),
      this.alerts.countDocuments({
        ...t.filter,
        userId: t.scope.user._id,
        seen: false,
      }),
    ]);
    const eligible = new Set(context.people.map((u) => String(u._id)));
    const valid = followers.filter((f) => eligible.has(String(f.userId)));
    const revoked = followers.filter((f) => !eligible.has(String(f.userId)));
    if (revoked.length)
      await this.followers.deleteMany({
        _id: { $in: revoked.map((f) => f._id) },
      });
    return {
      ...history,
      ...context,
      followers: valid.map((f) => ({
        userId: f.userId,
        ...(f.userId.equals(t.scope.user._id) ? { notify: f.notify } : {}),
      })),
      unread,
    };
  }
  async seen(t: ThreadRecord) {
    await this.alerts.updateMany(
      { ...t.filter, userId: t.scope.user._id, seen: false },
      { $set: { seen: true } },
    );
    return { seen: true };
  }
  async follow(t: ThreadRecord, raw: unknown) {
    const data = input(raw, ['userId', 'follow', 'notify']);
    const userId = data.userId ? id(data.userId, 'userId') : t.scope.user._id;
    const self = eq(userId, t.scope.user._id);
    if (!self && !t.permissions.manageThread) throw denied();
    const key = { ...t.filter, userId };
    if (bool(data.follow, 'follow')) {
      const found = await t.participants({ ids: [userId] });
      if (!found.length) throw denied();
      await this.followers.updateOne(
        key,
        {
          $setOnInsert: key,
          ...(self && 'notify' in data
            ? { $set: { notify: bool(data.notify, 'notify') } }
            : {}),
        },
        { upsert: true },
      );
    } else await this.followers.deleteOne(key);
    await this.gateway.publish(t.key, 'chatter.followers.updated');
    return { ok: true };
  }
  private async notify(
    t: ThreadRecord,
    sourceId: Types.ObjectId,
    people: Types.ObjectId[],
    kind: string,
    followers = true,
  ) {
    const roster = followers ? await this.followers.find(t.filter).lean() : [];
    const muted = new Set(
      roster.filter((f) => !f.notify).map((f) => String(f.userId)),
    );
    const candidates = [
      ...new Set([...people, ...roster.map((f) => f.userId)].map(String)),
    ].filter((x) => !muted.has(x) && x !== String(t.scope.user._id));
    if (!candidates.length) return;
    const eligible = await t.participants({
      ids: candidates.map((x) => id(x)),
    });
    if (!eligible.length) return;
    await this.alerts.bulkWrite(
      eligible.map((person) => ({
        updateOne: {
          filter: { userId: person._id, sourceId, kind },
          update: {
            $setOnInsert: { ...t.filter, userId: person._id, sourceId, kind },
          },
          upsert: true,
        },
      })),
    );
    await Promise.all(
      eligible.map((person) =>
        this.gateway.publish(
          t.key,
          'notification.created',
          undefined,
          String(person._id),
        ),
      ),
    );
  }
  async post(t: ThreadRecord, raw: unknown) {
    const data = input(raw, [
      'kind',
      'body',
      'requestId',
      'recipients',
      'subject',
      'attachmentIds',
    ]);
    const kind = choice(data.kind, 'kind', ['note', 'email'] as const);
    if (kind === 'email' ? !t.permissions.email : !t.permissions.comment)
      throw denied();
    const requestId = str(data.requestId, 'requestId', 80);
    if (!/^[a-zA-Z0-9_-]{12,80}$/.test(requestId))
      invalid('requestId', 'Use a unique request identifier.');
    const actor = t.scope.user;
    const previous = () =>
      this.messages
        .findOne({ authorId: actor._id, requestId, ...t.filter, kind })
        .lean();
    const existing = await previous();
    if (existing) return existing;
    const body = textBody(data.body, 'body');
    const attachmentIds = ids(data.attachmentIds ?? [], 'attachmentIds', 3);
    const fileFilter = {
      ...t.filter,
      _id: { $in: attachmentIds },
      authorId: actor._id,
      expiresAt: { $gt: new Date() },
    };
    if (
      attachmentIds.length &&
      (await this.files.countDocuments(fileFilter)) !== attachmentIds.length
    )
      invalid('attachmentIds', 'Choose new images uploaded to this record.');
    if (kind === 'note' && ('recipients' in data || 'subject' in data))
      invalid('kind', 'Internal notes cannot have email recipients.');
    const subject =
      kind === 'email' ? str(data.subject, 'subject', 200) : undefined;
    if (subject && /[\r\n]/.test(subject))
      invalid('subject', 'Enter a single-line subject.');
    const recipients = kind === 'email' ? emailList(data.recipients) : [];
    const mentions =
      kind === 'note'
        ? new Set(
            [...body.matchAll(/(?:^|\s)@([\w.+@-]+)/g)].map((match) =>
              match[1].replace(/[.]$/, '').toLowerCase(),
            ),
          )
        : new Set<string>();
    const mentionedIds = mentions.size
      ? (await t.participants())
          .filter((u) => u.login && mentions.has(u.login.toLowerCase()))
          .map((u) => u._id)
      : [];
    let saved: Message & { _id: Types.ObjectId };
    try {
      saved = await this.messages.create({
        ...t.filter,
        ...stamp(actor),
        kind,
        body,
        requestId,
        mentionedIds,
        attachmentIds,
        subject,
        recipients,
        ...(kind === 'email' ? { delivery: 'queued' } : {}),
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const duplicate = await previous();
      if (!duplicate)
        throw new ConflictException(
          'This request identifier was already used.',
        );
      return duplicate;
    }
    if (attachmentIds.length)
      await this.files.updateMany(fileFilter, { $unset: { expiresAt: 1 } });
    await this.notify(t, saved._id, mentionedIds, kind);
    await this.gateway.publish(t.key, 'chatter.message.created');
    return saved;
  }
  async retry(t: ThreadRecord, ref: unknown) {
    if (!t.permissions.email) throw denied();
    const saved = await this.messages.findOneAndUpdate(
      {
        ...t.filter,
        _id: id(ref),
        authorId: t.scope.user._id,
        kind: 'email',
        delivery: 'failed',
        attempts: { $lt: 3 },
      },
      { $set: { delivery: 'queued' }, $unset: { failure: 1 } },
      { new: true },
    );
    if (!saved)
      throw new ConflictException(
        'Only a failed email can be retried, up to two times.',
      );
    await this.gateway.publish(t.key, 'chatter.message.updated');
    return saved;
  }
  async upload(t: ThreadRecord, file?: UploadedImage) {
    if (!t.permissions.comment) throw denied();
    if (!file) invalid('file', 'Select an image.');
    validateBlogImage(file);
    const buffer = await sharp(file.buffer, {
      limitInputPixels: 25000000,
      animated: false,
      failOn: 'warning',
    })
      .rotate()
      .webp({ quality: 85 })
      .toBuffer()
      .catch(() => invalid('file', 'The image could not be decoded.'));
    if (buffer.length > 2097152) invalid('file', 'Image is too large.');
    const saved = await this.files.create({
      ...t.filter,
      name: file.originalname.replace(/[^\w.-]/g, '_').slice(0, 100) + '.webp',
      authorId: t.scope.user._id,
      data: buffer,
      expiresAt: new Date(Date.now() + 86400000),
    });
    return { _id: saved._id, name: saved.name };
  }
  async file(t: ThreadRecord, ref: unknown) {
    const file = await this.files
      .findOne({ ...t.filter, _id: id(ref), expiresAt: { $exists: false } })
      .select('+data');
    if (
      !file ||
      !(await this.messages.exists({ ...t.filter, attachmentIds: file._id }))
    )
      throw missing();
    return file;
  }
  async system(
    kind: ThreadModel,
    ref: Types.ObjectId,
    companyId: Types.ObjectId,
    actor: Actor,
    body: string,
    changes: Change[] = [],
    recordVersion?: number,
  ) {
    const key = recordKey(kind, ref);
    const saved = await this.messages.create({
      companyId,
      resModel: kind,
      resId: ref,
      ...stamp(actor),
      kind: 'system',
      body,
      changes,
    });
    await this.gateway.publish(
      key,
      recordVersion === undefined
        ? 'chatter.message.created'
        : 'record.updated',
      recordVersion,
    );
    if (recordVersion !== undefined) {
      const t = await this.registry.resolve(actor, key).catch(() => null);
      if (t) await this.notify(t, saved._id, [], 'change');
    }
    return saved;
  }
  async schedule(t: ThreadRecord, raw: unknown, ref?: string) {
    if (!t.permissions.schedule) throw denied();
    const data = input(
      raw,
      ref
        ? [
            'version',
            'action',
            'summary',
            'description',
            'dueDate',
            'assignedTo',
            'feedback',
          ]
        : ['typeId', 'summary', 'description', 'dueDate', 'assignedTo'],
    );
    const prev = ref
      ? await this.activities.findOne({ ...t.filter, _id: id(ref) }).lean()
      : null;
    if (ref && !prev) throw missing();
    if (prev) {
      version(data, prev);
      if (prev.status !== 'planned') throw stale();
      if (!t.permissions.manageThread && !eq(prev.assignedTo, t.scope.user._id))
        throw denied();
    }
    const action = prev
      ? choice(data.action, 'action', ['edit', 'done', 'cancelled'] as const)
      : 'create';
    const actor = t.scope.user;
    const info: Partial<Activity> = {};
    if (action === 'create' || action === 'edit') {
      if (!prev) {
        const type = await this.typeService.types
          .findOne({
            _id: id(data.typeId, 'typeId'),
            ...this.typeService.applicable(t.activityModel),
          })
          .lean();
        if (!type)
          invalid('typeId', 'Choose an active, applicable activity type.');
        Object.assign(info, {
          typeId: type._id,
          typeName: type.name,
          icon: type.icon,
        });
      }
      const responsible = id(data.assignedTo, 'assignedTo');
      if (!t.permissions.manageThread && !eq(responsible, actor._id))
        throw denied();
      const available = await t.participants({
        ids: [responsible],
        responsible: true,
      });
      if (!available.length)
        invalid('assignedTo', 'Choose a user who can read this record.');
      Object.assign(info, {
        summary: str(data.summary, 'summary', 200),
        assignedTo: responsible,
        dueDate: date(data.dueDate, 'dueDate'),
        description: textBody(
          data.description ?? '',
          'description',
          5000,
          false,
        ),
      });
    } else {
      Object.assign(info, {
        status: action,
        feedback: textBody(data.feedback ?? '', 'feedback', 2000, false),
        ...(action === 'done' ? { completedAt: new Date() } : {}),
      });
    }
    const saved = prev
      ? await this.activities.findOneAndUpdate(
          {
            ...t.filter,
            _id: prev._id,
            version: prev.version,
            status: 'planned',
          },
          { $set: info, $inc: { version: 1 } },
          { new: true, runValidators: true },
        )
      : await this.activities.create({
          ...t.filter,
          ...info,
          createdBy: actor._id,
        });
    if (!saved) throw stale();
    const verb = {
      edit: 'Updated',
      create: 'Scheduled',
      done: 'Completed',
      cancelled: 'Cancelled',
    }[action];
    const message = await this.system(
      t.key.resModel,
      t.filter.resId,
      t.filter.companyId,
      actor,
      verb +
        ' ' +
        saved.typeName +
        ': ' +
        saved.summary +
        (saved.feedback ? ' — ' + saved.feedback : ''),
      [
        {
          field: 'Activity',
          before: prev?.status ?? null,
          after: saved.status,
        },
        {
          field: 'Due date',
          before: prev?.dueDate ?? null,
          after: saved.dueDate,
        },
      ],
    );
    await this.notify(t, message._id, [saved.assignedTo], 'activity');
    await this.gateway.publish(t.key, 'chatter.activity.' + action);
    return saved;
  }
}
