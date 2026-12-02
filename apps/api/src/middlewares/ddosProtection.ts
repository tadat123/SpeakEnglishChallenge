import type { FastifyRequest, FastifyReply } from 'fastify';
import { redisService } from '../services/redisClient.js';

const SCANNER_PROBE_PATHS = [
  '/.env',
  '/.git',
  '/wp-admin',
  '/wp-login.php',
  '/phpmyadmin',
  '/actuator',
  '/.aws',
  '/config.json',
  '/id_rsa',
  '/eval-stdin.php',
  '/solr',
  '/debug/default/view',
];

// Never allow a default loadtest secret in production
const LOADTEST_SECRET =
  process.env.LOADTEST_SECRET ||
  (process.env.NODE_ENV !== 'production' ? 'speakright-k6-2026' : '');

function isInternalOrPrivateIp(ip: string): boolean {
  if (!ip) return true;
  const clean = ip.trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === 'localhost' ||
    clean === 'unknown' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    clean.startsWith('172.') ||
    clean.startsWith('::ffff:127.') ||
    clean.startsWith('::ffff:10.') ||
    clean.startsWith('::ffff:172.') ||
    clean.startsWith('::ffff:192.168.')
  );
}

export function resolveClientIp(request: FastifyRequest): string {
  const ltSecret = request.headers['x-loadtest-secret'];
  const ltIp = request.headers['x-loadtest-ip'];
  if (LOADTEST_SECRET && ltSecret === LOADTEST_SECRET && typeof ltIp === 'string' && ltIp.trim()) {
    return ltIp.trim();
  }

  const cfIp = request.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }

  const xff = request.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const firstIp = xff.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  const xRealIp = request.headers['x-real-ip'];
  if (typeof xRealIp === 'string' && xRealIp.trim()) {
    return xRealIp.trim();
  }

  return request.ip || 'unknown';
}

class IpThreatManager {
  private bannedIps = new Map<string, { bannedUntil: number; reason: string; strikes: number }>();
  private strikes = new Map<string, { count: number; lastStrike: number }>();
  private burstTracker = new Map<string, { timestamps: number[] }>();

  private readonly BAN_DURATION_MS = 15 * 60 * 1000;
  private readonly STRIKE_THRESHOLD = 12;
  private readonly STRIKE_RESET_WINDOW_MS = 10 * 60 * 1000;
  private readonly BURST_WINDOW_MS = 1000;
  public readonly BURST_MAX_REQUESTS = 350;

  constructor() {
    setInterval(() => {
      this.cleanup();
    }, 5 * 60 * 1000);

    redisService.onIpBanChange((msg) => {
      if (msg.action === 'ban' && msg.record) {
        this.bannedIps.set(msg.ip, msg.record);
      } else if (msg.action === 'unban') {
        this.bannedIps.delete(msg.ip);
        this.strikes.delete(msg.ip);
      }
    });
  }

  public async isBanned(
    ip: string
  ): Promise<{ banned: boolean; remainingSeconds?: number; reason?: string }> {
    if (isInternalOrPrivateIp(ip)) {
      return { banned: false };
    }

    let record = this.bannedIps.get(ip);
    if (!record && redisService.isReady()) {
      const remote = await redisService.getIpBanFromRedis(ip);
      if (remote) {
        record = remote;
        this.bannedIps.set(ip, remote);
      }
    }

    if (!record) return { banned: false };

    const now = Date.now();
    if (now > record.bannedUntil) {
      this.bannedIps.delete(ip);
      this.strikes.delete(ip);
      return { banned: false };
    }

    const remainingSeconds = Math.ceil((record.bannedUntil - now) / 1000);
    return { banned: true, remainingSeconds, reason: record.reason };
  }

  public banIp(ip: string, durationMs = this.BAN_DURATION_MS, reason = 'EXCESSIVE_VIOLATIONS') {
    if (isInternalOrPrivateIp(ip)) return;

    const record = {
      bannedUntil: Date.now() + durationMs,
      reason,
      strikes: this.STRIKE_THRESHOLD,
    };
    this.bannedIps.set(ip, record);
    void redisService.setIpBan(ip, record);
  }

  public async unbanIp(ip: string): Promise<void> {
    this.bannedIps.delete(ip);
    this.strikes.delete(ip);
    await redisService.removeIpBan(ip);
  }

  public recordStrike(ip: string, points = 1, reason = 'SUSPICIOUS_BEHAVIOR') {
    if (isInternalOrPrivateIp(ip)) return;

    const now = Date.now();
    const current = this.strikes.get(ip) || { count: 0, lastStrike: now };

    if (now - current.lastStrike > this.STRIKE_RESET_WINDOW_MS) {
      current.count = 0;
    }

    current.count += points;
    current.lastStrike = now;
    this.strikes.set(ip, current);

    if (current.count >= this.STRIKE_THRESHOLD) {
      this.banIp(
        ip,
        this.BAN_DURATION_MS,
        `Tích lũy ${current.count} điểm vi phạm bảo mật (${reason})`
      );
      return;
    }

    if (redisService.isReady()) {
      void redisService
        .incrementIpStrike(ip, points, this.STRIKE_RESET_WINDOW_MS)
        .then((total) => {
          if (total !== null && total >= this.STRIKE_THRESHOLD) {
            this.banIp(
              ip,
              this.BAN_DURATION_MS,
              `Tích lũy ${total} điểm vi phạm bảo mật (${reason})`
            );
          }
        });
    }
  }

  public checkBurstExceeded(ip: string): boolean {
    if (isInternalOrPrivateIp(ip)) return false;

    const now = Date.now();
    let tracker = this.burstTracker.get(ip);
    if (!tracker) {
      tracker = { timestamps: [] };
      this.burstTracker.set(ip, tracker);
    }

    tracker.timestamps = tracker.timestamps.filter((t) => now - t < this.BURST_WINDOW_MS);
    tracker.timestamps.push(now);

    if (tracker.timestamps.length > this.BURST_MAX_REQUESTS) {
      this.recordStrike(ip, 1, 'BURST_FLOOD_ATTACK');
      return true;
    }

    return false;
  }

  public async getStats() {
    const now = Date.now();
    const merged = new Map(this.bannedIps);

    if (redisService.isReady()) {
      const redisBans = await redisService.listBannedIpsFromRedis();
      for (const item of redisBans) {
        merged.set(item.ip, item.record);
      }
    }

    const activeBans: Array<{ ip: string; remainingSeconds: number; reason: string }> = [];
    for (const [ip, item] of merged.entries()) {
      if (item.bannedUntil > now) {
        activeBans.push({
          ip,
          remainingSeconds: Math.ceil((item.bannedUntil - now) / 1000),
          reason: item.reason,
        });
      }
    }

    return {
      totalBannedCount: activeBans.length,
      bannedIps: activeBans,
    };
  }

  private cleanup() {
    const now = Date.now();
    for (const [ip, item] of this.bannedIps.entries()) {
      if (item.bannedUntil <= now) {
        this.bannedIps.delete(ip);
      }
    }
    for (const [ip, item] of this.strikes.entries()) {
      if (now - item.lastStrike > this.STRIKE_RESET_WINDOW_MS) {
        this.strikes.delete(ip);
      }
    }
    this.burstTracker.clear();
  }
}

export const ipThreatManager = new IpThreatManager();

export async function ddosAndBotProtection(request: FastifyRequest, reply: FastifyReply) {
  const ip = resolveClientIp(request);

  const banStatus = await ipThreatManager.isBanned(ip);
  if (banStatus.banned) {
    reply.header('Retry-After', banStatus.remainingSeconds || 900);
    return reply.status(429).send({
      statusCode: 429,
      error: 'IP_BANNED',
      code: 'DDOS_DEFENSE_JAIL',
      message: `Địa chỉ IP của bạn tạm thời bị khóa do phát hiện hành vi tấn công hoặc lưu lượng bất thường. Vui lòng thử lại sau ${banStatus.remainingSeconds} giây.`,
      reason: banStatus.reason,
    });
  }

  const lowerUrl = request.url.toLowerCase();
  for (const probe of SCANNER_PROBE_PATHS) {
    if (lowerUrl.includes(probe)) {
      ipThreatManager.recordStrike(ip, 4, `SCANNER_PROBE_${probe}`);
      request.log.warn(
        { ip, url: request.url },
        `[DDoS Guard] Đã phát hiện và chặn bot quét lỗ hổng ${probe}`
      );
      return reply.status(403).send({
        statusCode: 403,
        error: 'FORBIDDEN',
        message: 'Yêu cầu bị từ chối do vi phạm quy tắc an toàn bảo mật.',
      });
    }
  }

  if (ipThreatManager.checkBurstExceeded(ip)) {
    request.log.warn({ ip }, `[DDoS Guard] Phát hiện Burst Flood từ IP ${ip}`);
    return reply.status(429).send({
      statusCode: 429,
      error: 'TOO_MANY_REQUESTS',
      code: 'BURST_LIMIT_EXCEEDED',
      message:
        'Tốc độ gửi yêu cầu quá nhanh! Vui lòng giảm tần suất thao tác để tránh nghẽn hệ thống.',
    });
  }
}

export function sanitizePrototypePollution(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    return obj.map(sanitizePrototypePollution);
  }

  const record = obj as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    clean[key] = sanitizePrototypePollution(record[key]);
  }
  return clean;
}
