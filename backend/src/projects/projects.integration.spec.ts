import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import mongoose, { Connection } from 'mongoose';
import { ThreadService } from '../communication/thread.service';
import { WebSocket } from 'ws';
import { WorkSeeder } from './work.seeder';
import { MailService } from '../mail/mail.service';
import { dueDay, today } from './work.validation';
import type { Server } from 'node:http';
import type { Group } from '../schemas/groups.schema';
import type { Company } from '../schemas/company.schema';
import type { Partner } from '../schemas/partner.schema';
import type { User } from '../schemas/user.schema';
import type { CrmLead } from '../crm/schemas/crm-lead.schema';
import type { CrmSalesTeam } from '../crm/schemas/crm-sales-team.schema';
import type { RequestHandler } from 'express';
import type { Message } from '../communication/communication.schemas';

// Supertest's untyped response body is narrowed at the HTTP boundary.
type FixtureBody = {
  employeeCode: string;
  companies: { _id: string }[];
  restore: { _id: string; version: number }[];
  userId: string;
  contact?: { _id: string };
  account?: object;
  invitation?: string;
  _access: object;
  minutes: number;
  canCreate: boolean;
  allowTimesheets: boolean;
  allowSubtasks: boolean;
  _id: string;
  version: number;
  favorite: boolean;
  total: number;
  groups: unknown[];
  records: { _id: string; code: string; counts: object }[];
  types: { _id: string; name: string; dueDate: string }[];
  messages: { _id: string }[];
  activities: { _id: string }[];
  people: { _id: string }[];
  followers: { userId: string }[];
  permissions: {
    comment: boolean;
    email: boolean;
    schedule: boolean;
    manageThread: boolean;
  };
  today: string;
  status: string;
  delivery: string;
  mentionedIds: string[];
  typeName: string;
  startedAt?: string;
  completedAt?: string;
  assigneeIds: string[];
  stageId: string;
};
interface TestRequest extends PromiseLike<{ body: FixtureBody }> {
  expect(status: number): PromiseLike<{ body: FixtureBody }>;
}
function parseEvent(data: unknown) {
  if (!Buffer.isBuffer(data)) throw new Error('Expected a WebSocket buffer');
  return JSON.parse(data.toString('utf8')) as { event: string };
}

describe('activity date rules', () => {
  it('clamps month ends and treats the due date as a local calendar day', () => {
    expect(dueDay('2028-01-31', 1, 'months')).toBe('2028-02-29');
    expect(dueDay('2026-12-29', 1, 'weeks')).toBe('2027-01-05');
    expect(today('Asia/Kolkata')).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});

const integration = process.env.PROJECT_TEST_MONGO_URI
  ? describe
  : describe.skip;
integration('Project and communication HTTP and WebSocket integration', () => {
  let app: INestApplication, db: Connection, url: string;
  const dbName = 'codex_work_test_' + randomUUID().replaceAll('-', '');
  const sockets: WebSocket[] = [];
  const transport = jest.fn();
  const invites = jest.fn();
  const ids: Record<string, string> = {},
    tokens: Record<string, string> = {};
  let company: string,
    other: string,
    project: string,
    task: string,
    stage: string,
    version: number;
  const req = (
    method: 'get' | 'post' | 'put',
    path: string,
    who = 'admin',
    body?: object,
  ) => {
    const r = request(app.getHttpServer() as Server)
      [method](path)
      .set('Cookie', tokens[who]);
    return (body ? r.send(body) : r) as unknown as TestRequest;
  };
  const post = (path: string, data: object, who = 'admin') =>
    req('post', path, who, data);
  const rec = (model: string, ref?: string) =>
    '/work/records/' + model + (ref ? '/' + ref : '');
  const thread = (model: string, ref: string) =>
    '/communication/thread/' + model + '/' + ref;
  const socket = async (who: string, model: string, ref: string) => {
    const client = new WebSocket(
      url.replace('http:', 'ws:') + '/communication/live',
      { headers: { Cookie: tokens[who], Origin: 'http://localhost:3000' } },
    );
    sockets.push(client);
    await once(client, 'open');
    const event = once(client, 'message');
    client.send(JSON.stringify({ action: 'join', model, id: ref }));
    const result = parseEvent((await event)[0]);
    return { client, result };
  };
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_DEMO_USER = 'false';
    process.env.JWT_ACCESS_SECRET = randomUUID();
    process.env.JWT_REFRESH_SECRET = randomUUID();
    process.env.ALLOWED_URL = 'http://localhost:3000';
    process.env.MONGODB_URI = process.env.PROJECT_TEST_MONGO_URI!;
    db = await mongoose
      .createConnection(process.env.PROJECT_TEST_MONGO_URI!, {
        dbName,
        serverSelectionTimeoutMS: 5000,
      })
      .asPromise();
    const { AppModule } =
      jest.requireActual<typeof import('../app.module')>('../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getConnectionToken())
      .useValue(db)
      .overrideProvider(MailService)
      .useValue({ sendRecordEmail: transport, sendPasswordResetEmail: invites })
      .compile();
    app = module.createNestApplication({ logger: false });
    const parseCookies = cookieParser as () => RequestHandler;
    app.use(parseCookies());
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    company = String(
      (
        await db
          .model<Company>('Company')
          .create({ name: 'Work A', code: 'WORK_A' })
      )._id,
    );
    other = String(
      (
        await db
          .model<Company>('Company')
          .create({ name: 'Work B', code: 'WORK_B' })
      )._id,
    );
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    await Promise.all(Object.values(db.models).map((m) => m.init()));
    const sales = { model: 'leads', read: true, write: true };
    await db.model<Group>('Group').create([
      {
        name: 'CRM Seller',
        companyIds: [company, other],
        modelAccess: [sales],
      },
      {
        name: 'CRM Manager',
        companyIds: [company],
        modelAccess: [
          sales,
          { model: 'crm_team', read: true, write: true },
          { model: 'crm_email', read: true, create: true },
        ],
      },
    ]);
    const groups = await db.model<Group>('Group').find().lean();
    for (const [name, role] of Object.entries({
      admin: 'Project Administrator',
      manager: 'Project Manager',
      alice: 'Project User',
      bob: 'Project User',
      outsider: 'Project User',
      foreign: 'Project Administrator',
      tech: 'Technical Settings',
      seller: 'CRM Seller',
      colleague: 'CRM Seller',
      leader: 'CRM Manager',
      remote: 'CRM Seller',
      hr: 'HR Administrator',
      provision: 'HR Administrator',
      dual: 'Project User',
      portalAdmin: 'HR Administrator',
      worker: 'Project User',
      peer: 'Project User',
      planner: 'Project Manager',
      noEmployee: 'Project User',
      hire: 'Project User',
    })) {
      const group = groups.find((g) => g.name === role)!;
      expect(group).toBeDefined();
      const user = await db.model<User>('User').create({
        name,
        login: name,
        email: name + '@example.test',
        password: 'unused',
        status: 'active',
        companyIds: [name === 'foreign' || name === 'remote' ? other : company],
        groupIds: [
          group._id,
          ...groups
            .filter(
              (g) =>
                (g.name === 'Employee Account Provisioning' &&
                  ['portalAdmin', 'provision'].includes(name)) ||
                (g.name === 'Internal Account Provisioning' &&
                  name === 'provision') ||
                (g.name === 'Timesheet User' &&
                  [
                    'worker',
                    'peer',
                    'planner',
                    'noEmployee',
                    'dual',
                    'hire',
                  ].includes(name)),
            )
            .map((g) => g._id),
        ],
      });
      ids[name] = String(user._id);
      tokens[name] =
        'access_token=' +
        app.get(JwtService).sign(
          {
            sub: ids[name],
            login: name,
            sid: 'test',
            ver: 0,
            jti: randomUUID(),
            type: 'access',
          },
          { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '1h' },
        );
    }
  }, 60000);
  afterAll(async () => {
    for (const ws of sockets) ws.terminate();
    if (app) await app.close();
    if (db?.readyState !== mongoose.STATES.connected)
      db = await mongoose
        .createConnection(process.env.PROJECT_TEST_MONGO_URI!, {
          dbName,
          serverSelectionTimeoutMS: 5000,
        })
        .asPromise();
    if (db.name === dbName && /^codex_work_test_[a-f0-9]{32}$/.test(db.name))
      await db.dropDatabase();
    await db.close();
  }, 30000);
  it('seeds six types once and restricts configuration independently of Projects', async () => {
    const types = '/communication/types';
    await post(types + '/search', {}, 'manager').expect(403);
    await post(types + '/search', {}, 'admin').expect(403);
    const list = (
      await post(types + '/search', { order: 'sequence asc' }, 'tech').expect(
        201,
      )
    ).body;
    expect(list.records.map((v: { code: string }) => v.code)).toEqual([
      'todo',
      'email',
      'call',
      'meeting',
      'follow_up',
      'review',
    ]);
    const todo = list.records[0];
    await req('put', types + '/' + todo._id, 'tech', {
      code: 'hack',
      version: 0,
    }).expect(400);
    await req('put', types + '/' + todo._id, 'tech', {
      name: 'My type',
      active: false,
      version: 0,
    }).expect(200);
    await Promise.all([
      app.get(WorkSeeder).onApplicationBootstrap(),
      app.get(WorkSeeder).onApplicationBootstrap(),
    ]);
    expect(await db.model('MailActivityType').countDocuments()).toBe(6);
    expect(await db.model('MailActivityType').findById(todo._id)).toMatchObject(
      { name: 'My type', active: false },
    );
    for (const change of [
      { delayCount: -1 },
      { delayCount: 1.2 },
      { icon: '<svg onload>' },
      { resModels: ['User'] },
      { isSystem: true },
      { defaultUserId: ids.foreign },
    ]) {
      await post(
        types,
        {
          code: 'test',
          name: 'Bad',
          icon: 'mail',
          category: 'email',
          ...change,
        },
        'tech',
      ).expect(400);
    }
    await post(
      types,
      {
        code: 'test',
        name: 'Custom review',
        icon: 'file-check',
        category: 'generic',
        resModels: ['ProjectTask'],
        defaultSummary: 'Check scope',
        delayCount: 2,
        delayUnit: 'weeks',
        defaultUserId: ids.outsider,
      },
      'tech',
    ).expect(201);
    const applicable = async (model: string) =>
      post(
        types + '/search',
        { domain: [['resModels', '=', model]] },
        'tech',
      ).expect(201);
    expect((await applicable('Project')).body.total).toBe(6);
    expect((await applicable('ProjectTask')).body.total).toBe(7);
  });
  it('applies company, manager, project visibility and membership checks', async () => {
    const values = {
      name: 'Discovery',
      allowSubtasks: true,
      companyId: company,
      managerId: ids.manager,
      memberIds: [ids.alice, ids.bob],
    };
    await post(rec('Project'), values, 'alice').expect(403);
    await post(rec('Project'), { ...values, memberIds: [ids.foreign] }).expect(
      400,
    );
    const created = await post(rec('Project'), values, 'manager').expect(201);
    project = created.body._id;
    await req('get', rec('Project', project), 'alice').expect(200);
    for (const who of ['outsider', 'foreign', 'tech']) {
      await req('get', rec('Project', project), who).expect(404);
      await req('get', thread('Project', project), who).expect(404);
    }
    await post(
      '/work/config/TaskStage',
      { companyId: company, name: 'Global' },
      'manager',
    ).expect(403);
    const result = await post(
      '/work/config/TaskStage',
      {
        companyId: company,
        name: 'Ready for QA',
        projectIds: [project],
        sequence: 45,
      },
      'manager',
    ).expect(201);
    stage = result.body._id;
    await post(
      '/work/config/TaskStage',
      { companyId: company, name: 'Bad', projectIds: [project] },
      'alice',
    ).expect(403);
    const data = {
      name: 'Review scope',
      projectId: project,
      companyId: company,
    };
    await post(rec('ProjectTask'), {
      ...data,
      assigneeIds: [ids.outsider],
    }).expect(400);
    await post(
      rec('ProjectTask'),
      { ...data, assigneeIds: [ids.bob] },
      'alice',
    ).expect(403);
    const createdTask = await post(rec('ProjectTask'), data, 'alice').expect(
      201,
    );
    task = createdTask.body._id;
    version = createdTask.body.version;
    await req('put', rec('ProjectTask', task), 'alice', {
      version,
      isUrgent: true,
    }).expect(403);
    await req('put', rec('ProjectTask', task), 'admin', {
      version,
      completedAt: new Date(),
    }).expect(400);
    await post('/work/records/ProjectTask/search', {
      filters: [{ $ne: null }],
    }).expect(400);
  });
  it('starts, prioritizes and moves a task with optimistic concurrency and private stars', async () => {
    const path = rec('ProjectTask', task);
    const action = '/work/tasks/' + task + '/action';
    const start = (
      await post(action, { action: 'start', version }, 'alice').expect(201)
    ).body;
    expect(start.assigneeIds).toEqual([ids.alice]);
    expect(start.startedAt).toBeTruthy();
    await post(
      action,
      { action: 'assign', version: start.version },
      'bob',
    ).expect(403);
    await post(
      action,
      { action: 'move', stageId: stage, version },
      'alice',
    ).expect(409);
    const moved = (
      await post(
        action,
        { action: 'move', stageId: stage, version: start.version },
        'alice',
      ).expect(201)
    ).body;
    expect(moved.stageId).toBe(stage);
    await req('put', path, 'alice', {
      version: moved.version,
      priority: 3,
      isUrgent: true,
    }).expect(200);
    await req('put', path + '/favorite', 'bob', { favorite: true }).expect(200);
    expect((await req('get', path, 'bob')).body.favorite).toBe(true);
    const read = (await req('get', path, 'alice')).body;
    expect(read).toMatchObject({
      favorite: false,
      isUrgent: true,
      priority: 3,
      stageId: stage,
    });
    version = read.version;
    const filtered = await post(
      rec('ProjectTask', 'search'),
      { filters: ['urgent', 'mine'], groupBy: 'isUrgent' },
      'alice',
    ).expect(201);
    expect(filtered.body.groups).toEqual([
      { key: 'true', label: 'Urgent', count: 1, urgent: 1 },
    ]);
    const board = await post(
      rec('ProjectTask', 'search'),
      { project, groupBy: 'stageId', order: 'urgent', board: true, limit: 16 },
      'alice',
    ).expect(201);
    expect(board.body.records).toEqual([
      expect.objectContaining({ _id: task, stageId: stage }),
    ]);
    expect(board.body.groups).toContainEqual(
      expect.objectContaining({ key: stage, count: 1, urgent: 1 }),
    );
    expect(board.body.groups).toContainEqual(
      expect.objectContaining({ count: 0 }),
    );
    expect(
      (await post(rec('ProjectTask', 'search'), {}, 'outsider')).body.total,
    ).toBe(0);
    await req('put', '/work/config/TaskStage/' + stage, 'manager', {
      version: 0,
      active: false,
    }).expect(409);
  });
  it('rejects cyclic parents and incompatible stages and computes actual completion counts', async () => {
    const sub = await post(
      rec('ProjectTask'),
      {
        name: 'Check',
        projectId: project,
        companyId: company,
        parentTaskId: task,
      },
      'manager',
    ).expect(201);
    await req('put', rec('ProjectTask', task), 'manager', {
      parentTaskId: sub.body._id,
      version,
    }).expect(400);
    const next = await post(
      rec('Project'),
      { name: 'Other project', companyId: company, managerId: ids.manager },
      'manager',
    ).expect(201);
    await post(
      rec('ProjectTask'),
      {
        name: 'Invalid',
        stageId: stage,
        companyId: company,
        projectId: next.body._id,
      },
      'manager',
    ).expect(400);
    const completed = await post(
      '/work/tasks/' + task + '/action',
      { version, action: 'done' },
      'alice',
    ).expect(201);
    expect(completed.body.completedAt).toBeTruthy();
    const list = await post(rec('Project', 'search'), {}, 'alice').expect(201);
    expect(list.body.records[0].counts).toMatchObject({
      total: 2,
      done: 1,
      urgent: 1,
    });
  });
  it('uses scoped type defaults, preserves snapshots and supports activity edits, cancellation and completion', async () => {
    const path = thread('ProjectTask', task);
    const options = (await req('get', path, 'alice').expect(200)).body;
    const type = options.types.find(
      (item: { name: string }) => item.name === 'Custom review',
    );
    if (!type) throw new Error('Expected the custom review type');
    expect(type).toMatchObject({
      assignedTo: ids.alice,
      defaultSummary: 'Check scope',
      dueDate: dueDay(options.today, 2, 'weeks'),
    });
    expect(
      (await req('get', thread('Project', project), 'alice')).body.types.some(
        (item: { name: string }) => item.name === type.name,
      ),
    ).toBe(false);
    const draft = {
      typeId: type._id,
      assignedTo: ids.alice,
      summary: 'Audit review',
      dueDate: type.dueDate,
    };
    await post(
      path + '/activities',
      { ...draft, assignedTo: ids.outsider },
      'manager',
    ).expect(400);
    const saved = (await post(path + '/activities', draft, 'alice').expect(201))
      .body;
    const second = (await post(path + '/activities', draft, 'alice')).body;
    await req('put', path + '/activities/' + second._id, 'alice', {
      version: 0,
      action: 'cancelled',
    }).expect(200);
    await req('put', '/communication/types/' + type._id, 'tech', {
      active: false,
      version: 0,
    }).expect(200);
    await post(path + '/activities', draft, 'alice').expect(400);
    const updated = (
      await req('put', path + '/activities/' + saved._id, 'alice', {
        version: 0,
        action: 'edit',
        ...{
          summary: 'Review scope',
          dueDate: options.today,
          assignedTo: ids.alice,
        },
      }).expect(200)
    ).body;
    expect(updated.typeName).toBe('Custom review');
    const done = (
      await req('put', path + '/activities/' + saved._id, 'alice', {
        version: 1,
        action: 'done',
        feedback: 'Checked',
      }).expect(200)
    ).body;
    expect(done.status).toBe('done');
    expect(transport).not.toHaveBeenCalled();
  });
  it('keeps a single authorized CRM thread on conversion and switches applicable scheduling defaults', async () => {
    const team = await db.model<CrmSalesTeam>('CrmSalesTeam').create({
      name: 'Inbound',
      companyId: company,
      teamLeaderId: ids.leader,
      memberIds: [ids.seller, ids.colleague],
    });
    const lead = await db.model<CrmLead>('CrmLead').create({
      name: 'CRM thread',
      companyId: company,
      userId: ids.seller,
      salesTeamId: team._id,
    });
    const ref = String(lead._id),
      path = thread('CrmLead', ref);
    const types = '/communication/types';
    const createType = async (code: string, resModels: string[]) =>
      (
        await post(
          types,
          {
            code,
            name: code,
            resModels,
            icon: 'phone',
            category: 'call',
            defaultSummary: 'Contact ' + code,
            defaultUserId: ids.colleague,
          },
          'tech',
        ).expect(201)
      ).body;
    const leadType = await createType('qualify', ['CrmLead']);
    const opportunityType = await createType('quote', ['CrmOpportunity']);
    const both = await createType('sales_call', ['CrmLead', 'CrmOpportunity']);
    const applicable = (
      await post(
        types + '/search',
        { domain: [['resModels', '=', 'CrmLead']] },
        'tech',
      ).expect(201)
    ).body.records.map((t) => t.code);
    expect(applicable).toEqual(
      expect.arrayContaining(['qualify', 'sales_call', 'call']),
    );
    expect(applicable).not.toContain('quote');
    await post(types + '/search', {}, 'seller').expect(403);
    await req('get', path, 'tech').expect(403);
    for (const who of ['colleague', 'remote'])
      await req('get', path, who).expect(404);
    await req('get', thread('CrmOpportunity', ref), 'seller').expect(400);
    expect((await socket('colleague', 'CrmLead', ref)).result.event).toBe(
      'denied',
    );
    const get = async () => (await req('get', path, 'seller').expect(200)).body;
    const before = await get();
    expect(before.permissions).toMatchObject({
      comment: true,
      schedule: true,
      email: false,
      manageThread: false,
    });
    expect(before.people.map((p) => p._id).sort()).toEqual(
      [ids.leader, ids.seller].sort(),
    );
    expect(before.types).toContainEqual(
      expect.objectContaining({
        _id: leadType._id,
        assignedTo: ids.seller,
        defaultSummary: 'Contact qualify',
      }),
    );
    expect(before.types.map((t) => t._id)).toContain(both._id);
    expect(before.types.map((t) => t._id)).not.toContain(opportunityType._id);
    const leader = (await req('get', path, 'leader').expect(200)).body;
    expect(leader.permissions).toMatchObject({
      manageThread: true,
      email: true,
    });
    await post(
      path + '/messages',
      {
        kind: 'email',
        requestId: randomUUID(),
        body: 'Internal',
        subject: 'Test',
        recipients: ['test@example.test'],
      },
      'seller',
    ).expect(403);
    await post(
      path + '/followers',
      { userId: ids.colleague, follow: true },
      'leader',
    ).expect(403);
    await post(path + '/followers', { follow: true }, 'leader').expect(201);
    const { client, result } = await socket('leader', 'CrmLead', ref);
    expect(result.event).toBe('ready');
    const noteEvent = new Promise<void>((resolve) =>
      client.on('message', (data) => {
        if (parseEvent(data).event === 'chatter.message.created') resolve();
      }),
    );
    const note = (
      await post(
        path + '/messages',
        {
          kind: 'note',
          requestId: randomUUID(),
          body: 'Hello @leader @colleague',
        },
        'seller',
      ).expect(201)
    ).body;
    await noteEvent;
    expect(note.mentionedIds).toEqual([ids.leader]);
    const schedule = {
      typeId: leadType._id,
      assignedTo: ids.seller,
      summary: 'Qualify',
      dueDate: before.today,
    };
    await post(
      path + '/activities',
      { ...schedule, assignedTo: ids.colleague },
      'leader',
    ).expect(400);
    await post(
      path + '/activities',
      { ...schedule, typeId: opportunityType._id },
      'seller',
    ).expect(400);
    const planned = (
      await post(path + '/activities', schedule, 'seller').expect(201)
    ).body;
    await post(
      '/crm/leads/' + ref + '/convert',
      { version: 0 },
      'seller',
    ).expect(201);
    const converted = await get();
    expect(converted.messages.map((m) => m._id)).toContain(note._id);
    expect(converted.activities.map((a) => a._id)).toContain(planned._id);
    expect(converted.followers.map((f) => f.userId)).toContain(ids.leader);
    expect(converted.types.map((t) => t._id)).toEqual(
      expect.arrayContaining([opportunityType._id, both._id]),
    );
    expect(converted.types.map((t) => t._id)).not.toContain(leadType._id);
    await post(path + '/activities', schedule, 'seller').expect(400);
    await post(
      path + '/activities',
      { ...schedule, typeId: opportunityType._id },
      'seller',
    ).expect(201);
    await req('put', path + '/activities/' + planned._id, 'seller', {
      action: 'done',
      version: 0,
    }).expect(200);
    await db
      .model('CrmSalesTeam')
      .updateOne({ _id: team._id }, { $set: { active: false } });
    const revoked = once(client, 'message');
    await post(
      path + '/messages',
      {
        kind: 'note',
        requestId: randomUUID(),
        body: 'Private after reassignment',
      },
      'seller',
    ).expect(201);
    expect(parseEvent((await revoked)[0]).event).toBe('revoked');
    await req('get', path, 'leader').expect(404);
  }, 30000);
  it('batches authorized activity counts by local day and hides other CRM records', async () => {
    const deals = await db.model<CrmLead>('CrmLead').create([
      { name: 'Widget lead', companyId: company, userId: ids.seller },
      {
        name: 'Widget opportunity',
        type: 'opportunity',
        companyId: company,
        userId: ids.seller,
      },
      { name: 'Private lead', companyId: company, userId: ids.colleague },
    ]);
    const [lead, opportunity, hidden] = deals.map((r) => String(r._id));
    const summary = (refs: unknown, actor = 'seller') =>
      request(app.getHttpServer() as Server)
        .post('/communication/activities/CrmLead/summary')
        .set('Cookie', tokens[actor])
        .set('X-Company-Id', company)
        .send({ ids: refs });
    const path = thread('CrmLead', lead) + '/activities';
    const data = (await req('get', path, 'seller').expect(200)).body;
    expect(data).not.toHaveProperty('messages');
    const schedule = (dueDate: string, summary: string) =>
      post(
        path,
        { typeId: data.types[0]._id, assignedTo: ids.seller, summary, dueDate },
        'seller',
      ).expect(201);
    await schedule(data.today, 'Today');
    const overdue = (await schedule('2000-01-01', 'Past')).body;
    await schedule('2099-01-01', 'Future');
    const batch = await summary([lead, opportunity, hidden, lead]).expect(201);
    const records = batch.body as { _id: string }[];
    expect(records).toHaveLength(2);
    expect(records.find((r) => r._id === lead)).toMatchObject({
      canSchedule: true,
      today: 1,
      overdue: 1,
      upcoming: 1,
      next: { summary: 'Past' },
    });
    expect(records.find((r) => r._id === opportunity)).toMatchObject({
      today: 0,
      overdue: 0,
      upcoming: 0,
    });
    await summary([lead], 'colleague').expect(201, []);
    await summary([lead], 'remote').expect(403);
    await summary([{ $ne: null }]).expect(400);
    await req('put', path + '/' + overdue._id, 'seller', {
      action: 'done',
      version: 0,
    }).expect(200);
    expect((await summary([lead])).body).toMatchObject([
      { overdue: 0, next: { summary: 'Today' } },
    ]);
  });
  it('links an owned CRM opportunity once and preserves the company and customer', async () => {
    const source = await db.model<CrmLead>('CrmLead').create({
      name: 'Delivery',
      type: 'opportunity',
      status: 'won',
      active: true,
      userId: ids.admin,
      companyId: company,
      companyName: 'Studio',
      description: 'Confirm milestones',
    });
    const path = '/work/opportunity/' + String(source._id);
    await post(path, {}).expect(403);
    await db
      .model('Group')
      .updateOne(
        { name: 'Project Administrator' },
        { $push: { modelAccess: { model: 'leads', read: true } } },
      );
    await post(path, {}, 'foreign').expect(404);
    const first = (await post(path, {}).expect(201)).body;
    const second = (await post(path, {}).expect(201)).body;
    expect(first).toMatchObject({
      opportunityId: String(source._id),
      companyId: company,
      customerName: 'Studio',
    });
    expect(second._id).toBe(first._id);
    expect(
      await db.model('Project').countDocuments({ opportunityId: source._id }),
    ).toBe(1);
  });
  it('archives and restores records and keeps grouped counts distinct for shared assignments', async () => {
    const create = await post(rec('ProjectTask'), {
      projectId: project,
      companyId: company,
      name: 'Shared review',
      assigneeIds: [ids.alice, ids.bob],
    }).expect(201);
    const url = rec('ProjectTask', create.body._id);
    const results = (
      await post(rec('ProjectTask', 'search'), {
        project,
        q: 'Shared review',
        groupBy: 'assigneeIds',
      }).expect(201)
    ).body;
    expect(results.total).toBe(1);
    expect(results.groups).toHaveLength(2);
    await req('put', url, 'alice', { version: 0, active: false }).expect(403);
    await req('put', url, 'manager', { version: 0, active: false }).expect(200);
    const archived = (
      await post(rec('ProjectTask', 'search'), {
        project,
        filters: ['archived'],
      })
    ).body;
    expect(archived.records).toEqual([
      expect.objectContaining({ _id: create.body._id }),
    ]);
    await req('put', url, 'manager', { version: 1, active: true }).expect(200);
    await req('put', url, 'manager', {
      version: 2,
      assigneeIds: [ids.alice],
    }).expect(200);
  });
  it('authenticates room joins, deduplicates notes, limits mentions, and revokes subscribers', async () => {
    for (const [kind, ref] of [
      ['Project', project],
      ['ProjectTask', task],
    ]) {
      const path = thread(kind, ref);
      const denied = await socket('outsider', kind, ref);
      expect(denied.result.event).toBe('denied');
      const { client, result } = await socket('bob', kind, ref);
      expect(result.event).toBe('ready');
      await post(path + '/followers', { follow: true }, 'bob').expect(201);
      await post(path + '/followers', { follow: true }, 'bob').expect(201);
      const note = {
        kind: 'note',
        body: 'Internal only @bob @outsider',
        requestId: randomUUID(),
      };
      const signal = new Promise<void>((resolve) =>
        client.on('message', (data) => {
          if (parseEvent(data).event === 'chatter.message.created') resolve();
        }),
      );
      const saved = (await post(path + '/messages', note, 'alice').expect(201))
        .body;
      await signal;
      expect(saved.mentionedIds).toEqual([ids.bob]);
      expect((await post(path + '/messages', note, 'alice')).body._id).toBe(
        saved._id,
      );
      expect(
        await db
          .model('MailMessage')
          .countDocuments({ requestId: note.requestId }),
      ).toBe(1);
      expect(
        await db
          .model('MailNotification')
          .countDocuments({ sourceId: saved._id }),
      ).toBe(1);
      await post(
        path + '/messages',
        { ...note, kind: 'system' },
        'alice',
      ).expect(400);
      await post(
        path + '/messages',
        {
          ...note,
          kind: 'email',
          subject: 'No',
          recipients: ['a@example.test'],
        },
        'alice',
      ).expect(403);
      client.close();
      await once(client, 'close');
      const offline = (
        await post(
          path + '/messages',
          { ...note, body: 'Offline note', requestId: randomUUID() },
          'alice',
        )
      ).body;
      const rejoined = await socket('bob', kind, ref);
      expect(rejoined.result.event).toBe('ready');
      expect(
        (await req('get', path, 'bob')).body.messages.some(
          (m: { _id: string }) => m._id === offline._id,
        ),
      ).toBe(true);
    }
    const subscribed = await socket('bob', 'ProjectTask', task);
    const revoked = once(subscribed.client, 'message');
    await req('put', rec('Project', project), 'manager', {
      version: 0,
      memberIds: [ids.alice],
    }).expect(200);
    expect(parseEvent((await revoked)[0]).event).toBe('revoked');
    await req('get', thread('ProjectTask', task), 'bob').expect(404);
    await post(
      thread('ProjectTask', task) + '/followers',
      { follow: true },
      'bob',
    ).expect(404);
    expect(transport).not.toHaveBeenCalled();
  }, 30000);
  it('keeps external email separate, records failure accurately, and retries without duplicate submission', async () => {
    transport
      .mockRejectedValueOnce(
        Object.assign(new Error('no smtp'), { code: 'ENOCONFIG' }),
      )
      .mockResolvedValue({ accepted: 1, rejected: 0, providerId: 'test' });
    const path = thread('Project', project) + '/messages';
    const data = {
      kind: 'email',
      requestId: randomUUID(),
      body: 'External update',
      subject: 'Scope',
      recipients: ['client@example.test'],
    };
    const sent = (await post(path, data).expect(201)).body;
    expect(sent.delivery).toBe('queued');
    expect((await post(path, data)).body._id).toBe(sent._id);
    const worker = app.get(ThreadService);
    await worker.drain();
    expect(
      (await db.model<Message>('MailMessage').findById(sent._id))?.delivery,
    ).toBe('failed');
    await post(path + '/' + sent._id + '/retry', {}).expect(201);
    await worker.drain();
    expect(
      (await db.model<Message>('MailMessage').findById(sent._id))?.delivery,
    ).toBe('accepted');
    expect(transport).toHaveBeenCalledTimes(2);
  });
  const staff = '/hr/employees',
    time = '/hr/time';
  const createStaff = async (name: string, extra: object = {}) =>
    (
      await post(staff, { name, companyId: company, ...extra }, 'hr').expect(
        201,
      )
    ).body;
  const link = async (name: string) => {
    const workEmail = name + '@example.test';
    const e = await createStaff(name, { workEmail });
    const path = staff + '/' + e._id + '/account';
    const candidate = (await req('get', path, 'provision').expect(200)).body;
    return (
      await post(
        path,
        {
          version: 0,
          action: 'link',
          userId: ids[name],
          confirmEmail: workEmail,
          contactId: candidate.contact?._id,
        },
        'provision',
      ).expect(201)
    ).body;
  };
  it('scopes Employee Chatter to HR and the linked internal employee, including live updates and activity defaults', async () => {
    const emp = await link('alice');
    const ref = emp._id;
    const path = thread('Employee', ref);
    const settings = '/communication/types';
    const onboarding = (
      await post(
        settings,
        {
          code: 'employee_check_in',
          name: 'Employee check-in',
          icon: 'calendar',
          category: 'meeting',
          resModels: ['Employee'],
          defaultSummary: 'Check in with your team',
          defaultUserId: ids.hr,
          delayCount: 2,
        },
        'tech',
      ).expect(201)
    ).body;
    const crmOnly = (
      await post(
        settings,
        {
          code: 'deal_only',
          name: 'Deal only',
          category: 'call',
          icon: 'phone',
          resModels: ['CrmLead'],
        },
        'tech',
      ).expect(201)
    ).body;
    const filtered = (
      await post(
        settings + '/search',
        { domain: [['resModels', '=', 'Employee']] },
        'tech',
      ).expect(201)
    ).body;
    expect(filtered.records.map((r) => r.code)).toEqual(
      expect.arrayContaining(['employee_check_in', 'call']),
    );
    expect(filtered.records.map((r) => r.code)).not.toContain('deal_only');
    const overview = async (who: string) =>
      (await req('get', path, who).expect(200)).body;
    const adminView = await overview('hr');
    expect(adminView.permissions).toMatchObject({
      comment: true,
      schedule: true,
      manageThread: true,
      email: false,
    });
    expect(adminView.types).toContainEqual(
      expect.objectContaining({
        _id: onboarding._id,
        assignedTo: ids.hr,
        defaultSummary: 'Check in with your team',
        dueDate: dueDay(adminView.today, 2, 'days'),
      }),
    );
    expect(adminView.types.map((t) => t._id)).not.toContain(crmOnly._id);
    expect(adminView.people.map((p) => p._id)).not.toContain(ids.bob);
    const own = await overview('alice');
    expect(own.permissions).toMatchObject({
      comment: true,
      schedule: true,
      manageThread: false,
      email: false,
    });
    expect(own.types).toContainEqual(
      expect.objectContaining({ _id: onboarding._id, assignedTo: ids.alice }),
    );
    for (const who of ['bob', 'tech', 'foreign'])
      await req('get', path, who).expect(404);
    expect((await socket('bob', 'Employee', ref)).result.event).toBe('denied');
    const { client, result } = await socket('alice', 'Employee', ref);
    expect(result.event).toBe('ready');
    const update = once(client, 'message');
    const note = (
      await post(
        path + '/messages',
        { kind: 'note', body: 'Welcome to the team', requestId: randomUUID() },
        'hr',
      ).expect(201)
    ).body;
    expect(parseEvent((await update)[0]).event).toBe('chatter.message.created');
    expect((await overview('alice')).messages.map((m) => m._id)).toContain(
      note._id,
    );
    await post(
      path + '/followers',
      { follow: true, userId: ids.bob },
      'hr',
    ).expect(403);
    await post(
      path + '/followers',
      { follow: true, userId: ids.alice },
      'hr',
    ).expect(201);
    await post(
      path + '/messages',
      { kind: 'email', requestId: randomUUID(), body: 'No' },
      'hr',
    ).expect(403);
    const schedule = {
      typeId: onboarding._id,
      assignedTo: ids.alice,
      summary: 'First week',
      dueDate: own.today,
    };
    await post(
      path + '/activities',
      { ...schedule, typeId: crmOnly._id },
      'hr',
    ).expect(400);
    await post(
      path + '/activities',
      { ...schedule, assignedTo: ids.bob },
      'hr',
    ).expect(400);
    await post(
      path + '/activities',
      { ...schedule, assignedTo: ids.hr },
      'alice',
    ).expect(403);
    const activity = (
      await post(path + '/activities', schedule, 'hr').expect(201)
    ).body;
    expect((await overview('alice')).activities.map((a) => a._id)).toContain(
      activity._id,
    );

    const summaries = async (who: string) =>
      (
        await request(app.getHttpServer() as Server)
          .post('/communication/activities/Employee/summary')
          .set('Cookie', tokens[who])
          .set('X-Company-Id', company)
          .send({ ids: [ref] })
          .expect(201)
      ).body as unknown;
    expect(await summaries('alice')).toMatchObject([
      { _id: ref, today: 1, canSchedule: true },
    ]);
    expect(await summaries('bob')).toEqual([]);
    await req('put', settings + '/' + onboarding._id, 'tech', {
      version: 0,
      resModels: ['Project'],
    }).expect(200);
    expect((await overview('hr')).types.map((t) => t._id)).not.toContain(
      onboarding._id,
    );
    await post(path + '/activities', schedule, 'hr').expect(400);
    await req('put', path + '/activities/' + activity._id, 'alice', {
      version: 0,
      action: 'done',
    }).expect(200);

    const archived = (
      await req('put', staff + '/' + ref, 'hr', {
        version: emp.version,
        active: false,
      }).expect(200)
    ).body;
    expect((await overview('hr')).permissions).toMatchObject({
      comment: false,
      schedule: false,
      manageThread: false,
      email: false,
    });
    await post(
      path + '/messages',
      { kind: 'note', requestId: randomUUID(), body: 'No' },
      'alice',
    ).expect(403);
    await post(path + '/activities', schedule, 'hr').expect(403);
    const revoked = once(client, 'message');
    await post(
      staff + '/' + ref + '/account',
      { version: archived.version, action: 'revoke', userId: ids.alice },
      'provision',
    ).expect(201);
    await req('get', path + '/history', 'alice').expect(404);
    expect(parseEvent((await revoked)[0]).event).toBe('revoked');
  }, 30000);
  it('keeps employees independent, private and company-scoped, including manager validation', async () => {
    const before = await db.model('User').countDocuments();
    const lead = await createStaff('Team leader', { employeeCode: 'emp-1' });
    const otherStaff = await createStaff('Report', { managerId: lead._id });
    expect(lead.userId).toBeUndefined();
    expect(lead._access).toMatchObject({
      admin: true,
      timesheets: true,
      accounts: false,
    });
    expect(await db.model('User').countDocuments()).toBe(before);
    expect(invites).not.toHaveBeenCalled();
    await post(
      staff,
      { companyId: company, name: 'No', employeeCode: 'EMP-1' },
      'hr',
    ).expect(400);
    await post(staff, { companyId: company, name: 'No' }, 'alice').expect(403);
    await post(staff, { companyId: other, name: 'No' }, 'hr').expect(403);
    await req('put', staff + '/' + lead._id, 'hr', {
      version: 0,
      managerId: otherStaff._id,
    }).expect(400);
    await req('get', staff + '/' + lead._id, 'manager').expect(404);
    await req('get', staff + '/' + lead._id + '/account', 'provision').expect(
      400,
    );
    await post(staff + '/search', { filters: ['linked'] }, 'alice').expect(403);
    await post(rec('Project'), { companyId: company, name: 'No' }, 'hr').expect(
      403,
    );
  });
  it('provisions explicitly, reuses contacts, protects internal grants and suspends only dedicated accounts', async () => {
    const workEmail = 'portal@example.test';
    const e = await createStaff('Portal test', { workEmail });
    const path = staff + '/' + e._id + '/account';
    const data = { action: 'portal', version: 0, confirmEmail: workEmail };
    await post(path, data, 'hr').expect(403);
    await post(path, { ...data, action: 'internal' }, 'portalAdmin').expect(
      403,
    );
    const saved = (await post(path, data, 'portalAdmin').expect(201)).body;
    expect(saved.account).toMatchObject({ accountType: 'portal' });
    expect(saved.invitation).toBe('accepted');
    expect(JSON.stringify(saved)).not.toMatch(/password|tokenHash/i);
    expect(
      (await post(path, data, 'portalAdmin').expect(201)).body.userId,
    ).toBe(saved.userId);
    expect(invites).toHaveBeenCalledTimes(1);
    expect(await db.model('Partner').countDocuments({ email: workEmail })).toBe(
      1,
    );
    const account = await db.model<User>('User').findById(saved.userId);
    expect(account?.groupIds).toHaveLength(0);
    tokens.portal =
      'access_token=' +
      app.get(JwtService).sign(
        {
          sub: saved.userId,
          login: workEmail,
          sid: 'test',
          ver: 0,
          jti: randomUUID(),
          type: 'access',
        },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '1h' },
      );
    await req('get', '/auth/user', 'portal').expect(200);
    await req('get', '/hr/options', 'portal').expect(403);
    await req('get', '/work/options', 'portal').expect(403);
    await post(
      path,
      { action: 'revoke', version: saved.version, userId: saved.userId },
      'portalAdmin',
    ).expect(201);
    expect((await db.model<User>('User').findById(saved.userId))?.status).toBe(
      'inactive',
    );
    const email = 'internal@example.test';
    const internal = await createStaff('Internal test', { workEmail: email });
    const invited = (
      await post(
        staff + '/' + internal._id + '/account',
        { action: 'internal', version: 0, confirmEmail: email },
        'provision',
      ).expect(201)
    ).body;
    expect(invited.account).toMatchObject({ accountType: 'internal' });
    expect(
      (await db.model<User>('User').findById(invited.userId))?.groupIds,
    ).toHaveLength(0);
  }, 30000);
  it('resolves own eligible assignments, preserves disabled history and broadcasts only scoped time invalidations', async () => {
    const employee = await link('worker'),
      peer = await link('peer');
    const employeePath = staff + '/' + employee._id;
    const profile = (await req('get', employeePath, 'worker').expect(200)).body;
    expect(profile._access).toMatchObject({
      self: true,
      admin: false,
      timesheets: true,
    });
    expect(profile.account).toBeUndefined();
    await req('get', employeePath, 'peer').expect(404);
    await req('get', employeePath, 'planner').expect(404);
    await req('put', employeePath, 'worker', {
      version: profile.version,
      department: 'Admin',
    }).expect(403);
    const edited = (
      await req('put', employeePath, 'worker', {
        version: profile.version,
        mobile: '123',
      }).expect(200)
    ).body;
    const duplicate = await createStaff('duplicate', {
      workEmail: 'worker@example.test',
    });
    await req(
      'get',
      staff + '/' + duplicate._id + '/account',
      'provision',
    ).expect(409);
    await expect(
      db
        .model('Employee')
        .updateOne({ _id: duplicate._id }, { $set: { userId: ids.worker } }),
    ).rejects.toMatchObject({ code: 11000 });
    const p = (
      await post(
        rec('Project'),
        {
          companyId: company,
          name: 'Launch',
          memberIds: [ids.worker, ids.peer, ids.noEmployee],
        },
        'planner',
      ).expect(201)
    ).body;
    expect(p).toMatchObject({ allowTimesheets: false, allowSubtasks: false });
    const projectUrl = rec('Project', p._id);
    const taskBody = {
      name: 'Test sign-off',
      companyId: company,
      projectId: p._id,
      assigneeIds: [ids.worker, ids.noEmployee],
      estimatedHours: 2,
    };
    const t = (await post(rec('ProjectTask'), taskBody, 'planner').expect(201))
      .body;
    const sub = { ...taskBody, parentTaskId: t._id };
    await post(rec('ProjectTask'), sub, 'planner').expect(400);
    const data = {
      taskId: t._id,
      description: 'Private details',
      date: '2026-08-18',
      durationMinutes: 75,
      requestId: randomUUID(),
    };
    await post(time, data, 'worker').expect(403);
    for (const key of ['allowTimesheets', 'allowSubtasks'])
      await req('put', projectUrl, 'worker', {
        version: 0,
        [key]: true,
      }).expect(403);
    const enabled = (
      await req('put', projectUrl, 'planner', {
        version: 0,
        allowTimesheets: true,
        allowSubtasks: true,
      }).expect(200)
    ).body;
    const child = (await post(rec('ProjectTask'), sub, 'planner').expect(201))
      .body;
    for (const durationMinutes of [0, -1, 1.5, 1441, '00:30'])
      await post(time, { ...data, durationMinutes }, 'worker').expect(400);
    for (const patch of [
      { employeeId: peer._id },
      { companyId: other },
      { createdBy: ids.peer },
      { date: '2026-02-31' },
      { description: ' ' },
    ])
      await post(time, { ...data, ...patch }, 'worker').expect(400);
    for (const actor of ['noEmployee', 'peer', 'planner'])
      await post(time, data, actor).expect(403);
    await post(time, data, 'foreign').expect(404);
    await post(time, data, 'hr').expect(404);
    expect(
      (await socket('peer', 'EmployeeTime', employee._id)).result.event,
    ).toBe('denied');
    const watch = await socket('worker', 'EmployeeTime', employee._id);
    const summary = await socket('planner', 'ProjectTime', p._id);
    const personal = await socket('peer', 'TaskTime', t._id);
    const updates: unknown[] = [];
    personal.client.on('message', (msg) => updates.push(msg));
    const live = once(watch.client, 'message'),
      managerUpdate = once(summary.client, 'message');
    const entry = (await post(time, data, 'worker').expect(201)).body;
    expect(parseEvent((await live)[0])).toEqual({
      event: 'timesheets.updated',
      id: employee._id,
      model: 'EmployeeTime',
    });
    expect(parseEvent((await managerUpdate)[0])).toEqual({
      event: 'timesheets.updated',
      id: p._id,
      model: 'ProjectTime',
    });
    expect((await post(time, data, 'worker').expect(201)).body._id).toBe(
      entry._id,
    );
    const history = { employeeId: employee._id };
    const search = time + '/search';
    const projectTime = time + '/budget/ProjectTime/' + p._id;
    expect((await post(search, history, 'worker')).body).toMatchObject({
      total: 1,
      minutes: 75,
      canCreate: true,
    });
    await post(search, history, 'planner').expect(404);
    expect((await post(search, history, 'hr')).body).toMatchObject({
      minutes: 75,
      canCreate: false,
      records: [
        { canEdit: false, canVoid: false, projectName: 'Restricted project' },
      ],
    });
    expect(
      (await post(search, { taskId: t._id }, 'planner')).body.records,
    ).toHaveLength(0);
    await req('put', time + '/' + entry._id, 'peer', {
      version: 0,
      void: true,
    }).expect(404);
    await req('put', time + '/' + entry._id, 'worker', {
      version: 0,
      employeeId: peer._id,
    }).expect(400);
    await req('put', time + '/' + entry._id, 'worker', {
      version: 0,
      durationMinutes: 90,
    }).expect(200);
    const childEntry = (
      await post(
        time,
        { ...data, requestId: randomUUID(), taskId: child._id },
        'worker',
      ).expect(201)
    ).body;
    expect((await req('get', projectTime, 'planner')).body.minutes).toBe(165);
    expect((await req('get', projectTime, 'peer')).body.minutes).toBe(0);
    expect(
      (await req('get', time + '/budget/TaskTime/' + t._id, 'planner')).body
        .minutes,
    ).toBe(90);
    await req('put', time + '/' + childEntry._id, 'worker', {
      version: 0,
      void: true,
    }).expect(200);
    expect((await req('get', projectTime, 'planner')).body.minutes).toBe(90);

    const archived = (
      await req('put', employeePath, 'hr', {
        active: false,
        version: edited.version,
      }).expect(200)
    ).body;
    await post(time, { ...data, requestId: randomUUID() }, 'worker').expect(
      403,
    );
    expect((await post(search, history, 'worker')).body).toMatchObject({
      minutes: 90,
      canCreate: false,
    });
    await req('put', employeePath, 'hr', {
      active: true,
      version: archived.version,
    }).expect(200);
    await req('put', projectUrl, 'planner', {
      version: enabled.version,
      allowSubtasks: false,
      allowTimesheets: false,
    }).expect(200);
    await post(rec('ProjectTask'), sub, 'planner').expect(400);
    expect(
      (await req('get', rec('ProjectTask', child._id), 'worker')).body,
    ).toMatchObject({ parentTaskId: t._id });
    await req('put', time + '/' + entry._id, 'worker', {
      version: 1,
      void: true,
    }).expect(403);
    await post(time, { ...data, requestId: randomUUID() }, 'worker').expect(
      403,
    );
    expect((await post(search, history, 'worker')).body).toMatchObject({
      minutes: 90,
      canCreate: false,
      records: [{ canEdit: false }],
    });
    expect(updates).toHaveLength(0);
    expect(
      await db
        .model('EmployeeAudit')
        .countDocuments({ timesheetId: { $exists: true } }),
    ).toBeGreaterThanOrEqual(4);
  }, 30000);
  it('retries a failed setup email explicitly without recreating a user or resending accepted invitations', async () => {
    const workEmail = 'retry@example.test';
    const employee = await createStaff('Mail retry', { workEmail });
    const endpoint = staff + '/' + employee._id + '/account';
    invites.mockRejectedValueOnce(new Error('Unavailable'));
    const failed = (
      await post(
        endpoint,
        { action: 'internal', confirmEmail: workEmail, version: 0 },
        'provision',
      ).expect(201)
    ).body;
    expect(failed.invitation).toBe('failed');
    const retry = {
      action: 'resend',
      userId: failed.userId,
      confirmEmail: workEmail,
      version: failed.version,
    };
    await post(endpoint, retry, 'portalAdmin').expect(403);
    const sent = (await post(endpoint, retry, 'provision').expect(201)).body;
    expect(sent.invitation).toBe('accepted');
    await post(
      endpoint,
      { ...retry, version: sent.version },
      'provision',
    ).expect(403);
    expect(await db.model('User').countDocuments({ email: workEmail })).toBe(1);
  });
  it('separates companies for the same login, reuses its confirmed contact and keeps shared access on unlink', async () => {
    const users = db.model<User>('User');
    await users.updateMany(
      { _id: { $in: [ids.dual, ids.provision] } },
      { $addToSet: { companyIds: other } },
    );
    const primary = await link('dual');
    const workEmail = 'dual@example.test';
    const second = (
      await post(
        staff,
        { companyId: other, name: 'Other employee', workEmail },
        'provision',
      ).expect(201)
    ).body;
    const contactId = primary.contact?._id;
    const path = staff + '/' + second._id + '/account';
    const p = (
      await post(
        rec('Project'),
        {
          name: 'Other company project',
          companyId: other,
          allowTimesheets: true,
          memberIds: [ids.dual],
        },
        'foreign',
      ).expect(201)
    ).body;
    const t = (
      await post(
        rec('ProjectTask'),
        {
          name: 'Other task',
          projectId: p._id,
          companyId: other,
          assigneeIds: [ids.dual],
        },
        'foreign',
      ).expect(201)
    ).body;
    const entry = {
      taskId: t._id,
      requestId: randomUUID(),
      date: '2026-02-18',
      durationMinutes: 25,
      description: 'Verify reporting scope',
    };
    await post(time, entry, 'dual').expect(403);
    const match = (await req('get', path, 'provision').expect(200)).body;
    expect(match.contact?._id).toBe(contactId);
    const action = {
      action: 'link',
      confirmEmail: workEmail,
      userId: ids.dual,
      version: 0,
    };
    await post(path, action, 'provision').expect(409);
    const linked = (
      await post(path, { ...action, contactId }, 'provision').expect(201)
    ).body;
    await post(time, entry, 'dual').expect(201);
    const byEmployee = (employeeId: string, who = 'dual') =>
      post(time + '/search', { employeeId }, who);
    expect((await byEmployee(primary._id)).body.minutes).toBe(0);
    expect((await byEmployee(second._id)).body.minutes).toBe(25);
    await byEmployee(second._id, 'hr').expect(404);
    expect(
      (
        await post(
          time + '/search',
          {
            employeeId: second._id,
            period: 'custom',
            from: '2026-02-18',
            to: '2026-02-18',
            q: 'Other task',
            groupBy: 'projectId',
          },
          'dual',
        )
      ).body.total,
    ).toBe(1);
    await post(
      path,
      { action: 'revoke', userId: ids.dual, version: linked.version },
      'provision',
    ).expect(201);
    await byEmployee(second._id).expect(404);
    await byEmployee(primary._id).expect(201);
    expect((await byEmployee(second._id, 'provision')).body.minutes).toBe(25);
    expect((await users.findById(ids.dual))?.status).toBe('active');
    expect(await db.model('Partner').countDocuments({ email: workEmail })).toBe(
      1,
    );
  }, 30000);
  it('creates a linked employee once from the saved user without touching login, contact or grants', async () => {
    const users = db.model<User>('User');
    const userAccess = await db.model<Group>('Group').create({
      name: 'User administration reader',
      companyIds: [company, other],
      modelAccess: [{ model: 'users', read: true }],
    });
    await users.updateMany(
      { _id: { $in: [ids.provision, ids.hr, ids.portalAdmin, ids.outsider] } },
      { $addToSet: { groupIds: userAccess._id } },
    );
    await users.updateOne(
      { _id: ids.provision },
      { $addToSet: { companyIds: other } },
    );
    const partner = await db.model<Partner>('Partner').create({
      name: 'New hire',
      email: 'hire@example.test',
      companyName: 'Work A',
      phone: '555-0101',
    });
    const person = ids.hire;
    await users.updateOne(
      { _id: person },
      {
        $set: {
          name: 'New hire',
          partnerId: partner._id,
          companyIds: [company, other],
          jobTitle: 'Engineer',
          department: 'Product',
          joinedAt: new Date('2026-07-09T00:00:00Z'),
          avatar_image: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          ),
          avatar_image_mime_type: 'image/png',
          hasAvatar: true,
        },
      },
    );
    const snapshot = () =>
      users
        .findById(person)
        .select('+password +avatar_image +authVersion +passwordResetTokenHash')
        .lean();
    const before = await snapshot();
    const initialUsers = await users.countDocuments();
    const initialContacts = await db.model('Partner').countDocuments();
    const mailCount = invites.mock.calls.length;
    const path = '/hr/users/' + person + '/employees';
    const preview = async (who = 'provision') =>
      (await req('get', path, who).expect(200)).body;
    const summary = await preview();
    expect(summary).toMatchObject({
      count: 0,
      defaults: {
        name: 'New hire',
        companyId: company,
        workPhone: '555-0101',
        jobPosition: 'Engineer',
        department: 'Product',
        joiningDate: '2026-07-09',
        contactName: 'New hire',
        hasAvatar: true,
      },
    });
    expect(JSON.stringify(summary)).not.toMatch(
      /password|tokenHash|avatar_image|groupIds|authVersion/i,
    );
    expect(summary.companies).toHaveLength(2);
    expect(await preview('hr')).toMatchObject({ count: 0, companies: [] });
    await req('get', path, 'outsider').expect(403);

    const values = {
      name: 'Sam Rao',
      companyId: company,
      jobPosition: 'Senior engineer',
      department: 'Engineering',
      joiningDate: '2026-11-02',
    };
    for (const who of ['hr', 'portalAdmin', 'outsider', 'hire'])
      await post(path, values, who).expect(403);
    await post(
      '/hr/users/' + ids.alice + '/employees',
      { companyId: other },
      'provision',
    ).expect(403);
    await post(staff + '/search', { userId: person }, 'outsider').expect(403);
    const manager = await createStaff('Manager A');
    for (const invalid of [
      { userId: ids.alice },
      { contactId: partner._id },
      { workEmail: 'different@example.test' },
      { joiningDate: '2026-02-31' },
      { department: {} },
      { jobPosition: 'x'.repeat(181) },
      { companyId: other, managerId: manager._id },
    ]) {
      await post(path, { ...values, ...invalid }, 'provision').expect(400);
    }
    const send = () =>
      request(app.getHttpServer() as Server)
        .post(path)
        .set('Cookie', tokens.provision)
        .send({ ...values, managerId: manager._id });
    const responses = await Promise.all([send(), send()]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const employee = responses.find((r) => r.status === 201)!
      .body as FixtureBody;
    expect(employee.employeeCode).toMatch(/^EMP-/);
    expect(employee).toMatchObject({
      ...values,
      active: true,
      userId: person,
      managerId: manager._id,
      contactId: String(partner._id),
      workPhone: '555-0101',
      workEmail: 'hire@example.test',
      hasImage: true,
    });
    expect(
      await db.model('EmployeeAudit').countDocuments({
        employeeId: employee._id,
        action: 'created from user',
        actorId: ids.provision,
      }),
    ).toBe(1);
    expect(
      await db
        .model('Employee')
        .countDocuments({ userId: person, companyId: company }),
    ).toBe(1);
    await post(path, values, 'provision').expect(409);
    expect(await preview()).toMatchObject({
      count: 1,
      singleId: employee._id,
      companies: [{ _id: other }],
    });
    const empUrl = staff + '/' + employee._id;
    const archived = (
      await req('put', empUrl, 'hr', {
        version: employee.version,
        active: false,
      }).expect(200)
    ).body;
    await post(path, values, 'provision').expect(409);
    expect(await preview()).toMatchObject({
      count: 1,
      restore: [{ _id: employee._id, version: archived.version }],
      companies: [{ _id: other }],
    });
    await post(path, { companyId: other }, 'provision').expect(201);
    expect(await preview()).toMatchObject({ count: 2, companies: [] });
    expect(await preview('hr')).toMatchObject({
      count: 1,
      singleId: employee._id,
      companies: [],
    });
    const filtered = (
      await post(staff + '/search', { userId: person }, 'provision').expect(201)
    ).body;
    expect(filtered.total).toBe(2);
    expect(
      (await post(staff + '/search', { userId: person }, 'hr').expect(201))
        .body,
    ).toMatchObject({
      total: 1,
      records: [{ _id: employee._id, active: false }],
    });
    expect(
      (
        await post(
          staff + '/search',
          { userId: person, filters: ['active'] },
          'provision',
        ).expect(201)
      ).body.total,
    ).toBe(1);
    await req('put', empUrl, 'hr', {
      version: archived.version,
      active: true,
    }).expect(200);
    expect((await preview()).restore).toHaveLength(0);
    expect(await snapshot()).toEqual(before);
    expect(await users.countDocuments()).toBe(initialUsers);
    expect(await db.model('Partner').countDocuments()).toBe(initialContacts);
    expect(invites).toHaveBeenCalledTimes(mailCount);
    const project = (
      await post(
        rec('Project'),
        {
          companyId: company,
          name: 'User creation check',
          memberIds: [person],
          allowTimesheets: true,
        },
        'planner',
      ).expect(201)
    ).body;
    const task = (
      await post(
        rec('ProjectTask'),
        {
          companyId: company,
          name: 'Assignment',
          projectId: project._id,
          assigneeIds: [person],
        },
        'planner',
      ).expect(201)
    ).body;
    const timeData = {
      date: '2026-11-03',
      description: 'First day',
      durationMinutes: 45,
      taskId: task._id,
      requestId: randomUUID(),
    };
    await post(time, { ...timeData, employeeId: person }, 'hire').expect(400);
    await post(time, timeData, 'hire').expect(201);
    expect(
      (
        await post(
          time + '/search',
          { employeeId: employee._id },
          'hire',
        ).expect(201)
      ).body.minutes,
    ).toBe(45);
  }, 30000);
});
