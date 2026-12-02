import fs from 'fs';
import path from 'path';
import type { Prisma } from '@prisma/client';
import type { DailyChallengeItem } from '@speak-right/shared';
import { redisService } from '../redisClient.js';
import {
  AttemptRecord,
  DatabaseShape,
  PushCampaignRecord,
  PwaPushSubscriptionRecord,
  StoreContext,
  UserRecord,
} from './storeTypes.js';

let legacyPurged = false;
let tableInitialized = false;
let pendingSavePromise: Promise<void> | null = null;

/** Removes any legacy db.json files once on process startup. */
function purgeLegacyJsonFilesOnce(): Record<string, unknown> | null {
  if (legacyPurged) return null;
  legacyPurged = true;

  let legacyParsed: Record<string, unknown> | null = null;
  const dirs = [
    path.resolve(process.cwd(), 'apps', 'api', 'data'),
    path.resolve(process.cwd(), 'data'),
  ];
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const legacyFile = path.join(dir, 'db.json');
      if (fs.existsSync(legacyFile)) {
        try {
          legacyParsed = JSON.parse(fs.readFileSync(legacyFile, 'utf-8'));
        } catch {
          // ignore corrupt legacy json
        }
      }
      for (const name of fs.readdirSync(dir)) {
        if (name === 'db.json' || name.startsWith('db.json.tmp')) {
          try {
            fs.unlinkSync(path.join(dir, name));
            console.log(`[PostgreSQL Migration] Đã xóa vĩnh viễn file cũ: ${name}`);
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return legacyParsed;
}

export async function ensurePostgresAppStateTable(
  prisma: ReturnType<StoreContext['getPrisma']>
): Promise<void> {
  if (!prisma || tableInitialized) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "AppStateStore" (
        "key" TEXT NOT NULL,
        "payload" JSONB NOT NULL,
        "version" BIGINT NOT NULL DEFAULT 1,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "AppStateStore_pkey" PRIMARY KEY ("key")
      );
    `);
    tableInitialized = true;
  } catch (err: any) {
    console.warn('[PostgreSQL] ensurePostgresAppStateTable notice:', err?.message || err);
  }
}

/**
 * Persists lightweight shared configuration (challenges, events, pushConfig, recent notifications, devices)
 * to AppStateStore in PostgreSQL and increments atomic version + broadcasts Pub/Sub invalidation.
 * Active sessions, PWA subscriptions, and push campaigns are stored separately in Redis / relational tables.
 */
export function saveAppStateToPostgres(ctx: StoreContext): Promise<void> {
  const prisma = ctx.getPrisma();
  if (!prisma) {
    ctx.setStateVersion(ctx.getStateVersion() + 1);
    return Promise.resolve();
  }

  const runSave = async () => {
    try {
      await ensurePostgresAppStateTable(prisma);
      const data = ctx.getData();

      const statePayload = {
        challenges: data.challenges,
        challengeTotalDays: data.challengeTotalDays || data.challenges.length || 21,
        events: data.events || [],
        pushConfig: data.pushConfig,
        inAppNotifications: (data.inAppNotifications || []).slice(0, 200),
        devices: (data.devices || []).slice(-5000),
      };

      const jsonStr = JSON.stringify(statePayload);
      const rows = await prisma.$queryRawUnsafe<Array<{ version: string }>>(
        `INSERT INTO "AppStateStore" ("key", "payload", "version", "updatedAt")
         VALUES ('app_state', $1::jsonb, 1, CURRENT_TIMESTAMP)
         ON CONFLICT ("key") DO UPDATE
         SET "payload" = EXCLUDED."payload",
             "version" = "AppStateStore"."version" + 1,
             "updatedAt" = CURRENT_TIMESTAMP
         RETURNING "version"::text AS "version"`,
        jsonStr
      );

      if (rows && rows[0]?.version) {
        const nextVersion = Number(rows[0].version) || ctx.getStateVersion() + 1;
        ctx.setStateVersion(nextVersion);
        redisService.publishStateChanged(nextVersion);
      }
    } catch (err: any) {
      console.error('[PostgreSQL] Lỗi khi lưu AppStateStore:', err?.message || err);
    }
  };

  const nextPromise = (pendingSavePromise || Promise.resolve()).then(runSave, runSave);
  pendingSavePromise = nextPromise;
  return nextPromise;
}

export async function waitForPendingPostgresSave(): Promise<void> {
  if (pendingSavePromise) {
    await pendingSavePromise;
  }
}

async function migrateLegacyRelationalItemsFromAppState(
  prisma: NonNullable<ReturnType<StoreContext['getPrisma']>>,
  rawPayload: Record<string, any>
): Promise<boolean> {
  let migrated = false;

  if (Array.isArray(rawPayload.pwaSubscriptions) && rawPayload.pwaSubscriptions.length > 0) {
    migrated = true;
    try {
      const existingCount = await prisma.pwaPushSubscription.count();
      if (existingCount === 0) {
        const subs = rawPayload.pwaSubscriptions as PwaPushSubscriptionRecord[];
        for (const s of subs) {
          if (!s?.endpoint || !s.userId) continue;
          await prisma.pwaPushSubscription
            .upsert({
              where: { endpoint: s.endpoint },
              update: {},
              create: {
                id: s.id,
                endpoint: s.endpoint,
                p256dh: s.keys?.p256dh || '',
                auth: s.keys?.auth || '',
                userId: s.userId,
                employeeId: s.employeeId || null,
                fullName: s.fullName || null,
                isPwaInstalled: s.isPwaInstalled ?? true,
                userAgent: s.userAgent || null,
                lastNotifiedAt: s.lastNotifiedAt ? new Date(s.lastNotifiedAt) : null,
              },
            })
            .catch(() => {});
        }
      }
    } catch {
      // ignore migration failure
    }
  }

  if (Array.isArray(rawPayload.pushCampaigns) && rawPayload.pushCampaigns.length > 0) {
    migrated = true;
    try {
      const existingCount = await prisma.pushCampaign.count();
      if (existingCount === 0) {
        const camps = rawPayload.pushCampaigns as PushCampaignRecord[];
        for (const c of camps.slice(0, 30)) {
          if (!c?.id) continue;
          await prisma.pushCampaign
            .create({
              data: {
                id: c.id,
                type: c.type,
                title: c.title,
                body: c.body,
                targetUrl: c.targetUrl,
                totalTargets: c.totalTargets || 0,
                sentCount: c.sentCount || 0,
                successCount: c.successCount || 0,
                failedCount: c.failedCount || 0,
                staggerIntervalMs: c.staggerIntervalMs || 1500,
                totalSpreadMs: c.totalSpreadMs || 0,
                status: c.status || 'COMPLETED',
                createdAt: c.createdAt ? new Date(c.createdAt) : new Date(),
                completedAt: c.completedAt ? new Date(c.completedAt) : null,
              },
            })
            .catch(() => {});
        }
      }
    } catch {
      // ignore migration failure
    }
  }

  if (rawPayload.activeSessions) {
    migrated = true;
  }

  return migrated;
}

/** Loads AppStateStore from PostgreSQL on startup or when remote version changes. */
export async function loadAppStateFromPostgres(ctx: StoreContext): Promise<boolean> {
  const prisma = ctx.getPrisma();
  if (!prisma) return false;

  try {
    await ensurePostgresAppStateTable(prisma);
    const rows = await prisma.$queryRawUnsafe<Array<{ payload: any; version: string }>>(
      `SELECT "payload", "version"::text AS "version" FROM "AppStateStore" WHERE "key" = 'app_state' LIMIT 1`
    );

    const legacyData = purgeLegacyJsonFilesOnce();

    if (!rows || rows.length === 0 || !rows[0].payload) {
      if (legacyData) {
        const data = ctx.getData();
        if (Array.isArray(legacyData.challenges) && legacyData.challenges.length > 0) {
          data.challenges = legacyData.challenges as DailyChallengeItem[];
          data.challengeTotalDays =
            typeof legacyData.challengeTotalDays === 'number'
              ? legacyData.challengeTotalDays
              : legacyData.challenges.length;
        }
        if (Array.isArray(legacyData.events) && legacyData.events.length > 0) {
          data.events = legacyData.events as DatabaseShape['events'];
        }
        if (legacyData.pushConfig) {
          data.pushConfig = legacyData.pushConfig as DatabaseShape['pushConfig'];
        }
      }
      await saveAppStateToPostgres(ctx);
      return true;
    }

    const remoteVersion = Number(rows[0].version) || 1;
    const rawPayload =
      typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload;

    const data = ctx.getData();
    if (Array.isArray(rawPayload.challenges) && rawPayload.challenges.length > 0) {
      data.challenges = rawPayload.challenges;
      data.challengeTotalDays =
        typeof rawPayload.challengeTotalDays === 'number'
          ? rawPayload.challengeTotalDays
          : rawPayload.challenges.length;
    }
    if (Array.isArray(rawPayload.events) && rawPayload.events.length > 0) {
      data.events = rawPayload.events;
    }
    if (rawPayload.pushConfig) {
      data.pushConfig = rawPayload.pushConfig;
    }
    if (Array.isArray(rawPayload.inAppNotifications)) {
      const notifs = rawPayload.inAppNotifications;
      data.inAppNotifications = notifs;
      if (notifs.length > 0 && notifs[0]?.deliveredAt) {
        ctx.setLastNotificationTimestamp(new Date(notifs[0].deliveredAt).getTime());
      }
    }
    if (Array.isArray(rawPayload.devices)) {
      data.devices = rawPayload.devices;
    }

    const hadLegacyBlobFields = await migrateLegacyRelationalItemsFromAppState(prisma, rawPayload);

    ctx.ensurePushState(data);
    ctx.setStateVersion(remoteVersion);

    if (hadLegacyBlobFields) {
      await saveAppStateToPostgres(ctx);
    }

    return true;
  } catch (err: any) {
    console.warn('[PostgreSQL] loadAppStateFromPostgres notice:', err?.message || err);
    return false;
  }
}

/** Lightweight version check (~0.2ms) for fallback sync when Redis Pub/Sub is unavailable. */
export async function checkAndReloadAppStateFromPostgres(ctx: StoreContext): Promise<void> {
  const prisma = ctx.getPrisma();
  if (!prisma) return;
  try {
    await ensurePostgresAppStateTable(prisma);
    const rows = await prisma.$queryRawUnsafe<Array<{ version: string }>>(
      `SELECT "version"::text AS "version" FROM "AppStateStore" WHERE "key" = 'app_state' LIMIT 1`
    );
    if (rows && rows[0]?.version) {
      const remoteVersion = Number(rows[0].version) || 0;
      if (remoteVersion !== ctx.getStateVersion()) {
        await loadAppStateFromPostgres(ctx);
      }
    }
  } catch {
    // Ignore transient query errors
  }
}

export async function syncUserCreateToPostgres(
  prisma: ReturnType<StoreContext['getPrisma']>,
  user: UserRecord
): Promise<void> {
  if (!prisma) return;
  try {
    await prisma.user.upsert({
      where: { employeeId: user.employeeId },
      update: {
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || null,
        department: user.department || null,
        avatarUrl: user.avatarUrl || null,
        passwordHash: user.passwordHash,
        role: user.role,
        totalScore: user.totalScore,
        totalTimeMs: user.totalTimeMs,
        completedDays: user.completedDays,
      },
      create: {
        id: user.id,
        employeeId: user.employeeId,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || null,
        department: user.department || null,
        avatarUrl: user.avatarUrl || null,
        passwordHash: user.passwordHash,
        role: user.role,
        totalScore: user.totalScore,
        totalTimeMs: user.totalTimeMs,
        completedDays: user.completedDays,
      },
    });
  } catch (err: any) {
    console.error('[DB Error] Không thể lưu user vào PostgreSQL:', err?.message || err);
  }
}

export async function recordAttemptInPostgres(
  prisma: NonNullable<ReturnType<StoreContext['getPrisma']>>,
  user: UserRecord | undefined,
  challengeItem: DailyChallengeItem | undefined,
  attempt: AttemptRecord
): Promise<{ isFirstOfficialAttempt: boolean }> {
  const pgChallenge = await prisma.dailyChallenge.upsert({
    where: { dayNumber: attempt.dayNumber },
    update: {
      title: challengeItem?.title || `Day ${attempt.dayNumber}`,
      unlockDate: new Date(challengeItem?.unlockDate || Date.now()),
      isPublished: Boolean(challengeItem?.isPublished ?? true),
    },
    create: {
      dayNumber: attempt.dayNumber,
      title: challengeItem?.title || `Day ${attempt.dayNumber}`,
      unlockDate: new Date(challengeItem?.unlockDate || Date.now()),
      isPublished: Boolean(challengeItem?.isPublished ?? true),
    },
  });

  const existing = await prisma.challengeAttempt.findUnique({
    where: {
      userId_challengeId: { userId: attempt.userId, challengeId: pgChallenge.id },
    },
    select: { id: true },
  });

  if (existing) {
    return { isFirstOfficialAttempt: false };
  }

  await prisma.$transaction(async (tx) => {
    if (user) {
      await tx.user.upsert({
        where: { employeeId: user.employeeId },
        update: {},
        create: {
          id: user.id,
          employeeId: user.employeeId,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone || null,
          department: user.department || null,
          avatarUrl: user.avatarUrl || null,
          passwordHash: user.passwordHash,
          role: user.role,
        },
      });
    }

    await tx.challengeAttempt.create({
      data: {
        id: attempt.id,
        userId: attempt.userId,
        challengeId: pgChallenge.id,
        score: attempt.score,
        correctCount: attempt.correctCount,
        wrongCount: attempt.wrongCount,
        timeSpentMs: attempt.timeSpentMs,
        answersDetail: attempt.answersDetail as Prisma.InputJsonValue,
        startedAt: new Date(attempt.startedAt),
        completedAt: new Date(attempt.completedAt),
      },
    });

    const agg = await tx.challengeAttempt.aggregate({
      where: { userId: attempt.userId },
      _sum: { score: true, timeSpentMs: true },
      _count: { _all: true },
    });

    await tx.user.update({
      where: { id: attempt.userId },
      data: {
        totalScore: agg._sum.score ?? 0,
        totalTimeMs: agg._sum.timeSpentMs ?? 0,
        completedDays: agg._count._all ?? 0,
      },
    });
  });

  return { isFirstOfficialAttempt: true };
}

export function syncChallengeDaysToPostgresAsync(
  ctx: StoreContext,
  daysAffected: number[],
  replaceQuestions = true
): void {
  const prisma = ctx.getPrisma();
  if (!prisma || daysAffected.length === 0) return;

  void (async () => {
    try {
      const data = ctx.getData();
      for (const dayNum of daysAffected) {
        const ch = data.challenges.find((c) => c.dayNumber === dayNum);
        if (!ch) continue;
        const pChallenge = await prisma.dailyChallenge.upsert({
          where: { dayNumber: ch.dayNumber },
          update: {
            title: ch.title,
            unlockDate: new Date(ch.unlockDate),
            isPublished: ch.isPublished,
          },
          create: {
            dayNumber: ch.dayNumber,
            title: ch.title,
            unlockDate: new Date(ch.unlockDate),
            isPublished: ch.isPublished,
          },
        });
        if (replaceQuestions) {
          await prisma.question.deleteMany({ where: { challengeId: pChallenge.id } });
          if (ch.questions.length > 0) {
            await prisma.question.createMany({
              data: ch.questions.map((q) => ({
                challengeId: pChallenge.id,
                orderIndex: q.orderIndex,
                promptText: q.promptText,
                targetWord: q.targetWord,
                promptAudioUrl: q.promptAudioUrl,
                options: q.options as unknown as Prisma.InputJsonValue,
                correctOptionId: q.correctOptionId,
                explanation: q.explanation,
                points: q.points,
              })),
            });
          }
        }
      }
    } catch (err: any) {
      console.warn('[Prisma Sync Questions] notice:', err?.message || err);
    }
  })();
}
