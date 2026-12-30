import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const DISCUSS_PRESENCE_STORE = 'DISCUSS_PRESENCE_STORE';

/**
 * Presence storage abstraction. Phase 1 uses a single-process memory store;
 * a Redis-backed implementation can replace this provider without changing
 * gateway logic. Presence is intentionally not persisted to MongoDB.
 */
export interface DiscussPresenceStore {
  addConnection(userId: string): number;
  removeConnection(userId: string): number;
  connectionCount(userId: string): number;
  clear(): void;
}

@Injectable()
export class InMemoryDiscussPresenceStore implements DiscussPresenceStore {
  private readonly connections = new Map<string, number>();

  addConnection(userId: string) {
    const count = (this.connections.get(userId) ?? 0) + 1;
    this.connections.set(userId, count);
    return count;
  }

  removeConnection(userId: string) {
    const count = Math.max(0, (this.connections.get(userId) ?? 0) - 1);
    if (count === 0) this.connections.delete(userId);
    else this.connections.set(userId, count);
    return count;
  }

  connectionCount(userId: string) {
    return this.connections.get(userId) ?? 0;
  }

  clear() {
    this.connections.clear();
  }
}

@Injectable()
export class PresenceService implements OnModuleDestroy {
  private readonly offlineTimers = new Map<string, NodeJS.Timeout>();
  private readonly graceMs: number;

  constructor(
    @Inject(DISCUSS_PRESENCE_STORE)
    private readonly store: DiscussPresenceStore,
    config: ConfigService,
  ) {
    const configured = Number(
      config.get<string>('DISCUSS_PRESENCE_GRACE_MS') ?? 5000,
    );
    this.graceMs =
      Number.isFinite(configured) && configured >= 0 && configured <= 60_000
        ? configured
        : 5000;
  }

  /** Returns true when this is the user's first active connection. */
  connect(userId: string): boolean {
    const timer = this.offlineTimers.get(userId);
    if (timer) {
      clearTimeout(timer);
      this.offlineTimers.delete(userId);
    }
    const count = this.store.addConnection(userId);
    return count === 1;
  }

  /**
   * Decrements the user's connection count. When the final connection closes,
   * offline broadcast is delayed by the grace period to avoid flicker on refresh.
   */
  disconnect(userId: string, onOffline: () => void) {
    const count = this.store.removeConnection(userId);
    if (count > 0) return;

    const existing = this.offlineTimers.get(userId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.offlineTimers.delete(userId);
      if (this.store.connectionCount(userId) === 0) onOffline();
    }, this.graceMs);
    timer.unref();
    this.offlineTimers.set(userId, timer);
  }

  isOnline(userId: string) {
    return this.store.connectionCount(userId) > 0;
  }

  onModuleDestroy() {
    for (const timer of this.offlineTimers.values()) clearTimeout(timer);
    this.offlineTimers.clear();
    this.store.clear();
  }
}
