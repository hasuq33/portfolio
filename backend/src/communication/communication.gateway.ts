import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { AuthService } from '../auth/auth.service';
import { ACCESS_TOKEN_COOKIE } from '../auth/auth.constants';
import {
  RecordRegistry,
  roomId,
  recordKey,
  type RecordKey,
} from './record-registry';
import { businessKind, id } from '../projects/work.validation';
import { HrPolicy, timeModels, type TimeKey } from '../hr/hr.policy';
import type { Actor } from '../projects/work.policy';
type LiveKey = RecordKey | TimeKey;
const isTimeKey = (key: LiveKey): key is TimeKey =>
  timeModels.some((model) => model === key.resModel);

type Signal = {
  key: LiveKey;
  changedEmployee?: string;
  event: string;
  version?: number;
  recipient?: string;
};
type Client = {
  token: string;
  rooms: Map<string, LiveKey>;
  boards: Set<string>;
  visibility?: string;
  alive: boolean;
  busy: boolean;
  remaining: number;
};
@Injectable()
export class CommunicationGateway
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly sockets = new Map<WebSocket, Client>();
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: 2048,
    perMessageDeflate: false,
  });
  private server?: Server;
  private heartbeat?: NodeJS.Timeout;
  private relay?: NodeJS.Timeout;
  private readonly nodeId = randomUUID();
  private readonly seen = new Set<string>();
  constructor(
    private readonly host: HttpAdapterHost,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly registry: RecordRegistry,
    private readonly hr: HrPolicy,
  ) {}
  async onApplicationBootstrap() {
    this.server = this.host.httpAdapter?.getHttpServer() as Server | undefined;
    this.server?.on('upgrade', this.upgrade);
    this.heartbeat = setInterval(() => this.sweep(), 25000);
    this.heartbeat.unref();
    // Optional shared invalidation relay for multiple application instances.
    if (this.config.get('ERP_SHARED_EVENTS') === 'true') {
      const events = this.registry.policy.db.collection('mail_live_events');
      await events.createIndex({ sentAt: 1 }, { expireAfterSeconds: 90 });
      let reading = false;
      this.relay = setInterval(() => {
        if (reading) return;
        reading = true;
        void events
          .find({
            node: { $ne: this.nodeId },
            sentAt: { $gt: new Date(Date.now() - 60000) },
          })
          .toArray()
          .then(async (rows) => {
            const active = new Set(rows.map((row) => String(row._id)));
            for (const existing of this.seen)
              if (!active.has(existing)) this.seen.delete(existing);
            for (const row of rows) {
              const key = String(row._id);
              if (this.seen.has(key)) continue;
              this.seen.add(key);
              await this.deliver(row.signal as Signal);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            reading = false;
          });
      }, 1000);
      this.relay.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.heartbeat);
    clearInterval(this.relay);
    this.server?.off('upgrade', this.upgrade);
    for (const socket of this.sockets.keys()) socket.terminate();
    this.wss.close();
  }
  private upgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => {
    // Another realtime gateway owns this upgrade path.
    if (request.url?.startsWith('/discuss/live')) return;
    if (request.url !== '/communication/live') {
      socket.destroy();
      return;
    }
    const origins = this.config
      .getOrThrow<string>('ALLOWED_URL')
      .split(',')
      .map((s) => s.trim());
    const token = request.headers.cookie
      ?.split(';')
      .map((value) => value.trim())
      .find((v) => v.startsWith(ACCESS_TOKEN_COOKIE + '='))
      ?.slice(ACCESS_TOKEN_COOKIE.length + 1);
    if (
      !request.headers.origin ||
      !origins.includes(request.headers.origin) ||
      !token
    ) {
      socket.destroy();
      return;
    }
    void this.auth
      .authenticateAccessToken(token)
      .then((user) => {
        if (user.accountType === 'portal') return socket.destroy();
        if (socket.destroyed) return;
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          const client: Client = {
            token,
            rooms: new Map(),
            boards: new Set(),
            alive: true,
            busy: false,
            remaining: 60,
          };
          this.sockets.set(ws, client);
          ws.on('error', () => ws.terminate());
          ws.on('close', () => this.sockets.delete(ws));
          ws.on('pong', () => {
            client.alive = true;
          });
          // Order subscribe/unsubscribe even if verification involves a database read.
          let pending = Promise.resolve();
          ws.on('message', (raw, binary) => {
            if (binary || !Buffer.isBuffer(raw) || --client.remaining < 0) {
              ws.close(1008);
              return;
            }
            pending = pending
              .then(() => this.subscribe(ws, client, raw.toString('utf8')))
              .catch(() => {
                this.send(ws, { event: 'denied' });
              });
          });
        });
      })
      .catch(() => socket.destroy());
  };
  private send(ws: WebSocket, data: object) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 128000) {
      ws.terminate();
      return;
    }
    ws.send(JSON.stringify(data));
  }
  private async authorize(user: Actor, key: LiveKey, changedEmployee?: string) {
    if (isTimeKey(key)) return this.hr.authorize(user, key, changedEmployee);
    await this.registry.resolve(user, key);
    return true;
  }
  private async subscribe(ws: WebSocket, c: Client, raw: string) {
    const body = JSON.parse(raw) as {
      action: string;
      model: string;
      id?: string;
    };
    const time = timeModels.find((model) => model === body.model);
    const key: LiveKey | undefined = time
      ? { resModel: time, resId: id(body.id).toHexString() }
      : body.id === undefined
        ? undefined
        : recordKey(body.model, body.id);
    const model =
      key?.resModel ??
      (body.model === 'CrmLead' ? 'CrmLead' : businessKind(body.model));
    if (body.action === 'leave') {
      if (key) c.rooms.delete(roomId(key));
      else c.boards.delete(model);
      return;
    }
    if (body.action !== 'join' || c.rooms.size >= 12) throw new Error();
    const user = await this.auth.authenticateAccessToken(c.token);
    if (key) {
      await this.authorize(user, key);
      c.rooms.set(roomId(key), key);
    } else {
      const scope = await this.registry.policy.scope(user);
      if (
        !scope.ids(
          model === 'CrmLead'
            ? 'leads'
            : model === 'Project'
              ? 'projects'
              : 'project_tasks',
        ).length
      )
        throw new Error();
      c.boards.add(model);
      if (model !== 'CrmLead') c.visibility = await this.visibility(user);
    }
    this.send(ws, { event: 'ready', model, id: key?.resId });
  }
  private async visibility(user: Parameters<RecordRegistry['resolve']>[0]) {
    const scope = await this.registry.policy.scope(user);
    const projects = await this.registry.policy.visibleProjects(scope);
    return JSON.stringify([
      scope.ids('project_tasks'),
      projects.map((p) => String(p._id) + ':' + String(p.active)).sort(),
    ]);
  }
  private sweep() {
    for (const [ws, c] of this.sockets) {
      if (!c.alive) {
        ws.terminate();
        continue;
      }
      c.alive = false;
      c.remaining = 60;
      ws.ping();
      if (c.busy) continue;
      c.busy = true;
      void this.auth
        .authenticateAccessToken(c.token)
        .then(async (user) => {
          if (c.boards.has('Project') || c.boards.has('ProjectTask')) {
            const visibility = await this.visibility(user);
            if (c.visibility !== visibility) {
              c.visibility = visibility;
              for (const model of c.boards)
                this.send(ws, { event: 'refresh', model });
            }
          }
          for (const [room, key] of c.rooms) {
            try {
              await this.authorize(user, key);
            } catch {
              c.rooms.delete(room);
              this.send(ws, {
                event: 'revoked',
                model: key.resModel,
                id: key.resId,
              });
            }
          }
        })
        .catch(() => ws.close(4001))
        .finally(() => {
          c.busy = false;
        });
    }
  }
  async publish(
    key: LiveKey,
    event: string,
    version?: number,
    recipient?: string,
    changedEmployee?: string,
  ) {
    const signal = { key, event, version, recipient, changedEmployee };
    await this.deliver(signal);
    if (this.relay)
      await this.registry.policy.db
        .collection('mail_live_events')
        .insertOne({ node: this.nodeId, sentAt: new Date(), signal });
  }
  async recheckProject(projectId: import('mongoose').Types.ObjectId) {
    const ids = new Set<string>();
    for (const client of this.sockets.values())
      for (const key of client.rooms.values())
        if (key.resModel === 'ProjectTask') ids.add(key.resId);
    if (ids.size) {
      const tasks = await this.registry.policy.tasks
        .find({ projectId, _id: { $in: [...ids] } })
        .select('_id')
        .lean();
      for (const task of tasks)
        await this.deliver({
          key: recordKey('ProjectTask', task._id),
          event: 'permissions.updated',
        });
    }
  }
  private async deliver({
    key,
    event,
    version,
    recipient,
    changedEmployee,
  }: Signal) {
    const room = roomId(key);
    await Promise.all(
      [...this.sockets].map(async ([ws, c]) => {
        const joined = c.rooms.has(room);
        // A CRM collection receives activity invalidations only, and only
        // after checking the recipient's access to this specific deal.
        const watchesBoard = () =>
          c.boards.has(key.resModel) &&
          (key.resModel !== 'CrmLead' || event.startsWith('chatter.activity.'));
        if (!joined && !watchesBoard()) return;
        try {
          const user = await this.auth.authenticateAccessToken(c.token);
          if (recipient && String(user._id) !== recipient) return;
          if (!(await this.authorize(user, key, changedEmployee))) return;
          if (!c.rooms.has(room) && !watchesBoard()) return;
          // No sensitive contents on the wire: the client reads the persisted
          // resource through the same authorized HTTP API, also after reconnect.
          this.send(ws, { event, model: key.resModel, id: key.resId, version });
        } catch {
          if (joined) {
            c.rooms.delete(room);
            this.send(ws, {
              event: 'revoked',
              model: key.resModel,
              id: key.resId,
            });
          }
        }
      }),
    );
  }
}
