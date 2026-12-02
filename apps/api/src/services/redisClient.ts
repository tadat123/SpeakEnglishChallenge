import { Redis } from 'ioredis';
import type { QuestionItem } from '@speak-right/shared';
import type { ActiveQuizSession } from './store/storeTypes.js';

export interface GuestQuizSession {
  guestId: string;
  dayNumber: number;
  startedAt: number;
  questionsSnapshot: QuestionItem[];
}

export interface RedisBanRecord {
  bannedUntil: number;
  reason: string;
  strikes: number;
}

type EventMessage =
  | { type: 'STATE_UPDATED'; version: number; sender: string }
  | { type: 'LB_INVALIDATE'; sender: string }
  | { type: 'IP_BAN'; ip: string; record: RedisBanRecord; sender: string }
  | { type: 'IP_UNBAN'; ip: string; sender: string };

const SESSION_TTL_SEC = 24 * 60 * 60;
const GUEST_TTL_SEC = 2 * 60 * 60;
const LB_CACHE_TTL_SEC = 5;
const PUBSUB_CHANNEL = 'sr:cluster:events';

const LEADER_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("EXPIRE", KEYS[1], tonumber(ARGV[2]))
else
  local ok = redis.call("SET", KEYS[1], ARGV[1], "NX", "EX", tonumber(ARGV[2]))
  if ok then return 1 else return 0 end
end
`;

class RedisService {
  private client: Redis | null = null;
  private subscriber: Redis | null = null;
  private connected = false;
  private readonly instanceId = process.env.INSTANCE_ID || `node-${process.pid}`;

  // In-memory fallbacks for standalone dev / transient Redis disconnect
  private memQuizSessions = new Map<string, ActiveQuizSession>();
  private memGuestSessions = new Map<string, GuestQuizSession>();
  private stateUpdatedListeners: Array<(version: number) => void> = [];
  private lbInvalidatedListeners: Array<() => void> = [];
  private ipBanListeners: Array<(msg: { action: 'ban' | 'unban'; ip: string; record?: RedisBanRecord }) => void> = [];

  constructor() {
    const redisUrl = (process.env.REDIS_URL || '').trim();
    if (!redisUrl) return;

    try {
      this.client = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });
      this.subscriber = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });

      this.client.on('ready', () => {
        this.connected = true;
        console.log(`[Redis] Connected (${this.instanceId})`);
      });
      this.client.on('error', (err) => {
        this.connected = false;
        console.warn('[Redis] Client warning:', err?.message || err);
      });
      this.client.on('close', () => {
        this.connected = false;
      });

      this.subscriber.on('error', (err) => {
        console.warn('[Redis] Subscriber warning:', err?.message || err);
      });

      this.subscriber.on('message', (_channel, raw) => {
        try {
          const msg = JSON.parse(raw) as EventMessage;
          if (msg.sender === this.instanceId) return;
          if (msg.type === 'STATE_UPDATED') {
            for (const fn of this.stateUpdatedListeners) fn(msg.version);
          } else if (msg.type === 'LB_INVALIDATE') {
            for (const fn of this.lbInvalidatedListeners) fn();
          } else if (msg.type === 'IP_BAN') {
            for (const fn of this.ipBanListeners) fn({ action: 'ban', ip: msg.ip, record: msg.record });
          } else if (msg.type === 'IP_UNBAN') {
            for (const fn of this.ipBanListeners) fn({ action: 'unban', ip: msg.ip });
          }
        } catch {
          // ignore malformed pubsub message
        }
      });

      void this.connect();
    } catch (err: any) {
      console.warn('[Redis] Initialization warning:', err?.message || err);
      this.client = null;
      this.subscriber = null;
    }
  }

  private async connect(): Promise<void> {
    if (!this.client || !this.subscriber) return;
    try {
      await Promise.all([this.client.connect(), this.subscriber.connect()]);
      await this.subscriber.subscribe(PUBSUB_CHANNEL);
      this.connected = true;
    } catch (err: any) {
      this.connected = false;
      console.warn('[Redis] Connect fallback to in-memory:', err?.message || err);
    }
  }

  public isEnabled(): boolean {
    return Boolean(this.client);
  }

  public isReady(): boolean {
    return this.connected && Boolean(this.client);
  }

  public getRawClient(): Redis | null {
    return this.isReady() ? this.client : null;
  }

  public async pingRedis(): Promise<'connected' | 'disabled' | 'disconnected'> {
    if (!this.client) return 'disabled';
    try {
      const pong = await this.client.ping();
      return pong === 'PONG' ? 'connected' : 'disconnected';
    } catch {
      return 'disconnected';
    }
  }

  public onStateUpdated(cb: (version: number) => void): void {
    this.stateUpdatedListeners.push(cb);
  }

  public onLeaderboardInvalidated(cb: () => void): void {
    this.lbInvalidatedListeners.push(cb);
  }

  public onIpBanChange(
    cb: (msg: { action: 'ban' | 'unban'; ip: string; record?: RedisBanRecord }) => void
  ): void {
    this.ipBanListeners.push(cb);
  }

  private publishEvent(event: EventMessage): void {
    if (!this.isReady() || !this.client) return;
    void this.client.publish(PUBSUB_CHANNEL, JSON.stringify(event)).catch(() => {});
  }

  public publishStateChanged(version: number): void {
    this.publishEvent({ type: 'STATE_UPDATED', version, sender: this.instanceId });
  }

  public publishLeaderboardInvalidated(): void {
    this.publishEvent({ type: 'LB_INVALIDATE', sender: this.instanceId });
  }

  public publishIpBan(ip: string, record: RedisBanRecord): void {
    this.publishEvent({ type: 'IP_BAN', ip, record, sender: this.instanceId });
  }

  public publishIpUnban(ip: string): void {
    this.publishEvent({ type: 'IP_UNBAN', ip, sender: this.instanceId });
  }

  // ==================== ACTIVE QUIZ SESSIONS ====================

  private sessionKey(userId: string, dayNumber: number): string {
    return `sr:session:${userId}:${dayNumber}`;
  }

  private daySessionsSetKey(dayNumber: number): string {
    return `sr:day_sessions:${dayNumber}`;
  }

  private pruneMemSessions(): void {
    const now = Date.now();
    const ttlMs = SESSION_TTL_SEC * 1000;
    for (const [k, s] of this.memQuizSessions.entries()) {
      if (now - s.startedAt > ttlMs) this.memQuizSessions.delete(k);
    }
    const guestTtlMs = GUEST_TTL_SEC * 1000;
    for (const [k, g] of this.memGuestSessions.entries()) {
      if (now - g.startedAt > guestTtlMs) this.memGuestSessions.delete(k);
    }
  }

  public async getQuizSession(
    userId: string,
    dayNumber: number
  ): Promise<ActiveQuizSession | undefined> {
    this.pruneMemSessions();
    const memKey = `${userId}:${dayNumber}`;
    if (this.isReady() && this.client) {
      try {
        const raw = await this.client.get(this.sessionKey(userId, dayNumber));
        if (raw) {
          const parsed = JSON.parse(raw) as ActiveQuizSession;
          this.memQuizSessions.set(memKey, parsed);
          return parsed;
        }
        return undefined;
      } catch {
        // fall through to memory
      }
    }
    return this.memQuizSessions.get(memKey);
  }

  public async setQuizSession(session: ActiveQuizSession): Promise<void> {
    const memKey = `${session.userId}:${session.dayNumber}`;
    this.memQuizSessions.set(memKey, session);
    if (this.isReady() && this.client) {
      try {
        const rKey = this.sessionKey(session.userId, session.dayNumber);
        const dayKey = this.daySessionsSetKey(session.dayNumber);
        await this.client
          .multi()
          .set(rKey, JSON.stringify(session), 'EX', SESSION_TTL_SEC)
          .sadd(dayKey, rKey)
          .expire(dayKey, SESSION_TTL_SEC)
          .exec();
      } catch {
        // keep memory copy
      }
    }
  }

  public async deleteQuizSession(userId: string, dayNumber: number): Promise<void> {
    const memKey = `${userId}:${dayNumber}`;
    this.memQuizSessions.delete(memKey);
    if (this.isReady() && this.client) {
      try {
        const rKey = this.sessionKey(userId, dayNumber);
        await this.client
          .multi()
          .del(rKey)
          .srem(this.daySessionsSetKey(dayNumber), rKey)
          .exec();
      } catch {
        // ignore
      }
    }
  }

  public async getSessionsForDay(dayNumber: number): Promise<ActiveQuizSession[]> {
    this.pruneMemSessions();
    if (this.isReady() && this.client) {
      try {
        const dayKey = this.daySessionsSetKey(dayNumber);
        const keys = await this.client.smembers(dayKey);
        if (!keys.length) return [];
        const values = await this.client.mget(...keys);
        const active: ActiveQuizSession[] = [];
        const staleKeys: string[] = [];
        values.forEach((v, idx) => {
          if (v) {
            try {
              active.push(JSON.parse(v) as ActiveQuizSession);
            } catch {
              staleKeys.push(keys[idx]);
            }
          } else {
            staleKeys.push(keys[idx]);
          }
        });
        if (staleKeys.length > 0) {
          void this.client.srem(dayKey, ...staleKeys).catch(() => {});
        }
        return active;
      } catch {
        // fall back to memory
      }
    }
    return Array.from(this.memQuizSessions.values()).filter((s) => s.dayNumber === dayNumber);
  }

  public async getActiveSessionCountsByDay(
    dayNumbers: number[]
  ): Promise<Record<number, number>> {
    this.pruneMemSessions();
    const counts: Record<number, number> = {};
    if (this.isReady() && this.client && dayNumbers.length > 0) {
      try {
        const pipeline = this.client.pipeline();
        for (const d of dayNumbers) {
          pipeline.scard(this.daySessionsSetKey(d));
        }
        const results = await pipeline.exec();
        if (results) {
          dayNumbers.forEach((d, idx) => {
            const [err, val] = results[idx] || [];
            if (!err && typeof val === 'number' && val > 0) {
              counts[d] = val;
            }
          });
          return counts;
        }
      } catch {
        // fall back to memory
      }
    }
    for (const s of this.memQuizSessions.values()) {
      counts[s.dayNumber] = (counts[s.dayNumber] || 0) + 1;
    }
    return counts;
  }

  public async deleteSessionsForDay(dayNumber: number): Promise<number> {
    let removed = 0;
    for (const [k, s] of this.memQuizSessions.entries()) {
      if (s.dayNumber === dayNumber) {
        this.memQuizSessions.delete(k);
        removed++;
      }
    }
    if (this.isReady() && this.client) {
      try {
        const dayKey = this.daySessionsSetKey(dayNumber);
        const keys = await this.client.smembers(dayKey);
        removed = Math.max(removed, keys.length);
        if (keys.length > 0) {
          await this.client.del(...keys, dayKey);
        } else {
          await this.client.del(dayKey);
        }
      } catch {
        // ignore
      }
    }
    return removed;
  }

  public async clearAllSessions(maxDays = 90): Promise<void> {
    this.memQuizSessions.clear();
    if (this.isReady() && this.client) {
      try {
        for (let d = 1; d <= maxDays; d++) {
          const dayKey = this.daySessionsSetKey(d);
          const keys = await this.client.smembers(dayKey);
          if (keys.length > 0) {
            await this.client.del(...keys, dayKey);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // ==================== GUEST QUIZ SESSIONS ====================

  public async setGuestQuizSession(session: GuestQuizSession): Promise<void> {
    const key = `${session.guestId}:${session.dayNumber}`;
    this.memGuestSessions.set(key, session);
    if (this.isReady() && this.client) {
      try {
        await this.client.set(
          `sr:guest:${session.guestId}:${session.dayNumber}`,
          JSON.stringify(session),
          'EX',
          GUEST_TTL_SEC
        );
      } catch {
        // keep memory
      }
    }
  }

  public async getGuestQuizSession(
    guestId: string,
    dayNumber: number
  ): Promise<GuestQuizSession | undefined> {
    this.pruneMemSessions();
    const key = `${guestId}:${dayNumber}`;
    if (this.isReady() && this.client) {
      try {
        const raw = await this.client.get(`sr:guest:${guestId}:${dayNumber}`);
        if (raw) {
          const parsed = JSON.parse(raw) as GuestQuizSession;
          this.memGuestSessions.set(key, parsed);
          return parsed;
        }
        return undefined;
      } catch {
        // fall back
      }
    }
    return this.memGuestSessions.get(key);
  }

  public async deleteGuestQuizSession(guestId: string, dayNumber: number): Promise<void> {
    this.memGuestSessions.delete(`${guestId}:${dayNumber}`);
    if (this.isReady() && this.client) {
      try {
        await this.client.del(`sr:guest:${guestId}:${dayNumber}`);
      } catch {
        // ignore
      }
    }
  }

  // ==================== LEADERBOARD CACHE ====================

  public async getCachedLeaderboard<T>(includeUnrevealed: boolean): Promise<T[] | null> {
    if (!this.isReady() || !this.client) return null;
    try {
      const key = includeUnrevealed ? 'sr:cache:lb:unrev' : 'sr:cache:lb:rev';
      const raw = await this.client.get(key);
      return raw ? (JSON.parse(raw) as T[]) : null;
    } catch {
      return null;
    }
  }

  public async setCachedLeaderboard(includeUnrevealed: boolean, list: unknown[]): Promise<void> {
    if (!this.isReady() || !this.client) return;
    try {
      const key = includeUnrevealed ? 'sr:cache:lb:unrev' : 'sr:cache:lb:rev';
      await this.client.set(key, JSON.stringify(list), 'EX', LB_CACHE_TTL_SEC);
    } catch {
      // ignore
    }
  }

  public async invalidateLeaderboardCache(): Promise<void> {
    if (this.isReady() && this.client) {
      try {
        await this.client.del('sr:cache:lb:rev', 'sr:cache:lb:unrev');
      } catch {
        // ignore
      }
    }
    this.publishLeaderboardInvalidated();
  }

  // ==================== DISTRIBUTED IP JAIL & LEADER LOCK ====================

  public async setIpBan(ip: string, record: RedisBanRecord): Promise<void> {
    const ttlMs = Math.max(1000, record.bannedUntil - Date.now());
    if (this.isReady() && this.client) {
      try {
        await this.client.set(`sr:ban:${ip}`, JSON.stringify(record), 'PX', ttlMs);
      } catch {
        // ignore
      }
    }
    this.publishIpBan(ip, record);
  }

  public async removeIpBan(ip: string): Promise<void> {
    if (this.isReady() && this.client) {
      try {
        await this.client.del(`sr:ban:${ip}`, `sr:strike:${ip}`);
      } catch {
        // ignore
      }
    }
    this.publishIpUnban(ip);
  }

  public async incrementIpStrike(
    ip: string,
    points: number,
    windowMs: number
  ): Promise<number | null> {
    if (!this.isReady() || !this.client) return null;
    try {
      const key = `sr:strike:${ip}`;
      const count = await this.client.incrby(key, points);
      if (count === points) {
        await this.client.pexpire(key, windowMs);
      }
      return count;
    } catch {
      return null;
    }
  }

  public async getIpBanFromRedis(ip: string): Promise<RedisBanRecord | null> {
    if (!this.isReady() || !this.client) return null;
    try {
      const raw = await this.client.get(`sr:ban:${ip}`);
      return raw ? (JSON.parse(raw) as RedisBanRecord) : null;
    } catch {
      return null;
    }
  }

  public async listBannedIpsFromRedis(): Promise<Array<{ ip: string; record: RedisBanRecord }>> {
    if (!this.isReady() || !this.client) return [];
    try {
      const keys = await this.client.keys('sr:ban:*');
      if (!keys.length) return [];
      const values = await this.client.mget(...keys);
      const out: Array<{ ip: string; record: RedisBanRecord }> = [];
      values.forEach((v, idx) => {
        if (!v) return;
        try {
          out.push({
            ip: keys[idx].replace(/^sr:ban:/, ''),
            record: JSON.parse(v) as RedisBanRecord,
          });
        } catch {
          // ignore
        }
      });
      return out;
    } catch {
      return [];
    }
  }

  public async tryAcquireOrRenewLeaderLock(
    lockKey: string,
    ttlSeconds = 45
  ): Promise<boolean> {
    if (!this.isReady() || !this.client) {
      return process.env.IS_CRON_LEADER !== 'false';
    }
    try {
      const res = await this.client.eval(
        LEADER_LOCK_SCRIPT,
        1,
        lockKey,
        this.instanceId,
        String(ttlSeconds)
      );
      return Number(res) === 1;
    } catch {
      return process.env.IS_CRON_LEADER !== 'false';
    }
  }

  public async close(): Promise<void> {
    try {
      if (this.subscriber) await this.subscriber.quit().catch(() => {});
      if (this.client) await this.client.quit().catch(() => {});
    } catch {
      // ignore
    }
  }
}

export const redisService = new RedisService();
