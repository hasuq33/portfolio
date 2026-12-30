import {
  BadRequestException,
  forwardRef,
  HttpException,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { ACCESS_TOKEN_COOKIE } from '../../auth/auth.constants';
import { AuthService } from '../../auth/auth.service';
import { DiscussAuthorizationService } from '../authorization/discuss-authorization.service';
import {
  assertSocketPayloadObject,
  DiscussRateLimitService,
} from '../common/discuss-rate-limit.service';
import type { DiscussMessageView } from '../interfaces/discuss.types';
import {
  SocketConversationDto,
  SocketReadDto,
  SocketSendMessageDto,
} from '../messages/dto/message.dto';
import { MessageService } from '../messages/message.service';
import { PresenceService } from '../presence/presence.service';

interface DiscussClient {
  userId: string;
  companyId: string;
  token: string;
  rooms: Set<string>;
  alive: boolean;
  busy: boolean;
  remaining: number;
}

interface TypingEntry {
  name: string;
  timer: NodeJS.Timeout;
}

const TYPING_TTL_MS = 5000;

async function parseSocketPayload<T extends object>(
  cls: new () => T,
  payload: unknown,
): Promise<T> {
  assertSocketPayloadObject(payload);
  const dto = plainToInstance(cls, payload);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length) {
    const first = errors[0];
    const message = first.constraints
      ? Object.values(first.constraints)[0]
      : 'Invalid socket payload.';
    throw new BadRequestException(message);
  }
  return dto;
}

@Injectable()
export class DiscussGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DiscussGateway.name);
  private readonly sockets = new Map<WebSocket, DiscussClient>();
  private readonly clientsByUser = new Map<string, Set<WebSocket>>();
  private readonly recentCompaniesByUser = new Map<string, Set<string>>();
  private readonly typing = new Map<string, Map<string, TypingEntry>>();
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: 32 * 1024,
    perMessageDeflate: false,
  });
  private server?: Server;
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private readonly host: HttpAdapterHost,
    private readonly auth: AuthService,
    private readonly authz: DiscussAuthorizationService,
    private readonly presence: PresenceService,
    private readonly rateLimit: DiscussRateLimitService,
    private readonly config: ConfigService,
    @Inject(forwardRef(() => MessageService))
    private readonly messages: MessageService,
  ) {}

  onApplicationBootstrap() {
    this.server = this.host.httpAdapter?.getHttpServer() as Server | undefined;
    this.server?.on('upgrade', this.upgrade);
    this.sweepTimer = setInterval(() => this.sweep(), 15_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer);
    this.server?.off('upgrade', this.upgrade);
    for (const [, entries] of this.typing) {
      for (const entry of entries.values()) clearTimeout(entry.timer);
    }
    this.typing.clear();
    for (const ws of this.sockets.keys()) ws.terminate();
    this.sockets.clear();
    this.clientsByUser.clear();
    this.recentCompaniesByUser.clear();
    this.wss.close();
  }

  private upgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '', 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    // Another realtime gateway owns this upgrade path.
    if (url.pathname === '/communication/live') return;
    if (url.pathname !== '/discuss/live') {
      socket.destroy();
      return;
    }
    const origins = this.config
      .getOrThrow<string>('ALLOWED_URL')
      .split(',')
      .map((origin) => origin.trim());
    const token = request.headers.cookie
      ?.split(';')
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${ACCESS_TOKEN_COOKIE}=`))
      ?.slice(ACCESS_TOKEN_COOKIE.length + 1);
    if (
      !request.headers.origin ||
      !origins.includes(request.headers.origin) ||
      !token
    ) {
      socket.destroy();
      return;
    }
    const companyId = url.searchParams.get('companyId') ?? '';
    void this.auth
      .authenticateAccessToken(decodeURIComponent(token))
      .then(async (user) => {
        const resolvedCompanyId = await this.authz.resolveCompanyContext(
          user,
          companyId,
        );
        if (socket.destroyed) return;
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.attachSocket(ws, user._id.toString(), resolvedCompanyId, token);
        });
      })
      .catch(() => socket.destroy());
  };

  private attachSocket(
    ws: WebSocket,
    userId: string,
    companyId: string,
    token: string,
  ) {
    const client: DiscussClient = {
      userId,
      companyId,
      token,
      rooms: new Set(),
      alive: true,
      busy: false,
      remaining: 120,
    };
    this.sockets.set(ws, client);
    let userSockets = this.clientsByUser.get(userId);
    if (!userSockets) {
      userSockets = new Set();
      this.clientsByUser.set(userId, userSockets);
    }
    userSockets.add(ws);
    let companies = this.recentCompaniesByUser.get(userId);
    if (!companies) {
      companies = new Set();
      this.recentCompaniesByUser.set(userId, companies);
    }
    companies.add(companyId);

    const becameOnline = this.presence.connect(userId);
    this.send(ws, {
      event: 'discuss:ready',
      data: { userId, companyId, online: true },
    });
    if (becameOnline) void this.broadcastPresence(userId, true);

    ws.on('error', () => ws.terminate());
    ws.on('close', () => this.detachSocket(ws));
    ws.on('pong', () => {
      client.alive = true;
    });

    let pending = Promise.resolve();
    ws.on('message', (raw, binary) => {
      if (binary || !Buffer.isBuffer(raw) || --client.remaining < 0) {
        ws.close(1008);
        return;
      }
      pending = pending
        .then(() => this.handleMessage(ws, client, raw.toString('utf8')))
        .catch(() => undefined);
    });
  }

  private detachSocket(ws: WebSocket) {
    const client = this.sockets.get(ws);
    if (!client) return;
    this.sockets.delete(ws);
    const userSockets = this.clientsByUser.get(client.userId);
    userSockets?.delete(ws);
    if (userSockets && userSockets.size === 0) {
      this.clientsByUser.delete(client.userId);
    }
    for (const conversationId of client.rooms) {
      this.clearTyping(conversationId, client.userId);
    }
    client.rooms.clear();
    this.presence.disconnect(client.userId, () => {
      void this.broadcastPresence(client.userId, false).finally(() => {
        const companies = this.recentCompaniesByUser.get(client.userId);
        companies?.delete(client.companyId);
        if (companies && companies.size === 0) {
          this.recentCompaniesByUser.delete(client.userId);
        }
      });
    });
  }

  private async handleMessage(
    ws: WebSocket,
    client: DiscussClient,
    raw: string,
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.send(ws, {
        event: 'discuss:error',
        message: 'Invalid JSON payload.',
      });
      return;
    }
    const requestId =
      parsed &&
      typeof parsed === 'object' &&
      'requestId' in parsed &&
      typeof (parsed as { requestId?: unknown }).requestId === 'string'
        ? (parsed as { requestId: string }).requestId
        : undefined;
    try {
      assertSocketPayloadObject(parsed);
      const event = parsed.event;
      const payload = parsed.payload;
      if (typeof event !== 'string') {
        throw new BadRequestException('A Discuss event name is required.');
      }

      switch (event) {
        case 'discuss:conversation:join': {
          const dto = await parseSocketPayload(SocketConversationDto, payload);
          const user = await this.revalidate(client);
          await this.authz.assertConversationAccess(
            user,
            dto.conversationId,
            client.companyId,
          );
          if (
            client.rooms.size >= 20 &&
            !client.rooms.has(dto.conversationId)
          ) {
            throw new BadRequestException('Too many open conversation rooms.');
          }
          client.rooms.add(dto.conversationId);
          this.ack(ws, requestId, { conversationId: dto.conversationId });
          return;
        }
        case 'discuss:conversation:leave': {
          const dto = await parseSocketPayload(SocketConversationDto, payload);
          client.rooms.delete(dto.conversationId);
          this.clearTyping(dto.conversationId, client.userId);
          this.ack(ws, requestId, { conversationId: dto.conversationId });
          return;
        }
        case 'discuss:message:send': {
          const dto = await parseSocketPayload(SocketSendMessageDto, payload);
          const user = await this.revalidate(client);
          const result = await this.messages.sendMessage(
            user,
            dto.conversationId,
            client.companyId,
            dto,
          );
          this.ack(ws, requestId, result);
          return;
        }
        case 'discuss:message:read': {
          const dto = await parseSocketPayload(SocketReadDto, payload);
          const user = await this.revalidate(client);
          const result = await this.messages.markRead(
            user,
            dto.conversationId,
            client.companyId,
            dto.messageId,
          );
          this.ack(ws, requestId, result);
          return;
        }
        case 'discuss:typing:start': {
          const dto = await parseSocketPayload(SocketConversationDto, payload);
          const user = await this.revalidate(client);
          this.rateLimit.consume(client.userId, 'typing');
          await this.authz.assertConversationAccess(
            user,
            dto.conversationId,
            client.companyId,
          );
          this.setTyping(
            dto.conversationId,
            client.userId,
            user.name || user.login || 'Someone',
          );
          this.ack(ws, requestId, { conversationId: dto.conversationId });
          return;
        }
        case 'discuss:typing:stop': {
          const dto = await parseSocketPayload(SocketConversationDto, payload);
          const user = await this.revalidate(client);
          await this.authz.assertConversationAccess(
            user,
            dto.conversationId,
            client.companyId,
          );
          this.clearTyping(dto.conversationId, client.userId);
          this.ack(ws, requestId, { conversationId: dto.conversationId });
          return;
        }
        default:
          throw new BadRequestException('Unsupported Discuss event.');
      }
    } catch (error) {
      this.sendError(ws, requestId, error);
    }
  }

  private async revalidate(client: DiscussClient) {
    const user = await this.auth.authenticateAccessToken(client.token);
    await this.authz.resolveCompanyContext(user, client.companyId);
    return user;
  }

  private sweep() {
    for (const [ws, client] of this.sockets) {
      if (!client.alive) {
        ws.terminate();
        continue;
      }
      client.alive = false;
      client.remaining = 120;
      ws.ping();
      if (client.busy) continue;
      client.busy = true;
      void this.revalidate(client)
        .then(async (user) => {
          for (const conversationId of [...client.rooms]) {
            try {
              await this.authz.assertConversationAccess(
                user,
                conversationId,
                client.companyId,
              );
            } catch {
              client.rooms.delete(conversationId);
              this.clearTyping(conversationId, client.userId);
              this.send(ws, {
                event: 'discuss:conversation:removed',
                data: { conversationId },
              });
            }
          }
        })
        .catch(() => ws.close(4001))
        .finally(() => {
          client.busy = false;
        });
    }
  }

  notifyConversationChanged(
    companyId: string,
    userIds: string[],
    payload: { conversationId: string; reason: 'created' | 'members' },
  ) {
    this.emitToUsers(
      companyId,
      userIds,
      'discuss:conversation:updated',
      payload,
    );
  }

  publishMessageCreated(
    companyId: string,
    payloads: Array<{ userId: string; message: DiscussMessageView }>,
  ) {
    for (const payload of payloads) {
      this.emitToUsers(companyId, [payload.userId], 'discuss:message:created', {
        message: payload.message,
      });
    }
  }

  revokeConversationAccess(
    companyId: string,
    userId: string,
    conversationId: string,
  ) {
    this.clearTyping(conversationId, userId);
    const sockets = this.clientsByUser.get(userId);
    if (sockets) {
      for (const ws of sockets) {
        const client = this.sockets.get(ws);
        if (client?.companyId === companyId)
          client.rooms.delete(conversationId);
      }
    }
    this.emitToUsers(companyId, [userId], 'discuss:conversation:removed', {
      conversationId,
    });
  }

  emitToUsers(
    companyId: string,
    userIds: string[],
    event: string,
    data: unknown,
    exceptUserId?: string,
  ) {
    for (const userId of new Set(userIds)) {
      if (userId === exceptUserId) continue;
      const sockets = this.clientsByUser.get(userId);
      if (!sockets) continue;
      for (const ws of sockets) {
        const client = this.sockets.get(ws);
        if (client?.companyId !== companyId) continue;
        this.send(ws, { event, data });
      }
    }
  }

  clearTyping(conversationId: string, userId: string) {
    const conversationTyping = this.typing.get(conversationId);
    const entry = conversationTyping?.get(userId);
    if (!conversationTyping || !entry) return;
    clearTimeout(entry.timer);
    conversationTyping.delete(userId);
    if (conversationTyping.size === 0) this.typing.delete(conversationId);
    this.emitToRoom(conversationId, 'discuss:typing:updated', {
      conversationId,
      userId,
      name: entry.name,
      typing: false,
    });
  }

  private setTyping(conversationId: string, userId: string, name: string) {
    let conversationTyping = this.typing.get(conversationId);
    if (!conversationTyping) {
      conversationTyping = new Map();
      this.typing.set(conversationId, conversationTyping);
    }
    const existing = conversationTyping.get(userId);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      this.clearTyping(conversationId, userId);
    }, TYPING_TTL_MS);
    timer.unref();
    conversationTyping.set(userId, { name, timer });
    this.emitToRoom(conversationId, 'discuss:typing:updated', {
      conversationId,
      userId,
      name,
      typing: true,
      expiresAt: new Date(Date.now() + TYPING_TTL_MS).toISOString(),
    });
  }

  private emitToRoom(conversationId: string, event: string, data: unknown) {
    for (const [ws, client] of this.sockets) {
      if (client.rooms.has(conversationId)) {
        this.send(ws, { event, data });
      }
    }
  }

  private async broadcastPresence(userId: string, online: boolean) {
    const companies = this.recentCompaniesByUser.get(userId);
    if (!companies?.size) return;
    for (const companyId of [...companies]) {
      try {
        const peers = await this.authz.peersOf(userId, companyId);
        this.emitToUsers(companyId, peers, 'discuss:presence:updated', {
          userId,
          online,
        });
      } catch {
        this.logger.warn(
          `Could not broadcast Discuss presence (${online ? 'online' : 'offline'}).`,
        );
      }
    }
  }

  private ack(ws: WebSocket, requestId: string | undefined, data: unknown) {
    if (!requestId) return;
    this.send(ws, { event: 'discuss:ack', requestId, data });
  }

  private sendError(
    ws: WebSocket,
    requestId: string | undefined,
    error: unknown,
  ) {
    let statusCode = 500;
    let message = 'The request could not be completed.';
    if (error instanceof HttpException) {
      statusCode = error.getStatus();
      const response = error.getResponse();
      if (typeof response === 'string') {
        message = response;
      } else if (
        response &&
        typeof response === 'object' &&
        'message' in response
      ) {
        const rawMessage = (response as { message?: unknown }).message;
        message = Array.isArray(rawMessage)
          ? rawMessage.join(' ')
          : typeof rawMessage === 'string'
            ? rawMessage
            : message;
      }
    } else {
      this.logger.error('Unexpected Discuss socket error.');
    }
    this.send(ws, {
      event: 'discuss:error',
      ...(requestId ? { requestId } : {}),
      statusCode,
      message,
    });
  }

  private send(ws: WebSocket, payload: unknown) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 512_000) {
      ws.terminate();
      return;
    }
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      ws.terminate();
    }
  }
}
