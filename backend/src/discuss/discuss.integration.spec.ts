import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import mongoose, { Connection, Types } from 'mongoose';
import { WebSocket, type RawData } from 'ws';
import type { Server } from 'node:http';
import type { RequestHandler } from 'express';
import { MessageEncryptionService } from './encryption/message-encryption.service';
import { MailService } from '../mail/mail.service';
import type { Group } from '../schemas/groups.schema';
import type { Company } from '../schemas/company.schema';
import type { User } from '../schemas/user.schema';

interface ApiOptions {
  body?: Record<string, unknown>;
  companyId?: string | null;
}

interface ApiResult<T> {
  status: number;
  body: T;
}

interface MemberSummary {
  id: string;
  name: string;
  login: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
  lastReadMessageId?: string;
  lastReadAt?: string;
  online: boolean;
}

interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  name?: string;
  description?: string;
  companyId: string;
  createdBy: string;
  directKey?: string;
  lastMessage?: {
    id: string;
    senderId: string;
    senderName: string;
    preview: string;
    createdAt: string;
  };
  lastMessageAt?: string;
  members: MemberSummary[];
  unreadCount: number;
  isPinned?: boolean;
  isMuted?: boolean;
  markedUnread?: boolean;
}

interface MessageView {
  id: string;
  conversationId: string;
  clientMessageId: string;
  messageType: string;
  content: string;
  sender: { id: string; name: string; login: string };
  replyTo?: {
    id: string;
    senderId?: string;
    senderName?: string;
    excerpt?: string;
    createdAt?: string;
    unavailable?: boolean;
  };
  createdAt: string;
  updatedAt: string;
  revision?: number;
  editedAt?: string;
  isDeleted?: boolean;
  starred?: boolean;
  reactions?: {
    emoji: string;
    count: number;
    mine: boolean;
    participants: Array<{ id: string; name: string }>;
  }[];
}

interface SendResult {
  message: MessageView;
  created: boolean;
}

interface ListResult {
  messages: MessageView[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface ContextResult extends ListResult {
  hasNewer: boolean;
  targetMessageId: string;
}

interface UnreadResult {
  total: number;
  conversations: Array<{ conversationId: string; unreadCount: number }>;
}

interface ContextAvailability {
  available: boolean;
  companies: Array<{ id: string; name: string; code: string }>;
  defaultCompanyId: string | null;
}

interface UserSummary {
  id: string;
  name: string;
  login: string;
}

interface ReadResult {
  conversationId: string;
  userId: string;
  lastReadMessageId?: string;
  lastReadAt?: string;
  unreadCount: number;
}

interface SocketEvent {
  event: string;
  data?: Record<string, unknown>;
  requestId?: string;
  statusCode?: number;
  message?: string;
}

interface SocketHandle {
  ws: WebSocket;
  events: SocketEvent[];
  waitFor: (
    predicate: (event: SocketEvent) => boolean,
    timeoutMs?: number,
  ) => Promise<SocketEvent>;
}

const integration = process.env.PROJECT_TEST_MONGO_URI
  ? describe
  : describe.skip;

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const encodeCursor = (message: MessageView) =>
  Buffer.from(
    JSON.stringify({
      createdAt: new Date(message.createdAt).toISOString(),
      id: message.id,
    }),
    'utf8',
  ).toString('base64url');

function collectEvents(ws: WebSocket): Omit<SocketHandle, 'ws'> {
  const events: SocketEvent[] = [];
  const waiters: Array<{
    predicate: (event: SocketEvent) => boolean;
    resolve: (event: SocketEvent) => void;
  }> = [];
  ws.on('message', (raw: RawData) => {
    const text = Array.isArray(raw)
      ? Buffer.concat(raw).toString('utf8')
      : Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Buffer.from(raw).toString('utf8');
    let parsed: SocketEvent;
    try {
      parsed = JSON.parse(text) as SocketEvent;
    } catch {
      return;
    }
    events.push(parsed);
    for (const waiter of [...waiters]) {
      if (!waiter.predicate(parsed)) continue;
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      waiter.resolve(parsed);
    }
  });
  const waitFor = (
    predicate: (event: SocketEvent) => boolean,
    timeoutMs = 4000,
  ): Promise<SocketEvent> => {
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer: { id?: NodeJS.Timeout } = {};
      const waiter = {
        predicate,
        resolve: (event: SocketEvent) => {
          if (timer.id) clearTimeout(timer.id);
          resolve(event);
        },
      };
      timer.id = setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error('Timed out waiting for a Discuss socket event.'));
      }, timeoutMs);
      waiters.push(waiter);
    });
  };
  return { events, waitFor };
}

integration('Discuss HTTP and WebSocket integration', () => {
  let app: INestApplication;
  let db: Connection;
  let url: string;
  const dbName = 'codex_discuss_test_' + randomUUID().replaceAll('-', '');
  const sockets: WebSocket[] = [];
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let company = '';
  let other = '';

  const api = async <T>(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    who: string,
    options: ApiOptions = {},
  ): Promise<ApiResult<T>> => {
    let req = request(app.getHttpServer() as Server)[method](path);
    if (who) req = req.set('Cookie', tokens[who]);
    if (options.companyId !== null) {
      req = req.set('X-Company-Id', options.companyId ?? company);
    }
    if (options.body) req = req.send(options.body);
    const response = (await req) as unknown as {
      status: number;
      body: T;
    };
    return { status: response.status, body: response.body };
  };

  const connectSocket = async (who: string, companyId = company) => {
    const ws = new WebSocket(
      `${url.replace('http:', 'ws:')}/discuss/live?companyId=${encodeURIComponent(companyId)}`,
      { headers: { Cookie: tokens[who], Origin: 'http://localhost:3000' } },
    );
    sockets.push(ws);
    const collector = collectEvents(ws);
    await once(ws, 'open');
    const ready = await collector.waitFor(
      (event) => event.event === 'discuss:ready',
    );
    return { ws, ...collector, ready };
  };

  const expectUpgradeRejected = async (
    path: string,
    headers: Record<string, string>,
  ) => {
    const ws = new WebSocket(url.replace('http:', 'ws:') + path, { headers });
    sockets.push(ws);
    return await new Promise<boolean>((resolve) => {
      let opened = false;
      const finish = (value: boolean) => {
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), 3000);
      ws.on('open', () => {
        opened = true;
        ws.terminate();
      });
      ws.on('error', () => finish(true));
      ws.on('close', () => finish(!opened));
    });
  };

  const sendSocket = (
    socket: { ws: WebSocket },
    event: string,
    payload?: unknown,
    requestId?: string,
  ) => {
    socket.ws.send(
      JSON.stringify({
        event,
        ...(payload !== undefined ? { payload } : {}),
        ...(requestId ? { requestId } : {}),
      }),
    );
  };

  const sendMessage = async (
    who: string,
    conversationId: string,
    content: string,
    clientMessageId: string,
    extra: Record<string, unknown> = {},
  ) =>
    await api<SendResult>(
      'post',
      `/discuss/conversations/${conversationId}/messages`,
      who,
      {
        body: { content, clientMessageId, ...extra },
      },
    );

  let convAliceBob = '';
  let convBobCarol = '';
  let convLaunch = '';
  let convAD = '';
  let convR1R2 = '';
  let convBoundary = '';
  let msg1 = '';
  let msg2 = '';
  const historyIds: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_DEMO_USER = 'false';
    process.env.JWT_ACCESS_SECRET = randomUUID();
    process.env.JWT_REFRESH_SECRET = randomUUID();
    process.env.ALLOWED_URL = 'http://localhost:3000';
    process.env.MONGODB_URI = process.env.PROJECT_TEST_MONGO_URI!;
    process.env.DISCUSS_ENCRYPTION_KEYS =
      '1:' + randomBytes(32).toString('base64');
    process.env.DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION = '1';
    process.env.DISCUSS_PRESENCE_GRACE_MS = '100';
    process.env.DISCUSS_RATE_LIMIT_MESSAGES_PER_MINUTE = '1000';
    process.env.DISCUSS_RATE_LIMIT_CONVERSATIONS_PER_HOUR = '1000';
    process.env.DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS = '1000';

    db = await mongoose
      .createConnection(process.env.PROJECT_TEST_MONGO_URI!, {
        dbName,
        serverSelectionTimeoutMS: 5000,
      })
      .asPromise();
    // Let AppModule load the Discuss providers in the same order as production.
    const { AppModule } =
      jest.requireActual<typeof import('../app.module')>('../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(getConnectionToken())
      .useValue(db)
      .overrideProvider(MailService)
      .useValue({
        sendRecordEmail: jest.fn(),
        sendPasswordResetEmail: jest.fn(),
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    const parseCookies = cookieParser as () => RequestHandler;
    app.use(parseCookies());
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    const companyA = await db
      .model<Company>('Company')
      .create({ name: 'Discuss A', code: 'DISC_A' });
    const companyB = await db
      .model<Company>('Company')
      .create({ name: 'Discuss B', code: 'DISC_B' });
    company = String(companyA._id);
    other = String(companyB._id);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    await Promise.all(Object.values(db.models).map((m) => m.init()));

    await db.model<Group>('Group').create([
      {
        name: 'Discuss Access',
        companyIds: [company, other],
        menuItemIds: ['chat'],
        modelAccess: [],
      },
      {
        name: 'Projects Access',
        companyIds: [company],
        menuItemIds: ['projects'],
        modelAccess: [],
      },
      {
        name: 'Discuss B Access',
        companyIds: [other],
        menuItemIds: ['chat'],
        modelAccess: [],
      },
    ]);
    const groups = await db.model<Group>('Group').find().lean();
    const groupId = (name: string) => {
      const group = groups.find((item) => item.name === name);
      if (!group) throw new Error(`Missing group ${name}`);
      return group._id;
    };

    const accounts: Record<
      string,
      {
        label: string;
        companyIds?: string[];
        groupIds: Types.ObjectId[];
        status?: 'active' | 'inactive';
        accountType?: 'internal' | 'portal';
        allowedToAllCompanies?: boolean;
      }
    > = {
      alice: {
        label: 'Alice',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      bob: {
        label: 'Bob',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      carol: {
        label: 'Carol',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      admin: {
        label: 'Admin',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      dave: {
        label: 'Dave',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      foreign: {
        label: 'Foreign',
        companyIds: [other],
        groupIds: [groupId('Discuss Access')],
      },
      allco: {
        label: 'All Companies',
        allowedToAllCompanies: true,
        groupIds: [groupId('Discuss Access')],
      },
      noc: {
        label: 'No Chat',
        companyIds: [company],
        groupIds: [groupId('Projects Access')],
      },
      bOnly: {
        label: 'B Only',
        companyIds: [company],
        groupIds: [groupId('Discuss B Access')],
      },
      portal: {
        label: 'Portal',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
        accountType: 'portal',
      },
      inactive: {
        label: 'Inactive',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
        status: 'inactive',
      },
      r1: {
        label: 'Rita Reader',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
      r2: {
        label: 'Ravi Reader',
        companyIds: [company],
        groupIds: [groupId('Discuss Access')],
      },
    };

    for (const [login, spec] of Object.entries(accounts)) {
      const user = await db.model<User>('User').create({
        name: spec.label,
        login,
        email: `${login}@example.test`,
        password: 'unused',
        status: spec.status ?? 'active',
        accountType: spec.accountType ?? 'internal',
        allowedToAllCompanies: spec.allowedToAllCompanies ?? false,
        companyIds: spec.companyIds ?? [],
        groupIds: spec.groupIds,
      });
      ids[login] = String(user._id);
      tokens[login] =
        'access_token=' +
        app.get(JwtService).sign(
          {
            sub: ids[login],
            login,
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
    if (db?.readyState !== mongoose.STATES.connected) {
      db = await mongoose
        .createConnection(process.env.PROJECT_TEST_MONGO_URI!, {
          dbName,
          serverSelectionTimeoutMS: 5000,
        })
        .asPromise();
    }
    if (
      db.name === dbName &&
      /^codex_discuss_test_[a-f0-9]{32}$/.test(db.name)
    ) {
      await db.dropDatabase();
    }
    await db.close();
  }, 30000);

  it('enforces Discuss access, company scoping and eligible user discovery', async () => {
    const context = await api<ContextAvailability>(
      'get',
      '/discuss/context',
      'alice',
    );
    expect(context.status).toBe(200);
    expect(context.body).toEqual({
      available: true,
      companies: [{ id: company, name: 'Discuss A', code: 'DISC_A' }],
      defaultCompanyId: company,
    });

    const inferred = await api<ContextAvailability>(
      'get',
      '/discuss/context',
      'alice',
      { companyId: null },
    );
    expect(inferred.status).toBe(200);
    expect(inferred.body.defaultCompanyId).toBe(company);

    const allContext = await api<ContextAvailability>(
      'get',
      '/discuss/context',
      'allco',
    );
    expect(allContext.status).toBe(200);
    expect(allContext.body.available).toBe(true);
    expect(allContext.body.defaultCompanyId).toBeNull();
    expect(allContext.body.companies.map((item) => item.id).sort()).toEqual(
      [company, other].sort(),
    );
    expect(
      (
        await api<ContextAvailability>('get', '/discuss/context', 'allco', {
          companyId: null,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api<unknown>('get', '/discuss/users', 'allco', {
          companyId: null,
        })
      ).status,
    ).toBe(400);

    for (const who of ['noc', 'bOnly']) {
      const deniedContext = await api<ContextAvailability>(
        'get',
        '/discuss/context',
        who,
      );
      expect(deniedContext.status).toBe(200);
      expect(deniedContext.body).toEqual({
        available: false,
        companies: [],
        defaultCompanyId: null,
      });
      expect((await api<unknown>('get', '/discuss/users', who)).status).toBe(
        403,
      );
    }

    expect(
      (await api<unknown>('get', '/discuss/context', 'portal')).status,
    ).toBe(403);
    expect(
      (await api<unknown>('get', '/discuss/context', 'inactive')).status,
    ).toBe(401);
    expect(
      (
        await api<unknown>('get', '/discuss/context', '', {
          companyId: null,
        })
      ).status,
    ).toBe(401);

    const eligible = await api<UserSummary[]>('get', '/discuss/users', 'alice');
    expect(eligible.status).toBe(200);
    const eligibleIds = eligible.body.map((user) => user.id);
    expect(eligibleIds).toEqual(
      expect.arrayContaining([
        ids.bob,
        ids.carol,
        ids.admin,
        ids.dave,
        ids.allco,
        ids.r1,
        ids.r2,
      ]),
    );
    expect(eligibleIds).not.toEqual(expect.arrayContaining([ids.alice]));
    for (const excluded of [
      'alice',
      'foreign',
      'noc',
      'bOnly',
      'portal',
      'inactive',
    ]) {
      expect(eligibleIds).not.toContain(ids[excluded]);
    }
    expect(eligibleIds).not.toContain(ids.noc);
    const search = await api<UserSummary[]>(
      'get',
      '/discuss/users?q=bo',
      'alice',
    );
    expect(search.status).toBe(200);
    expect(search.body.map((user) => user.id)).toEqual([ids.bob]);

    expect(
      (
        await api<unknown>('get', '/discuss/users', 'foreign', {
          companyId: company,
        })
      ).status,
    ).toBe(403);
    const foreignUsers = await api<UserSummary[]>(
      'get',
      '/discuss/users',
      'foreign',
      { companyId: other },
    );
    expect(foreignUsers.status).toBe(200);
    expect(foreignUsers.body.map((user) => user.id)).toEqual([ids.allco]);
  });

  it('creates idempotent direct conversations including concurrent requests', async () => {
    expect(
      (
        await api<unknown>('post', '/discuss/conversations/direct', 'alice', {
          body: { participantId: ids.alice },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>('post', '/discuss/conversations/direct', 'alice', {
          body: { participantId: ids.foreign },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>('post', '/discuss/conversations/direct', 'noc', {
          body: { participantId: ids.bob },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api<unknown>('post', '/discuss/conversations/direct', 'foreign', {
          body: { participantId: ids.allco },
        })
      ).status,
    ).toBe(403);

    const created = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/direct',
      'alice',
      { body: { participantId: ids.bob } },
    );
    expect(created.status).toBe(201);
    convAliceBob = created.body.id;
    expect(created.body.type).toBe('direct');
    expect(created.body.name).toBeUndefined();
    expect(created.body.companyId).toBe(company);
    expect(created.body.members.map((member) => member.id).sort()).toEqual(
      [ids.alice, ids.bob].sort(),
    );

    const duplicate = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/direct',
      'bob',
      { body: { participantId: ids.alice } },
    );
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.id).toBe(convAliceBob);

    const [bobToCarol, carolToBob] = await Promise.all([
      api<ConversationSummary>('post', '/discuss/conversations/direct', 'bob', {
        body: { participantId: ids.carol },
      }),
      api<ConversationSummary>(
        'post',
        '/discuss/conversations/direct',
        'carol',
        { body: { participantId: ids.bob } },
      ),
    ]);
    expect(bobToCarol.status).toBe(201);
    expect(carolToBob.status).toBe(201);
    expect(bobToCarol.body.id).toBe(carolToBob.body.id);
    convBobCarol = bobToCarol.body.id;
    const directKey = `direct:${company}:${[ids.bob, ids.carol].sort().join(':')}`;
    expect(
      await db
        .collection('discuss_conversations')
        .countDocuments({ directKey }),
    ).toBe(1);
    expect(
      await db
        .collection('discuss_conversations')
        .countDocuments({ _id: new Types.ObjectId(convBobCarol) }),
    ).toBe(1);
    expect(
      await db.collection('discuss_conversation_members').countDocuments({
        conversationId: new Types.ObjectId(convBobCarol),
        isActive: true,
      }),
    ).toBe(2);

    const list = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations',
      'alice',
    );
    expect(list.status).toBe(200);
    expect(list.body.map((item) => item.id)).toContain(convAliceBob);
    expect(
      list.body.find((item) => item.id === convAliceBob)?.name,
    ).toBeUndefined();

    const search = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations?q=bob',
      'alice',
    );
    expect(search.status).toBe(200);
    expect(search.body.map((item) => item.id)).toEqual([convAliceBob]);
    expect(
      (
        await api<ConversationSummary[]>(
          'get',
          '/discuss/conversations?q=no-such-person',
          'alice',
        )
      ).body,
    ).toEqual([]);
  });

  it('creates private groups and enforces owner/admin membership management', async () => {
    for (const body of [
      { name: '   ', memberIds: [ids.bob] },
      { name: 'x'.repeat(121), memberIds: [ids.bob] },
      { name: 'Bad', memberIds: [] },
      { name: 'Bad', memberIds: [ids.bob, ids.bob] },
      { name: 'Bad', memberIds: [ids.foreign] },
      { name: 'Bad', memberIds: [ids.portal] },
      { name: 'Bad', memberIds: [ids.noc] },
      { name: 'Bad', memberIds: [ids.alice] },
      { name: 'Bad', memberIds: [ids.bob], description: 'x'.repeat(501) },
    ]) {
      expect(
        (
          await api<unknown>('post', '/discuss/conversations/group', 'alice', {
            body,
          })
        ).status,
      ).toBe(400);
    }
    expect(
      (
        await api<unknown>('post', '/discuss/conversations/group', 'noc', {
          body: { name: 'Denied', memberIds: [ids.bob] },
        })
      ).status,
    ).toBe(403);

    const created = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/group',
      'alice',
      {
        body: {
          name: 'Launch Team',
          description: 'Private launch',
          memberIds: [ids.bob, ids.carol],
        },
      },
    );
    expect(created.status).toBe(201);
    convLaunch = created.body.id;
    expect(created.body.type).toBe('group');
    expect(created.body.name).toBe('Launch Team');
    expect(created.body.description).toBe('Private launch');
    expect(created.body.members).toHaveLength(3);
    expect(
      created.body.members.find((member) => member.id === ids.alice)?.role,
    ).toBe('owner');
    expect(
      created.body.members.find((member) => member.id === ids.bob)?.role,
    ).toBe('member');

    for (const who of ['dave', 'foreign']) {
      expect(
        (await api<unknown>('get', `/discuss/conversations/${convLaunch}`, who))
          .status,
      ).toBe(who === 'foreign' ? 403 : 404);
      expect(
        (
          await api<unknown>(
            'get',
            `/discuss/conversations/${convLaunch}/members`,
            who,
          )
        ).status,
      ).toBe(who === 'foreign' ? 403 : 404);
    }
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convLaunch}/messages`,
          'dave',
        )
      ).status,
    ).toBe(404);
    expect(
      (await sendMessage('dave', convLaunch, 'Intruder', 'intruder_0001'))
        .status,
    ).toBe(404);
    const daveList = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations',
      'dave',
    );
    expect(daveList.body.map((item) => item.id)).not.toContain(convLaunch);
    expect(
      (
        await api<ConversationSummary[]>(
          'get',
          '/discuss/conversations?q=Launch',
          'dave',
        )
      ).body,
    ).toEqual([]);

    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convLaunch}/members`,
          'bob',
          { body: { userIds: [ids.admin] } },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await api<unknown>(
          'delete',
          `/discuss/conversations/${convLaunch}/members/${ids.carol}`,
          'bob',
        )
      ).status,
    ).toBe(403);

    const added = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${convLaunch}/members`,
      'alice',
      { body: { userIds: [ids.admin] } },
    );
    expect(added.status).toBe(201);
    expect(added.body).toHaveLength(4);
    expect(added.body.find((member) => member.id === ids.admin)?.role).toBe(
      'member',
    );
    const addedAgain = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${convLaunch}/members`,
      'alice',
      { body: { userIds: [ids.admin] } },
    );
    expect(addedAgain.status).toBe(201);
    expect(addedAgain.body).toHaveLength(4);
    for (const body of [
      { userIds: [] },
      { userIds: [ids.foreign] },
      { userIds: [ids.dave, ids.dave] },
    ]) {
      expect(
        (
          await api<unknown>(
            'post',
            `/discuss/conversations/${convLaunch}/members`,
            'alice',
            { body },
          )
        ).status,
      ).toBe(400);
    }

    await db.collection('discuss_conversation_members').updateOne(
      {
        conversationId: new Types.ObjectId(convLaunch),
        userId: new Types.ObjectId(ids.admin),
      },
      { $set: { role: 'admin' } },
    );
    const membersAsBob = await api<MemberSummary[]>(
      'get',
      `/discuss/conversations/${convLaunch}/members`,
      'bob',
    );
    expect(
      membersAsBob.body.find((member) => member.id === ids.admin)?.role,
    ).toBe('admin');

    const adminAdded = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${convLaunch}/members`,
      'admin',
      { body: { userIds: [ids.dave] } },
    );
    expect(adminAdded.status).toBe(201);
    expect(adminAdded.body).toHaveLength(5);
    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convLaunch}/members`,
          'admin',
          { body: { userIds: [ids.foreign] } },
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await api<unknown>(
          'delete',
          `/discuss/conversations/${convLaunch}/members/${ids.alice}`,
          'admin',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'delete',
          `/discuss/conversations/${convLaunch}/members/${ids.admin}`,
          'admin',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'delete',
          `/discuss/conversations/${convLaunch}/members/not-an-id`,
          'admin',
        )
      ).status,
    ).toBe(400);
    const removedBob = await api<{ removed: boolean }>(
      'delete',
      `/discuss/conversations/${convLaunch}/members/${ids.bob}`,
      'admin',
    );
    expect(removedBob.status).toBe(200);
    expect(removedBob.body).toEqual({ removed: true });
    expect(
      (await api<unknown>('get', `/discuss/conversations/${convLaunch}`, 'bob'))
        .status,
    ).toBe(404);
    expect(
      (
        await api<unknown>(
          'delete',
          `/discuss/conversations/${convLaunch}/members/${ids.bob}`,
          'admin',
        )
      ).status,
    ).toBe(404);

    const removedAdmin = await api<{ removed: boolean }>(
      'delete',
      `/discuss/conversations/${convLaunch}/members/${ids.admin}`,
      'alice',
    );
    expect(removedAdmin.status).toBe(200);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convLaunch}`,
          'admin',
        )
      ).status,
    ).toBe(404);

    const remaining = await api<MemberSummary[]>(
      'get',
      `/discuss/conversations/${convLaunch}/members`,
      'alice',
    );
    expect(remaining.body.map((member) => member.id).sort()).toEqual(
      [ids.alice, ids.carol, ids.dave].sort(),
    );
    expect(remaining.body.find((member) => member.id === ids.alice)?.role).toBe(
      'owner',
    );
    expect(
      await db.collection('discuss_conversations').countDocuments({
        _id: new Types.ObjectId(convLaunch),
        createdBy: new Types.ObjectId(ids.alice),
        type: 'group',
      }),
    ).toBe(1);
  });

  it('persists AES-GCM encrypted messages, dedupes clientMessageId and validates replies', async () => {
    const plaintext = 'Hello Bob 👋\nLine two <script>alert("x")</script>';
    const first = await sendMessage(
      'alice',
      convAliceBob,
      plaintext,
      'enc_msg_0001',
    );
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    msg1 = first.body.message.id;
    expect(first.body.message.content).toBe(plaintext);
    expect(first.body.message.messageType).toBe('text');
    expect(first.body.message.sender.id).toBe(ids.alice);
    expect(first.body.message.conversationId).toBe(convAliceBob);
    expect(first.body.message.replyTo).toBeUndefined();
    expect(first.body.message).not.toHaveProperty('encryptedContent');
    expect(first.body.message).not.toHaveProperty('encryptionIv');

    const messages = db.collection('discuss_messages');
    const raw1 = (await messages.findOne({
      _id: new Types.ObjectId(msg1),
    })) as Record<string, unknown> | null;
    expect(raw1).not.toBeNull();
    if (!raw1) throw new Error('Expected stored message');
    expect(raw1.messageType).toBe('text');
    expect(typeof raw1.encryptedContent).toBe('string');
    expect(typeof raw1.encryptionIv).toBe('string');
    expect(typeof raw1.encryptionAuthTag).toBe('string');
    expect(raw1.encryptionKeyVersion).toBe('1');
    expect(raw1.content).toBeUndefined();
    expect(raw1.encryptedContent).not.toBe(plaintext);
    expect(JSON.stringify(raw1)).not.toContain('Hello Bob');
    expect(JSON.stringify(raw1)).not.toContain('<script>');
    expect(Buffer.from(String(raw1.encryptionIv), 'base64')).toHaveLength(12);
    expect(Buffer.from(String(raw1.encryptionAuthTag), 'base64')).toHaveLength(
      16,
    );

    const second = await sendMessage(
      'alice',
      convAliceBob,
      'Second message',
      'enc_msg_0002',
    );
    expect(second.status).toBe(201);
    msg2 = second.body.message.id;
    const raw2 = (await messages.findOne({
      _id: new Types.ObjectId(msg2),
    })) as Record<string, unknown> | null;
    if (!raw2) throw new Error('Expected second stored message');
    expect(raw2.encryptionIv).not.toBe(raw1.encryptionIv);
    expect(raw2.encryptedContent).not.toBe(raw1.encryptedContent);
    expect(JSON.stringify(raw2)).not.toContain('Second message');

    const bobList = await api<ListResult>(
      'get',
      `/discuss/conversations/${convAliceBob}/messages`,
      'bob',
    );
    expect(bobList.status).toBe(200);
    expect(bobList.body.messages.map((message) => message.id)).toEqual([
      msg1,
      msg2,
    ]);
    expect(bobList.body.messages[0].content).toBe(plaintext);
    expect(bobList.body.messages[1].content).toBe('Second message');

    const bobSummary = await api<ConversationSummary>(
      'get',
      `/discuss/conversations/${convAliceBob}`,
      'bob',
    );
    expect(bobSummary.status).toBe(200);
    expect(bobSummary.body.unreadCount).toBe(2);
    expect(bobSummary.body.lastMessage).toMatchObject({
      id: msg2,
      senderId: ids.alice,
      senderName: 'Alice',
      preview: 'Second message',
    });
    expect(bobSummary.body.lastMessageAt).toBeTruthy();
    const aliceSummary = await api<ConversationSummary>(
      'get',
      `/discuss/conversations/${convAliceBob}`,
      'alice',
    );
    expect(aliceSummary.body.unreadCount).toBe(0);

    const idempotent = await sendMessage(
      'alice',
      convAliceBob,
      'Changed content',
      'enc_msg_0001',
    );
    expect(idempotent.status).toBe(201);
    expect(idempotent.body.created).toBe(false);
    expect(idempotent.body.message.id).toBe(msg1);
    expect(idempotent.body.message.content).toBe(plaintext);
    expect(
      await messages.countDocuments({
        conversationId: new Types.ObjectId(convAliceBob),
        clientMessageId: 'enc_msg_0001',
      }),
    ).toBe(1);

    const bobsMessage = await sendMessage(
      'bob',
      convAliceBob,
      "Bob's message",
      'enc_msg_0001',
    );
    expect(bobsMessage.status).toBe(201);
    expect(bobsMessage.body.created).toBe(true);
    expect(bobsMessage.body.message.id).not.toBe(msg1);
    expect(bobsMessage.body.message.sender.id).toBe(ids.bob);
    const rawBob = (await messages.findOne({
      _id: new Types.ObjectId(bobsMessage.body.message.id),
    })) as Record<string, unknown> | null;
    expect(rawBob?.senderId).toEqual(new Types.ObjectId(ids.bob));

    const reply = await sendMessage(
      'bob',
      convAliceBob,
      'Replying to you',
      'reply_msg_01',
      { replyToMessageId: msg1 },
    );
    expect(reply.status).toBe(201);
    expect(reply.body.message.replyTo).toMatchObject({
      id: msg1,
      senderId: ids.alice,
      senderName: 'Alice',
      excerpt: plaintext,
    });
    expect(reply.body.message.replyTo?.unavailable).toBeUndefined();

    for (const replyTo of [new Types.ObjectId().toHexString(), msg1, msg2]) {
      const conversation =
        replyTo === msg1 || replyTo === msg2 ? convBobCarol : convAliceBob;
      const who = conversation === convBobCarol ? 'bob' : 'bob';
      expect(
        (
          await sendMessage(
            who,
            conversation,
            'Invalid reply',
            `bad_reply_${replyTo.slice(-6)}`,
            { replyToMessageId: replyTo },
          )
        ).status,
      ).toBe(400);
    }

    const encryption = app.get(MessageEncryptionService);
    const systemId = new Types.ObjectId();
    const systemAad = encryption.buildAad(
      String(systemId),
      convBobCarol,
      ids.bob,
    );
    const systemPayload = encryption.encrypt('System notice', systemAad);
    await messages.insertOne({
      _id: systemId,
      conversationId: new Types.ObjectId(convBobCarol),
      senderId: new Types.ObjectId(ids.bob),
      clientMessageId: 'system_msg_01',
      messageType: 'system',
      encryptedContent: systemPayload.ciphertext,
      encryptionIv: systemPayload.iv,
      encryptionAuthTag: systemPayload.authTag,
      encryptionKeyVersion: systemPayload.keyVersion,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(
      (
        await sendMessage(
          'bob',
          convBobCarol,
          'Reply to system',
          'reply_sys_01',
          {
            replyToMessageId: String(systemId),
          },
        )
      ).status,
    ).toBe(400);
    const carolList = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBobCarol}/messages`,
      'carol',
    );
    expect(carolList.status).toBe(200);
    expect(carolList.body.messages[0]).toMatchObject({
      messageType: 'system',
      content: 'System notice',
    });

    for (const body of [
      { content: '', clientMessageId: 'valid_id_001' },
      { content: '   ', clientMessageId: 'valid_id_002' },
      { content: 'x'.repeat(8001), clientMessageId: 'valid_id_003' },
      { content: 'Missing id' },
      { content: 'Short id', clientMessageId: 'short' },
      { content: 'Bad id', clientMessageId: 'bad id with spaces' },
      {
        content: 'Extra field',
        clientMessageId: 'valid_id_004',
        senderId: ids.bob,
      },
      {
        content: 'Extra field',
        clientMessageId: 'valid_id_005',
        messageType: 'system',
      },
    ]) {
      expect(
        (
          await api<unknown>(
            'post',
            `/discuss/conversations/${convAliceBob}/messages`,
            'alice',
            { body },
          )
        ).status,
      ).toBe(400);
    }
    const boundary = await sendMessage(
      'alice',
      convAliceBob,
      'y'.repeat(8000),
      'valid_id_8000',
    );
    expect(boundary.status).toBe(201);
    expect(boundary.body.message.content).toHaveLength(8000);

    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/not-an-id/messages`,
          'alice',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${new Types.ObjectId().toHexString()}/messages`,
          'alice',
        )
      ).status,
    ).toBe(404);
    expect(
      (await sendMessage('noc', convAliceBob, 'No access', 'no_access_01'))
        .status,
    ).toBe(403);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAliceBob}`,
          'allco',
          { companyId: other },
        )
      ).status,
    ).toBe(404);

    await messages.updateOne(
      { _id: new Types.ObjectId(msg2) },
      { $set: { encryptionKeyVersion: '999' } },
    );
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAliceBob}/messages`,
          'bob',
        )
      ).status,
    ).toBe(503);
    await messages.updateOne(
      { _id: new Types.ObjectId(msg2) },
      { $set: { encryptionKeyVersion: '1' } },
    );

    const tagBytes = Buffer.from(String(raw2.encryptionAuthTag), 'base64');
    tagBytes[0] ^= 0xff;
    await messages.updateOne(
      { _id: new Types.ObjectId(msg2) },
      { $set: { encryptionAuthTag: tagBytes.toString('base64') } },
    );
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAliceBob}/messages`,
          'bob',
        )
      ).status,
    ).toBe(500);
    await messages.updateOne(
      { _id: new Types.ObjectId(msg2) },
      { $set: { encryptionAuthTag: raw2.encryptionAuthTag } },
    );
    expect(
      (
        await api<ListResult>(
          'get',
          `/discuss/conversations/${convAliceBob}/messages`,
          'bob',
        )
      ).status,
    ).toBe(200);
  });

  it('paginates message history with cursors and serves jump-to-message context', async () => {
    const direct = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/direct',
      'alice',
      { body: { participantId: ids.dave } },
    );
    expect(direct.status).toBe(201);
    convAD = direct.body.id;

    for (let index = 1; index <= 50; index += 1) {
      const sender = index % 2 === 1 ? 'alice' : 'dave';
      const result = await sendMessage(
        sender,
        convAD,
        `message #${index}`,
        `page_${String(index).padStart(4, '0')}`,
      );
      expect(result.status).toBe(201);
      historyIds.push(result.body.message.id);
    }

    const latest = await api<ListResult>(
      'get',
      `/discuss/conversations/${convAD}/messages`,
      'alice',
    );
    expect(latest.status).toBe(200);
    expect(latest.body.messages).toHaveLength(30);
    expect(latest.body.messages[0].content).toBe('message #21');
    expect(latest.body.messages[29].content).toBe('message #50');
    expect(latest.body.hasMore).toBe(true);
    expect(latest.body.nextCursor).toBeTruthy();

    let cursor: string | null = null;
    let lastPage: ListResult | null = null;
    const beforePages: ListResult[] = [];
    for (let page = 0; page < 5; page += 1) {
      const path: string = cursor
        ? `/discuss/conversations/${convAD}/messages?limit=10&before=${encodeURIComponent(cursor)}`
        : `/discuss/conversations/${convAD}/messages?limit=10`;
      const result = await api<ListResult>('get', path, 'alice');
      expect(result.status).toBe(200);
      beforePages.push(result.body);
      lastPage = result.body;
      cursor = result.body.nextCursor;
    }
    expect(beforePages[0].messages.map((m) => m.content)).toEqual(
      Array.from({ length: 10 }, (_, i) => `message #${41 + i}`),
    );
    expect(beforePages[0].hasMore).toBe(true);
    expect(beforePages[1].messages[0].content).toBe('message #31');
    expect(beforePages[4].messages[0].content).toBe('message #1');
    expect(beforePages[4].messages[9].content).toBe('message #10');
    expect(beforePages[4].hasMore).toBe(false);
    expect(beforePages[4].nextCursor).toBeNull();
    if (!lastPage) throw new Error('Expected pagination page');
    const pageOne = lastPage.messages;

    const afterFirst = await api<ListResult>(
      'get',
      `/discuss/conversations/${convAD}/messages?limit=10&after=${encodeURIComponent(encodeCursor(pageOne[9]))}`,
      'alice',
    );
    expect(afterFirst.status).toBe(200);
    expect(afterFirst.body.messages.map((m) => m.content)).toEqual(
      Array.from({ length: 10 }, (_, i) => `message #${11 + i}`),
    );
    expect(afterFirst.body.hasMore).toBe(true);
    expect(afterFirst.body.nextCursor).toBeTruthy();
    const afterRest = await api<ListResult>(
      'get',
      `/discuss/conversations/${convAD}/messages?limit=100&after=${encodeURIComponent(afterFirst.body.nextCursor ?? '')}`,
      'alice',
    );
    expect(afterRest.status).toBe(200);
    expect(afterRest.body.messages).toHaveLength(30);
    expect(afterRest.body.messages[0].content).toBe('message #21');
    expect(afterRest.body.messages[29].content).toBe('message #50');
    expect(afterRest.body.hasMore).toBe(false);
    expect(afterRest.body.nextCursor).toBeNull();

    for (const query of [
      'limit=101',
      'limit=0',
      'limit=abc',
      'before=e30',
      `before=not-a-cursor&after=${encodeURIComponent(encodeCursor(pageOne[0]))}`,
    ]) {
      expect(
        (
          await api<unknown>(
            'get',
            `/discuss/conversations/${convAD}/messages?${query}`,
            'alice',
          )
        ).status,
      ).toBe(400);
    }

    const context = await api<ContextResult>(
      'get',
      `/discuss/conversations/${convAD}/messages/${historyIds[24]}/context`,
      'alice',
    );
    expect(context.status).toBe(200);
    expect(context.body.targetMessageId).toBe(historyIds[24]);
    expect(context.body.messages).toHaveLength(40);
    expect(context.body.messages[0].id).toBe(historyIds[4]);
    expect(context.body.messages[39].id).toBe(historyIds[43]);
    expect(context.body.hasMore).toBe(true);
    expect(context.body.hasNewer).toBe(true);
    expect(context.body.nextCursor).toBeTruthy();
    const older = await api<ListResult>(
      'get',
      `/discuss/conversations/${convAD}/messages?limit=20&before=${encodeURIComponent(context.body.nextCursor ?? '')}`,
      'alice',
    );
    expect(older.status).toBe(200);
    expect(older.body.messages.map((m) => m.id)).toEqual(
      historyIds.slice(0, 4),
    );
    expect(older.body.hasMore).toBe(false);
    expect(older.body.nextCursor).toBeNull();

    const newestContext = await api<ContextResult>(
      'get',
      `/discuss/conversations/${convAD}/messages/${historyIds[49]}/context`,
      'alice',
    );
    expect(newestContext.status).toBe(200);
    expect(newestContext.body.messages).toHaveLength(21);
    expect(newestContext.body.messages[0].id).toBe(historyIds[29]);
    expect(newestContext.body.messages[20].id).toBe(historyIds[49]);
    expect(newestContext.body.hasNewer).toBe(false);
    expect(newestContext.body.hasMore).toBe(true);

    const firstContext = await api<ContextResult>(
      'get',
      `/discuss/conversations/${convAD}/messages/${historyIds[0]}/context`,
      'alice',
    );
    expect(firstContext.status).toBe(200);
    expect(firstContext.body.messages).toHaveLength(20);
    expect(firstContext.body.messages[0].id).toBe(historyIds[0]);
    expect(firstContext.body.hasMore).toBe(false);
    expect(firstContext.body.nextCursor).toBeNull();
    expect(firstContext.body.hasNewer).toBe(true);

    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAD}/messages/not-an-id/context`,
          'alice',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAD}/messages/${new Types.ObjectId().toHexString()}/context`,
          'alice',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAD}/messages/${msg1}/context`,
          'alice',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convAD}/messages/${historyIds[0]}/context`,
          'carol',
        )
      ).status,
    ).toBe(404);

    const searchLaunch = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations?q=Launch',
      'alice',
    );
    expect(searchLaunch.body.map((item) => item.id)).toContain(convLaunch);
    const searchRegex = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations?q=.%2A',
      'alice',
    );
    expect(searchRegex.body).toEqual([]);
    const aliceConversations = await api<ConversationSummary[]>(
      'get',
      '/discuss/conversations',
      'alice',
    );
    const adSummary = aliceConversations.body.find(
      (item) => item.id === convAD,
    );
    expect(adSummary?.lastMessage).toMatchObject({
      senderId: ids.dave,
      preview: 'message #50',
    });
  });

  it('tracks read cursors, unread counters and monotonic read receipts', async () => {
    const direct = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/direct',
      'r1',
      { body: { participantId: ids.r2 } },
    );
    expect(direct.status).toBe(201);
    convR1R2 = direct.body.id;
    const readIds: string[] = [];
    for (const index of [1, 2, 3]) {
      const result = await sendMessage(
        'r1',
        convR1R2,
        `Unread #${index}`,
        `read_msg_0${index}`,
      );
      expect(result.status).toBe(201);
      readIds.push(result.body.message.id);
    }
    const [firstId, secondId, thirdId] = readIds;
    if (!firstId || !secondId || !thirdId) throw new Error('Missing ids');

    const r2Summary = await api<ConversationSummary>(
      'get',
      `/discuss/conversations/${convR1R2}`,
      'r2',
    );
    expect(r2Summary.body.unreadCount).toBe(3);
    const r1Summary = await api<ConversationSummary>(
      'get',
      `/discuss/conversations/${convR1R2}`,
      'r1',
    );
    expect(r1Summary.body.unreadCount).toBe(0);
    const r2Unread = await api<UnreadResult>('get', '/discuss/unread', 'r2');
    expect(r2Unread.body.total).toBe(3);
    expect(r2Unread.body.conversations).toEqual([
      { conversationId: convR1R2, unreadCount: 3 },
    ]);
    const r1Unread = await api<UnreadResult>('get', '/discuss/unread', 'r1');
    expect(r1Unread.body).toEqual({ total: 0, conversations: [] });

    const markSecond = await api<ReadResult>(
      'post',
      `/discuss/conversations/${convR1R2}/read`,
      'r2',
      { body: { messageId: secondId } },
    );
    expect(markSecond.status).toBe(200);
    expect(markSecond.body).toMatchObject({
      conversationId: convR1R2,
      userId: ids.r2,
      lastReadMessageId: secondId,
      unreadCount: 1,
    });
    expect(markSecond.body.lastReadAt).toBeTruthy();

    const markOlder = await api<ReadResult>(
      'post',
      `/discuss/conversations/${convR1R2}/read`,
      'r2',
      { body: { messageId: firstId } },
    );
    expect(markOlder.status).toBe(200);
    expect(markOlder.body.lastReadMessageId).toBe(secondId);
    expect(markOlder.body.unreadCount).toBe(1);

    const markLatest = await api<ReadResult>(
      'post',
      `/discuss/conversations/${convR1R2}/read`,
      'r2',
      { body: { messageId: thirdId } },
    );
    expect(markLatest.status).toBe(200);
    expect(markLatest.body.lastReadMessageId).toBe(thirdId);
    expect(markLatest.body.unreadCount).toBe(0);
    expect(
      (await api<UnreadResult>('get', '/discuss/unread', 'r2')).body,
    ).toEqual({ total: 0, conversations: [] });

    const memberRows = await db
      .collection('discuss_conversation_members')
      .find({ conversationId: new Types.ObjectId(convR1R2) })
      .toArray();
    const r1Row = memberRows.find((row) => String(row.userId) === ids.r1) as
      Record<string, unknown> | undefined;
    const r2Row = memberRows.find((row) => String(row.userId) === ids.r2) as
      Record<string, unknown> | undefined;
    expect(r1Row?.lastReadMessageId).toBeUndefined();
    expect(String(r2Row?.lastReadMessageId)).toBe(thirdId);

    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convR1R2}/read`,
          'r2',
          { body: { messageId: msg1 } },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convR1R2}/read`,
          'r2',
          { body: { messageId: 'not-an-id' } },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convR1R2}/read`,
          'alice',
          { body: { messageId: thirdId } },
        )
      ).status,
    ).toBe(404);

    const own = await sendMessage('r2', convR1R2, 'Own message', 'read_msg_04');
    expect(own.status).toBe(201);
    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convR1R2}`,
          'r2',
        )
      ).body.unreadCount,
    ).toBe(0);
    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convR1R2}`,
          'r1',
        )
      ).body.unreadCount,
    ).toBe(1);
  });

  it('enforces joinedAt history boundaries for newly added and re-added group members', async () => {
    const created = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/group',
      'alice',
      { body: { name: 'Boundary Team', memberIds: [ids.bob] } },
    );
    expect(created.status).toBe(201);
    convBoundary = created.body.id;

    const before = await sendMessage(
      'alice',
      convBoundary,
      'Before Carol',
      'bound_msg_01',
    );
    expect(before.status).toBe(201);
    const boundaryMsg1 = before.body.message.id;

    await delay(15);
    const added = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${convBoundary}/members`,
      'alice',
      { body: { userIds: [ids.carol] } },
    );
    expect(added.status).toBe(201);
    const carolJoinedAt = added.body.find(
      (member) => member.id === ids.carol,
    )?.joinedAt;
    expect(carolJoinedAt).toBeTruthy();

    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convBoundary}`,
          'carol',
        )
      ).status,
    ).toBe(200);
    const carolEmpty = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBoundary}/messages`,
      'carol',
    );
    expect(carolEmpty.status).toBe(200);
    expect(carolEmpty.body).toEqual({
      messages: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convBoundary}/messages/${boundaryMsg1}/context`,
          'carol',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await sendMessage(
          'carol',
          convBoundary,
          'Replying to inaccessible',
          'bound_reply_00',
          { replyToMessageId: boundaryMsg1 },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api<unknown>(
          'post',
          `/discuss/conversations/${convBoundary}/read`,
          'carol',
          { body: { messageId: boundaryMsg1 } },
        )
      ).status,
    ).toBe(404);

    const reply = await sendMessage(
      'alice',
      convBoundary,
      'After Carol joined',
      'bound_msg_02',
      { replyToMessageId: boundaryMsg1 },
    );
    expect(reply.status).toBe(201);
    expect(reply.body.message.replyTo).toMatchObject({
      id: boundaryMsg1,
      senderId: ids.alice,
      senderName: 'Alice',
      excerpt: 'Before Carol',
    });
    const boundaryMsg2 = reply.body.message.id;

    const bobView = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBoundary}/messages`,
      'bob',
    );
    expect(bobView.body.messages.map((m) => m.id)).toEqual([
      boundaryMsg1,
      boundaryMsg2,
    ]);
    expect(bobView.body.messages[1].replyTo?.excerpt).toBe('Before Carol');

    const carolView = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBoundary}/messages`,
      'carol',
    );
    expect(carolView.body.messages).toHaveLength(1);
    expect(carolView.body.messages[0].id).toBe(boundaryMsg2);
    expect(carolView.body.messages[0].replyTo).toEqual({
      id: boundaryMsg1,
      unavailable: true,
    });

    const carolMessage = await sendMessage(
      'carol',
      convBoundary,
      'Carol here',
      'bound_msg_03',
    );
    expect(carolMessage.status).toBe(201);
    const boundaryMsg3 = carolMessage.body.message.id;
    expect(
      (
        await api<ReadResult>(
          'post',
          `/discuss/conversations/${convBoundary}/read`,
          'carol',
          { body: { messageId: boundaryMsg3 } },
        )
      ).body.lastReadMessageId,
    ).toBe(boundaryMsg3);

    const removed = await api<{ removed: boolean }>(
      'delete',
      `/discuss/conversations/${convBoundary}/members/${ids.carol}`,
      'alice',
    );
    expect(removed.status).toBe(200);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${convBoundary}/messages`,
          'carol',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await sendMessage(
          'carol',
          convBoundary,
          'After removal',
          'bound_msg_99',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convBoundary}`,
          'carol',
        )
      ).status,
    ).toBe(404);

    const away = await sendMessage(
      'alice',
      convBoundary,
      'While Carol was away',
      'bound_msg_04',
    );
    expect(away.status).toBe(201);

    await delay(15);
    const readded = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${convBoundary}/members`,
      'alice',
      { body: { userIds: [ids.carol] } },
    );
    expect(readded.status).toBe(201);
    const readdedCarol = readded.body.find((member) => member.id === ids.carol);
    expect(readdedCarol?.lastReadMessageId).toBeUndefined();
    expect(new Date(readdedCarol?.joinedAt ?? 0).getTime()).toBeGreaterThan(
      new Date(carolJoinedAt ?? 0).getTime(),
    );

    const carolAfterReadd = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBoundary}/messages`,
      'carol',
    );
    expect(carolAfterReadd.body.messages).toEqual([]);
    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convBoundary}`,
          'carol',
        )
      ).body.unreadCount,
    ).toBe(0);

    const welcome = await sendMessage(
      'alice',
      convBoundary,
      'Welcome back',
      'bound_msg_05',
    );
    expect(welcome.status).toBe(201);
    const carolFinal = await api<ListResult>(
      'get',
      `/discuss/conversations/${convBoundary}/messages`,
      'carol',
    );
    expect(carolFinal.body.messages.map((m) => m.content)).toEqual([
      'Welcome back',
    ]);
    expect(
      (
        await api<ConversationSummary>(
          'get',
          `/discuss/conversations/${convBoundary}`,
          'carol',
        )
      ).body.unreadCount,
    ).toBe(1);
  });

  it('serves Discuss over authenticated WebSocket with private rooms, typing, presence and receipts', async () => {
    const livePath = `/discuss/live?companyId=${company}`;

    expect(
      await expectUpgradeRejected(livePath, {
        Cookie: tokens.alice,
        Origin: 'http://evil.example',
      }),
    ).toBe(true);
    expect(
      await expectUpgradeRejected(livePath, {
        Origin: 'http://localhost:3000',
      }),
    ).toBe(true);
    expect(
      await expectUpgradeRejected(livePath, {
        Cookie: 'access_token=invalid',
        Origin: 'http://localhost:3000',
      }),
    ).toBe(true);
    for (const who of ['noc', 'foreign', 'portal', 'inactive']) {
      expect(
        await expectUpgradeRejected(livePath, {
          Cookie: tokens[who],
          Origin: 'http://localhost:3000',
        }),
      ).toBe(true);
    }
    expect(
      await expectUpgradeRejected(`/discuss/live?companyId=${other}`, {
        Cookie: tokens.r1,
        Origin: 'http://localhost:3000',
      }),
    ).toBe(true);

    const aliceSocket = await connectSocket('alice');
    expect(aliceSocket.ready.data).toMatchObject({
      userId: ids.alice,
      companyId: company,
      online: true,
    });
    const r1Socket = await connectSocket('r1');
    const r2Socket = await connectSocket('r2');

    const r2Online = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:presence:updated' &&
        event.data?.userId === ids.r2 &&
        event.data?.online === true,
      2000,
    );
    expect(r2Online.event).toBe('discuss:presence:updated');
    await delay(80);
    expect(
      aliceSocket.events.some(
        (event) =>
          event.event === 'discuss:presence:updated' &&
          [ids.r1, ids.r2].includes(String(event.data?.userId)),
      ),
    ).toBe(false);

    sendSocket(
      r1Socket,
      'discuss:conversation:join',
      { conversationId: convR1R2 },
      'join-r1',
    );
    const joinR1 = await r1Socket.waitFor(
      (event) => event.event === 'discuss:ack' && event.requestId === 'join-r1',
    );
    expect(joinR1.data).toEqual({ conversationId: convR1R2 });
    sendSocket(
      r2Socket,
      'discuss:conversation:join',
      { conversationId: convR1R2 },
      'join-r2',
    );
    await r2Socket.waitFor(
      (event) => event.event === 'discuss:ack' && event.requestId === 'join-r2',
    );
    sendSocket(
      aliceSocket,
      'discuss:conversation:join',
      { conversationId: convR1R2 },
      'join-alice',
    );
    const deniedJoin = await aliceSocket.waitFor(
      (event) =>
        event.event === 'discuss:error' && event.requestId === 'join-alice',
    );
    expect(deniedJoin.statusCode).toBe(404);

    const socketContent = 'socket hello <b>world</b>';
    sendSocket(
      r1Socket,
      'discuss:message:send',
      {
        conversationId: convR1R2,
        content: socketContent,
        clientMessageId: 'sock_msg_01',
      },
      'send-r1-1',
    );
    const sendAck = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'send-r1-1',
    );
    const sendData = sendAck.data as unknown as SendResult;
    expect(sendData.created).toBe(true);
    expect(sendData.message.content).toBe(socketContent);
    expect(sendData.message.sender.id).toBe(ids.r1);
    const socketMessageId = sendData.message.id;
    const r2Created = await r2Socket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id ===
          socketMessageId,
    );
    expect((r2Created.data?.message as { content?: string }).content).toBe(
      socketContent,
    );
    await delay(80);
    expect(
      aliceSocket.events.some(
        (event) =>
          event.event === 'discuss:message:created' &&
          (event.data?.message as { id?: string } | undefined)?.id ===
            socketMessageId,
      ),
    ).toBe(false);

    const rawSocketMessage = (await db
      .collection('discuss_messages')
      .findOne({ _id: new Types.ObjectId(socketMessageId) })) as Record<
      string,
      unknown
    > | null;
    if (!rawSocketMessage) throw new Error('Expected stored socket message');
    expect(rawSocketMessage.encryptedContent).not.toBe(socketContent);
    expect(JSON.stringify(rawSocketMessage)).not.toContain('socket hello');
    expect(rawSocketMessage.encryptionKeyVersion).toBe('1');

    sendSocket(
      r1Socket,
      'discuss:message:send',
      {
        conversationId: convR1R2,
        content: socketContent,
        clientMessageId: 'sock_msg_01',
      },
      'send-r1-2',
    );
    const dupAck = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'send-r1-2',
    );
    const dupData = dupAck.data as unknown as SendResult;
    expect(dupData.created).toBe(false);
    expect(dupData.message.id).toBe(socketMessageId);
    const restDup = await sendMessage(
      'r1',
      convR1R2,
      socketContent,
      'sock_msg_01',
    );
    expect(restDup.status).toBe(201);
    expect(restDup.body.created).toBe(false);
    expect(restDup.body.message.id).toBe(socketMessageId);
    await delay(80);
    expect(
      r2Socket.events.filter(
        (event) =>
          event.event === 'discuss:message:created' &&
          (event.data?.message as { id?: string } | undefined)?.id ===
            socketMessageId,
      ),
    ).toHaveLength(1);

    const restMsg = await sendMessage(
      'r1',
      convR1R2,
      'REST to socket',
      'rest_msg_01',
    );
    expect(restMsg.status).toBe(201);
    const restMsgId = restMsg.body.message.id;
    await r2Socket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id === restMsgId,
    );
    await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id === restMsgId,
    );
    sendSocket(
      r1Socket,
      'discuss:message:send',
      {
        conversationId: convR1R2,
        content: 'REST to socket',
        clientMessageId: 'rest_msg_01',
      },
      'send-r1-3',
    );
    const restDupAck = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'send-r1-3',
    );
    expect((restDupAck.data as unknown as SendResult).created).toBe(false);
    expect((restDupAck.data as unknown as SendResult).message.id).toBe(
      restMsgId,
    );

    r1Socket.ws.send('{not json');
    const invalidJson = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:error' &&
        event.message === 'Invalid JSON payload.',
    );
    expect(invalidJson.requestId).toBeUndefined();

    sendSocket(r1Socket, 'discuss:unknown:event', {}, 'bad-unknown');
    expect(
      (
        await r1Socket.waitFor(
          (event) =>
            event.event === 'discuss:error' &&
            event.requestId === 'bad-unknown',
        )
      ).statusCode,
    ).toBe(400);

    sendSocket(
      r1Socket,
      'discuss:message:send',
      {
        conversationId: convR1R2,
        content: 'Impersonation attempt',
        clientMessageId: 'impersonate_1',
        senderId: ids.bob,
      },
      'bad-impersonate',
    );
    expect(
      (
        await r1Socket.waitFor(
          (event) =>
            event.event === 'discuss:error' &&
            event.requestId === 'bad-impersonate',
        )
      ).statusCode,
    ).toBe(400);

    sendSocket(
      r1Socket,
      'discuss:conversation:join',
      { conversationId: convR1R2, userId: ids.bob },
      'bad-join-extra',
    );
    expect(
      (
        await r1Socket.waitFor(
          (event) =>
            event.event === 'discuss:error' &&
            event.requestId === 'bad-join-extra',
        )
      ).statusCode,
    ).toBe(400);

    sendSocket(
      r1Socket,
      'discuss:message:send',
      {
        conversationId: convLaunch,
        content: 'Not a member',
        clientMessageId: 'nonmember_01',
      },
      'bad-room',
    );
    expect(
      (
        await r1Socket.waitFor(
          (event) =>
            event.event === 'discuss:error' && event.requestId === 'bad-room',
        )
      ).statusCode,
    ).toBe(404);

    sendSocket(
      r1Socket,
      'discuss:typing:start',
      { conversationId: convR1R2 },
      'typing-start',
    );
    await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'typing-start',
    );
    const typingOn = await r2Socket.waitFor(
      (event) =>
        event.event === 'discuss:typing:updated' &&
        event.data?.userId === ids.r1 &&
        event.data?.typing === true,
    );
    expect(typingOn.data).toMatchObject({
      conversationId: convR1R2,
      userId: ids.r1,
      name: 'Rita Reader',
      typing: true,
    });
    expect(typeof typingOn.data?.expiresAt).toBe('string');
    sendSocket(
      r1Socket,
      'discuss:typing:stop',
      { conversationId: convR1R2 },
      'typing-stop',
    );
    await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'typing-stop',
    );
    await r2Socket.waitFor(
      (event) =>
        event.event === 'discuss:typing:updated' &&
        event.data?.userId === ids.r1 &&
        event.data?.typing === false,
    );
    sendSocket(
      aliceSocket,
      'discuss:typing:start',
      { conversationId: convR1R2 },
      'typing-alice',
    );
    expect(
      (
        await aliceSocket.waitFor(
          (event) =>
            event.event === 'discuss:error' &&
            event.requestId === 'typing-alice',
        )
      ).statusCode,
    ).toBe(404);

    sendSocket(
      r2Socket,
      'discuss:message:read',
      { conversationId: convR1R2, messageId: restMsgId },
      'read-r2',
    );
    const readAck = await r2Socket.waitFor(
      (event) => event.event === 'discuss:ack' && event.requestId === 'read-r2',
    );
    expect(readAck.data).toMatchObject({
      conversationId: convR1R2,
      userId: ids.r2,
      lastReadMessageId: restMsgId,
      unreadCount: 0,
    });
    const readEvent = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:message:read' && event.data?.userId === ids.r2,
    );
    expect(readEvent.data).toMatchObject({
      conversationId: convR1R2,
      userId: ids.r2,
      lastReadMessageId: restMsgId,
    });
    await r2Socket.waitFor(
      (event) =>
        event.event === 'discuss:unread:updated' &&
        event.data?.conversationId === convR1R2,
    );

    await delay(80);
    expect(
      aliceSocket.events.some(
        (event) =>
          event.event === 'discuss:typing:updated' ||
          event.event === 'discuss:message:read' ||
          (event.event === 'discuss:message:created' &&
            (event.data?.message as { conversationId?: string } | undefined)
              ?.conversationId === convR1R2),
      ),
    ).toBe(false);

    r2Socket.ws.close();
    const offline = await r1Socket.waitFor(
      (event) =>
        event.event === 'discuss:presence:updated' &&
        event.data?.userId === ids.r2 &&
        event.data?.online === false,
      3000,
    );
    expect(offline.data).toEqual({ userId: ids.r2, online: false });

    await db
      .collection('users')
      .updateOne(
        { _id: new Types.ObjectId(ids.r1) },
        { $inc: { authVersion: 1 } },
      );
    const closed = new Promise<number>((resolve) => {
      r1Socket.ws.once('close', (code: number) => resolve(code));
    });
    const { DiscussGateway } = jest.requireActual<
      typeof import('./gateway/discuss.gateway')
    >('./gateway/discuss.gateway');
    const gateway: unknown = app.get(DiscussGateway);
    (gateway as { sweep: () => void }).sweep();
    expect(await closed).toBe(4001);
    expect(
      (
        await api<unknown>('get', '/discuss/conversations', 'r1', {
          body: undefined,
        })
      ).status,
    ).toBe(401);
    expect(
      await expectUpgradeRejected(livePath, {
        Cookie: tokens.r1,
        Origin: 'http://localhost:3000',
      }),
    ).toBe(true);
    aliceSocket.ws.close();
  }, 30000);

  it('edits and tombstones only owned messages and synchronizes idempotent reactions', async () => {
    const group = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/group',
      'alice',
      {
        body: { name: 'Phase 1.1 interactions', memberIds: [ids.bob] },
      },
    );
    expect(group.status).toBe(201);
    const cid = group.body.id;
    const base = `/discuss/conversations/${cid}/messages`;
    const bobSocket = await connectSocket('bob');
    const sent = (
      await sendMessage('alice', cid, 'Original text', 'phase11_edit_01')
    ).body.message;
    const path = `${base}/${sent.id}`;
    const source = db.collection('discuss_messages');
    const filter = { _id: new Types.ObjectId(sent.id) };
    const before = await source.findOne(filter);
    const edit = { body: { content: 'Edited\ntext', revision: 0 } };
    expect((await api('patch', path, 'bob', edit)).status).toBe(403);
    expect((await api('delete', path, 'bob')).status).toBe(403);
    expect(
      (await api('patch', path, 'foreign', { ...edit, companyId: other }))
        .status,
    ).toBe(404);
    const changed = await api<MessageView>('patch', path, 'alice', edit);
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      id: sent.id,
      content: edit.body.content,
      createdAt: sent.createdAt,
      revision: 1,
    });
    expect(changed.body.editedAt).toBeTruthy();
    const edited = await source.findOne(filter);
    expect(edited?.encryptionIv).not.toBe(before?.encryptionIv);
    expect(edited?.encryptedContent).not.toContain('Edited');
    expect((await api('patch', path, 'alice', edit)).status).toBe(409);
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:updated' &&
        event.data?.messageId === sent.id,
    );

    const reply = (
      await sendMessage('bob', cid, 'Reply', 'phase11_reply_01', {
        replyToMessageId: sent.id,
      })
    ).body.message;
    expect(reply.replyTo?.excerpt).toBe(edit.body.content);
    const reactionPath = `${path}/reaction`;
    const reaction = { body: { emoji: '👍', active: true } };
    expect((await api('post', reactionPath, 'carol', reaction)).status).toBe(
      404,
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await api<MessageView>(
        'post',
        reactionPath,
        'bob',
        reaction,
      );
      expect(result.status).toBe(201);
      expect(
        await db.collection('discuss_message_reactions').findOne({
          messageId: filter._id,
          userId: new Types.ObjectId(ids.bob),
        }),
      ).toMatchObject({ emoji: '👍' });
      expect(result.body).toMatchObject({
        reactions: [{ count: 1, mine: true, participants: [{ id: ids.bob }] }],
      });
    }
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:reaction:added' &&
        event.data?.messageId === sent.id,
    );
    const aliceView = await api<MessageView[]>(
      'post',
      `${base}/snapshot`,
      'alice',
      { body: { ids: [sent.id] } },
    );
    expect(aliceView.body[0].reactions?.[0]).toMatchObject({
      count: 1,
      mine: false,
    });
    expect(
      (
        await api<MessageView>('post', reactionPath, 'bob', {
          body: { emoji: '👍', active: false },
        })
      ).body.reactions,
    ).toEqual([]);

    const removed = await api<MessageView>('delete', path, 'alice');
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({
      id: sent.id,
      isDeleted: true,
      content: '',
    });
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:deleted' &&
        event.data?.messageId === sent.id,
    );
    expect(await source.findOne(filter)).not.toHaveProperty('encryptedContent');
    const snapshot = await api<MessageView[]>(
      'post',
      `${base}/snapshot`,
      'bob',
      { body: { ids: [sent.id, reply.id] } },
    );
    expect(snapshot.body.find((item) => item.id === reply.id)?.replyTo).toEqual(
      { id: sent.id, unavailable: true },
    );
    expect(
      (
        await sendMessage('bob', cid, 'Cannot reply', 'phase11_reply_02', {
          replyToMessageId: sent.id,
        })
      ).status,
    ).toBe(400);
    bobSocket.ws.close();
  }, 30000);

  it('keeps stars and pin, mute and unread preferences private across sessions', async () => {
    const created = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/group',
      'alice',
      {
        body: { name: 'Phase 1.1 preferences', memberIds: [ids.bob] },
      },
    );
    expect(created.status).toBe(201);
    const cid = created.body.id;
    const base = `/discuss/conversations/${cid}`;
    const sent = (
      await sendMessage('alice', cid, 'A private bookmark', 'phase11_star_01')
    ).body.message;
    const alice = await connectSocket('alice');
    const aliceTab = await connectSocket('alice');
    const bob = await connectSocket('bob');
    expect(
      (
        await api('post', `${base}/read`, 'alice', {
          body: { messageId: sent.id },
        })
      ).status,
    ).toBe(200);
    const path = `${base}/messages/${sent.id}/star`;
    const body = { body: { active: true } };
    expect((await api('post', path, 'carol', body)).status).toBe(404);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        (await api<MessageView>('post', path, 'alice', body)).body.starred,
      ).toBe(true);
    }
    const event = (name: string) => (item: SocketEvent) =>
      item.event === name && item.data?.conversationId === cid;
    await aliceTab.waitFor(event('discuss:star:updated'));
    const stars = await api<{
      messages: Array<{ id: string; preview: string }>;
    }>('get', '/discuss/starred', 'alice');
    expect(stars.status).toBe(200);
    expect(stars.body.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: sent.id, preview: 'A private bookmark' }),
      ]),
    );
    expect(
      (await api<{ messages: [] }>('get', '/discuss/starred', 'bob')).body
        .messages,
    ).toEqual([]);
    const prefs = await api('patch', `${base}/preferences`, 'alice', {
      body: { isMuted: true, isPinned: true, markedUnread: true },
    });
    expect(prefs.status).toBe(200);
    await alice.waitFor(event('discuss:conversation:preferences'));
    await aliceTab.waitFor(event('discuss:conversation:preferences'));
    expect(bob.events.some(event('discuss:conversation:preferences'))).toBe(
      false,
    );
    expect(bob.events.some(event('discuss:star:updated'))).toBe(false);
    const a = (await api<ConversationSummary>('get', base, 'alice')).body;
    const b = (await api<ConversationSummary>('get', base, 'bob')).body;
    expect(a).toMatchObject({
      isMuted: true,
      isPinned: true,
      markedUnread: true,
      unreadCount: 0,
    });
    expect(b).toMatchObject({ unreadCount: 1 });
    expect(b.isMuted).toBeUndefined();
    expect(
      b.members.find((member) => member.id === ids.alice)?.lastReadMessageId,
    ).toBe(sent.id);
    expect(
      (
        await api('patch', `${base}/preferences`, 'carol', {
          body: { isPinned: true },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api<MessageView>('post', path, 'alice', {
          body: { active: false },
        })
      ).body.starred,
    ).toBe(false);
    await api('post', path, 'alice', body);
    expect(
      (await api('delete', `${base}/messages/${sent.id}`, 'alice')).status,
    ).toBe(200);
    expect(
      (await api<{ messages: [] }>('get', '/discuss/starred', 'alice')).body
        .messages,
    ).toEqual([]);
    alice.ws.close();
    aliceTab.ws.close();
    bob.ws.close();
  }, 30000);

  it('revokes removed group members immediately over WebSocket and REST', async () => {
    const created = await api<ConversationSummary>(
      'post',
      '/discuss/conversations/group',
      'alice',
      { body: { name: 'Socket Room', memberIds: [ids.bob] } },
    );
    expect(created.status).toBe(201);
    const groupId = created.body.id;

    const aliceSocket = await connectSocket('alice');
    const bobSocket = await connectSocket('bob');
    for (const [socket, requestId] of [
      [aliceSocket, 'group-join-alice'],
      [bobSocket, 'group-join-bob'],
    ] as const) {
      sendSocket(
        socket,
        'discuss:conversation:join',
        { conversationId: groupId },
        requestId,
      );
      await socket.waitFor(
        (event) =>
          event.event === 'discuss:ack' && event.requestId === requestId,
      );
    }

    const first = await sendMessage(
      'alice',
      groupId,
      'Group message',
      'grp_msg_01',
    );
    expect(first.status).toBe(201);
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id ===
          first.body.message.id,
    );
    await aliceSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id ===
          first.body.message.id,
    );

    const removed = await api<{ removed: boolean }>(
      'delete',
      `/discuss/conversations/${groupId}/members/${ids.bob}`,
      'alice',
    );
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ removed: true });
    const removedEvent = await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:conversation:removed' &&
        event.data?.conversationId === groupId,
    );
    expect(removedEvent.data).toEqual({ conversationId: groupId });

    sendSocket(
      bobSocket,
      'discuss:message:send',
      {
        conversationId: groupId,
        content: 'Revoked send',
        clientMessageId: 'revoked_msg_1',
      },
      'bob-after-remove',
    );
    expect(
      (
        await bobSocket.waitFor(
          (event) =>
            event.event === 'discuss:error' &&
            event.requestId === 'bob-after-remove',
        )
      ).statusCode,
    ).toBe(404);
    sendSocket(
      bobSocket,
      'discuss:conversation:join',
      { conversationId: groupId },
      'bob-rejoin',
    );
    expect(
      (
        await bobSocket.waitFor(
          (event) =>
            event.event === 'discuss:error' && event.requestId === 'bob-rejoin',
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await api<unknown>(
          'get',
          `/discuss/conversations/${groupId}/messages`,
          'bob',
        )
      ).status,
    ).toBe(404);
    expect(
      (await sendMessage('bob', groupId, 'Revoked REST', 'revoked_msg_2'))
        .status,
    ).toBe(404);

    const second = await sendMessage(
      'alice',
      groupId,
      'After removal',
      'grp_msg_02',
    );
    expect(second.status).toBe(201);
    await aliceSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id ===
          second.body.message.id,
    );
    await delay(120);
    expect(
      bobSocket.events.some(
        (event) =>
          event.event === 'discuss:message:created' &&
          (event.data?.message as { id?: string } | undefined)?.id ===
            second.body.message.id,
      ),
    ).toBe(false);

    await delay(15);
    const readded = await api<MemberSummary[]>(
      'post',
      `/discuss/conversations/${groupId}/members`,
      'alice',
      { body: { userIds: [ids.bob] } },
    );
    expect(readded.status).toBe(201);
    const bobHistory = await api<ListResult>(
      'get',
      `/discuss/conversations/${groupId}/messages`,
      'bob',
    );
    expect(bobHistory.body.messages).toEqual([]);

    sendSocket(
      bobSocket,
      'discuss:conversation:join',
      { conversationId: groupId },
      'bob-rejoin-ok',
    );
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:ack' && event.requestId === 'bob-rejoin-ok',
    );
    const third = await sendMessage(
      'alice',
      groupId,
      'Back again',
      'grp_msg_03',
    );
    expect(third.status).toBe(201);
    await bobSocket.waitFor(
      (event) =>
        event.event === 'discuss:message:created' &&
        (event.data?.message as { id?: string } | undefined)?.id ===
          third.body.message.id,
    );

    aliceSocket.ws.close();
    bobSocket.ws.close();
  }, 30000);
});
