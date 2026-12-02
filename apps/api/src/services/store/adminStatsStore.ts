import bcrypt from 'bcryptjs';
import {
  StoreContext,
  calcChallengeMaxPoints,
  computeCompositeLeaderboardScore,
} from './storeTypes.js';
import {
  getChallengeEventState,
  getTodayChallenge,
  isDayPassedDeadline,
  isDayUnlocked,
  isResultsRevealed,
} from './challengeStore.js';
import { getUserDevices } from './pushEventStore.js';
import { redisService } from '../redisClient.js';

export interface LeaderboardEntry {
  rank: number;
  id: string;
  employeeId: string;
  fullName: string;
  avatarUrl: string;
  totalScore: number;
  totalTimeMs: number;
  completedDays: number;
}

let lbCacheRevealed: { ts: number; list: LeaderboardEntry[] } | null = null;
let lbCacheUnrevealed: { ts: number; list: LeaderboardEntry[] } | null = null;
const LB_L1_CACHE_TTL_MS = 1500;

export function invalidateLocalLeaderboardCache(): void {
  lbCacheRevealed = null;
  lbCacheUnrevealed = null;
}

export async function invalidateLeaderboardCache(): Promise<void> {
  invalidateLocalLeaderboardCache();
  await redisService.invalidateLeaderboardCache();
}

export async function getLeaderboard(
  ctx: StoreContext,
  includeUnrevealed = false
): Promise<LeaderboardEntry[]> {
  const now = Date.now();
  const l1 = includeUnrevealed ? lbCacheUnrevealed : lbCacheRevealed;
  if (l1 && now - l1.ts < LB_L1_CACHE_TTL_MS) {
    return l1.list;
  }

  const l2 = await redisService.getCachedLeaderboard<LeaderboardEntry>(includeUnrevealed);
  if (l2) {
    if (includeUnrevealed) lbCacheUnrevealed = { ts: now, list: l2 };
    else lbCacheRevealed = { ts: now, list: l2 };
    return l2;
  }

  const data = ctx.getData();
  const prisma = ctx.getPrisma();

  let result: LeaderboardEntry[] = [];

  if (prisma) {
    try {
      const users = await prisma.user.findMany({
        where: { role: 'USER' },
        select: {
          id: true,
          employeeId: true,
          fullName: true,
          avatarUrl: true,
          totalScore: true,
          totalTimeMs: true,
          completedDays: true,
        },
      });

      const revealedStatsByUser = new Map<
        string,
        { score: number; timeMs: number; completed: number }
      >();

      if (!includeUnrevealed) {
        const revealedDayNumbers = data.challenges
          .filter((c) => isResultsRevealed(c))
          .map((c) => c.dayNumber);

        if (revealedDayNumbers.length > 0) {
          const dbDays = await prisma.dailyChallenge.findMany({
            where: { dayNumber: { in: revealedDayNumbers } },
            select: { id: true },
          });
          const revealedChallengeIds = dbDays.map((d) => d.id);
          if (revealedChallengeIds.length > 0) {
            const grouped = await prisma.challengeAttempt.groupBy({
              by: ['userId'],
              where: { challengeId: { in: revealedChallengeIds } },
              _sum: { score: true, timeSpentMs: true },
              _count: { _all: true },
            });
            for (const row of grouped) {
              revealedStatsByUser.set(row.userId, {
                score: row._sum.score ?? 0,
                timeMs: row._sum.timeSpentMs ?? 0,
                completed: row._count._all ?? 0,
              });
            }
          }
        }
      }

      const scored = users.map((u) => {
        if (includeUnrevealed) {
          return {
            user: u,
            score: u.totalScore,
            timeMs: u.totalTimeMs,
            completedDays: u.completedDays,
            composite: computeCompositeLeaderboardScore(u.totalScore, u.totalTimeMs),
          };
        }
        const st = revealedStatsByUser.get(u.id);
        const s = st?.score ?? 0;
        const t = st?.timeMs ?? 0;
        return {
          user: u,
          score: s,
          timeMs: t,
          completedDays: st?.completed ?? 0,
          composite: computeCompositeLeaderboardScore(s, t),
        };
      });

      scored.sort((a, b) => b.composite - a.composite);
      result = scored.map((item, idx) => ({
        rank: idx + 1,
        id: item.user.id,
        employeeId: item.user.employeeId,
        fullName: item.user.fullName,
        avatarUrl: item.user.avatarUrl || '',
        totalScore: item.score,
        totalTimeMs: item.timeMs,
        completedDays: item.completedDays,
      }));
    } catch (err: any) {
      console.warn('[Leaderboard SQL fallback notice]:', err?.message || err);
    }
  }

  if (!prisma || result.length === 0) {
    const revealedDayMap = new Map<number, boolean>();
    for (const c of data.challenges) {
      revealedDayMap.set(c.dayNumber, isResultsRevealed(c));
    }

    const revealedStatsByUser = new Map<
      string,
      { score: number; timeMs: number; completed: number }
    >();
    if (!includeUnrevealed) {
      for (const a of data.attempts) {
        if (revealedDayMap.get(a.dayNumber)) {
          let st = revealedStatsByUser.get(a.userId);
          if (!st) {
            st = { score: 0, timeMs: 0, completed: 0 };
            revealedStatsByUser.set(a.userId, st);
          }
          st.score += a.score;
          st.timeMs += a.timeSpentMs;
          st.completed += 1;
        }
      }
    }

    const eligibleUsers = data.users.filter((u) => u.role !== 'ADMIN');
    const userScores = eligibleUsers.map((u) => {
      if (includeUnrevealed) {
        return {
          user: u,
          score: u.totalScore,
          timeMs: u.totalTimeMs,
          completedDays: u.completedDays,
          composite: computeCompositeLeaderboardScore(u.totalScore, u.totalTimeMs),
        };
      }
      const st = revealedStatsByUser.get(u.id);
      const revealedScore = st ? st.score : 0;
      const revealedTimeMs = st ? st.timeMs : 0;
      const revealedCompleted = st ? st.completed : 0;
      return {
        user: u,
        score: revealedScore,
        timeMs: revealedTimeMs,
        completedDays: revealedCompleted,
        composite: computeCompositeLeaderboardScore(revealedScore, revealedTimeMs),
      };
    });

    userScores.sort((a, b) => b.composite - a.composite);
    result = userScores.map((item, idx) => ({
      rank: idx + 1,
      id: item.user.id,
      employeeId: item.user.employeeId,
      fullName: item.user.fullName,
      avatarUrl: item.user.avatarUrl,
      totalScore: item.score,
      totalTimeMs: item.timeMs,
      completedDays: item.completedDays,
    }));
  }

  if (includeUnrevealed) lbCacheUnrevealed = { ts: now, list: result };
  else lbCacheRevealed = { ts: now, list: result };

  void redisService.setCachedLeaderboard(includeUnrevealed, result);
  return result;
}

export async function getDashboardStats(ctx: StoreContext, dayFilter?: number) {
  const data = ctx.getData();
  const prisma = ctx.getPrisma();
  const challenges = data.challenges;
  const todayChallenge = getTodayChallenge(ctx) || challenges[0];

  let totalUsers = 0;
  let completedUsersCount = 0;
  let totalScoreSum = 0;
  let totalAttempts = 0;

  const attemptsByDay = new Map<
    number,
    Array<{ userId: string; score: number; timeSpentMs: number }>
  >();

  if (prisma) {
    const [userCount, completedCount, scoreAgg, dbChallenges, slimAttempts] = await Promise.all([
      prisma.user.count({ where: { role: 'USER' } }),
      prisma.user.count({ where: { role: 'USER', completedDays: { gte: 1 } } }),
      prisma.user.aggregate({
        where: { role: 'USER' },
        _sum: { totalScore: true },
      }),
      prisma.dailyChallenge.findMany({ select: { id: true, dayNumber: true } }),
      prisma.challengeAttempt.findMany({
        select: { challengeId: true, userId: true, score: true, timeSpentMs: true },
      }),
    ]);

    totalUsers = userCount;
    completedUsersCount = completedCount;
    totalScoreSum = scoreAgg._sum.totalScore ?? 0;
    totalAttempts = slimAttempts.length;

    const idToDay = new Map<number, number>(dbChallenges.map((d) => [d.id, d.dayNumber]));
    for (const a of slimAttempts) {
      const dayNum = idToDay.get(a.challengeId) ?? a.challengeId;
      let list = attemptsByDay.get(dayNum);
      if (!list) {
        list = [];
        attemptsByDay.set(dayNum, list);
      }
      list.push(a);
    }
  } else {
    const usersList = data.users.filter((u) => u.role === 'USER');
    totalUsers = usersList.length || data.users.length;
    completedUsersCount = usersList.filter((u) => u.completedDays >= 1).length;
    totalScoreSum = usersList.reduce((acc, u) => acc + (u.totalScore || 0), 0);
    totalAttempts = data.attempts.length;
    for (const a of data.attempts) {
      let list = attemptsByDay.get(a.dayNumber);
      if (!list) {
        list = [];
        attemptsByDay.set(a.dayNumber, list);
      }
      list.push({ userId: a.userId, score: a.score, timeSpentMs: a.timeSpentMs });
    }
  }

  const overallCompletionRate =
    totalUsers > 0 ? Math.round((completedUsersCount / totalUsers) * 100) : 0;
  const avgScore = totalUsers > 0 ? Math.round(totalScoreSum / totalUsers) : 0;

  const allDaysStats = challenges.map((c) => {
    const attemptsForDay = attemptsByDay.get(c.dayNumber) || [];
    const participantsCount = new Set(attemptsForDay.map((a) => a.userId)).size;
    const completionRate =
      totalUsers > 0 ? Math.round((participantsCount / totalUsers) * 100) : 0;

    const maxPoints = calcChallengeMaxPoints(c.questions);
    const totalScore = attemptsForDay.reduce((acc, a) => acc + a.score, 0);
    const averageScore =
      attemptsForDay.length > 0 ? Math.round(totalScore / attemptsForDay.length) : 0;
    const passCount = attemptsForDay.filter((a) =>
      maxPoints > 0 ? a.score / maxPoints >= 0.6 : false
    ).length;
    const perfectCount = attemptsForDay.filter((a) =>
      maxPoints > 0 ? a.score >= maxPoints : false
    ).length;
    const totalTime = attemptsForDay.reduce((acc, a) => acc + (a.timeSpentMs || 0), 0);
    const averageTimeSec =
      attemptsForDay.length > 0 ? Math.round(totalTime / attemptsForDay.length / 1000) : 0;

    return {
      dayNumber: c.dayNumber,
      title: c.title,
      dateLabel: c.dateLabel,
      maxPoints,
      isUnlocked: isDayUnlocked(ctx, c),
      isEnded: isDayPassedDeadline(c),
      participantsCount,
      completionRate,
      averageScore,
      passCount,
      perfectCount,
      averageTimeSec,
    };
  });

  const targetDayNumber = dayFilter || todayChallenge?.dayNumber || 1;
  const selectedDayStat =
    allDaysStats.find((d) => d.dayNumber === targetDayNumber) || allDaysStats[0];

  return {
    totalUsers,
    completedUsersCount,
    overallCompletionRate,
    avgScore,
    totalAttempts,
    eventState: getChallengeEventState(ctx),
    todayChallenge: {
      dayNumber: todayChallenge?.dayNumber || 1,
      title: todayChallenge?.title || 'Day 1',
      dateLabel: todayChallenge?.dateLabel || '',
    },
    selectedDayStat,
    allDaysStats,
  };
}

export async function getAdminUsers(
  ctx: StoreContext,
  search = '',
  page = 1,
  limit = 200
) {
  const prisma = ctx.getPrisma();
  const cleanSearch = search.trim();
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(500, Math.max(1, limit));

  if (prisma) {
    const whereClause = cleanSearch
      ? {
          OR: [
            { employeeId: { contains: cleanSearch, mode: 'insensitive' as const } },
            { fullName: { contains: cleanSearch, mode: 'insensitive' as const } },
            { email: { contains: cleanSearch, mode: 'insensitive' as const } },
          ],
        }
      : undefined;

    const [total, dbUsers] = await Promise.all([
      prisma.user.count({ where: whereClause }),
      prisma.user.findMany({
        where: whereClause,
        orderBy: [{ totalScore: 'desc' }, { completedDays: 'desc' }, { totalTimeMs: 'asc' }],
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        select: {
          id: true,
          employeeId: true,
          fullName: true,
          email: true,
          phone: true,
          avatarUrl: true,
          role: true,
          totalScore: true,
          completedDays: true,
          createdAt: true,
        },
      }),
    ]);

    const userIds = dbUsers.map((u) => u.id);
    const attemptMetaByUser = new Map<string, { count: number; lastCompletedAt?: Date }>();
    if (userIds.length > 0) {
      const grouped = await prisma.challengeAttempt.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds } },
        _count: { _all: true },
        _max: { completedAt: true },
      });
      for (const row of grouped) {
        attemptMetaByUser.set(row.userId, {
          count: row._count._all,
          lastCompletedAt: row._max.completedAt ?? undefined,
        });
      }
    }

    const offset = (safePage - 1) * safeLimit;
    const users = dbUsers.map((u, idx) => {
      const meta = attemptMetaByUser.get(u.id);
      const devices = getUserDevices(ctx, u.id);
      return {
        id: u.id,
        employeeId: u.employeeId,
        fullName: u.fullName,
        email: u.email,
        phone: u.phone || '',
        avatarUrl: u.avatarUrl || '',
        role: u.role,
        totalScore: u.totalScore,
        practiceScore: u.totalScore,
        completedDays: u.completedDays,
        attemptsCount: meta?.count ?? 0,
        createdAt: u.createdAt.toISOString(),
        lastActiveAt: (meta?.lastCompletedAt || u.createdAt).toISOString(),
        deviceCount: devices.length,
        primaryDevice: devices[0]?.deviceName || 'Thiết bị di động',
        rank: offset + idx + 1,
      };
    });

    return { users, total, page: safePage, limit: safeLimit };
  }

  const data = ctx.getData();
  const attemptsByUser = new Map<string, typeof data.attempts>();
  for (const a of data.attempts) {
    let arr = attemptsByUser.get(a.userId);
    if (!arr) {
      arr = [];
      attemptsByUser.set(a.userId, arr);
    }
    arr.push(a);
  }

  let users = data.users.map((u) => {
    const userAttempts = attemptsByUser.get(u.id) || [];
    const lastAttempt = [...userAttempts].sort(
      (a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime()
    )[0];
    const devices = getUserDevices(ctx, u.id);

    const attemptsScoreSum = userAttempts.reduce((acc, a) => acc + (Number(a.score) || 0), 0);
    const attemptsPracticeScoreSum = userAttempts.reduce(
      (acc, a) => acc + (Number(a.practiceScore ?? a.score) || 0),
      0
    );
    const attemptsCompletedDays = new Set(userAttempts.map((a) => a.dayNumber)).size;

    return {
      id: u.id,
      employeeId: u.employeeId,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      avatarUrl: u.avatarUrl,
      role: u.role,
      totalScore:
        userAttempts.length > 0 ? Math.max(u.totalScore || 0, attemptsScoreSum) : u.totalScore || 0,
      practiceScore: attemptsPracticeScoreSum,
      completedDays:
        userAttempts.length > 0
          ? Math.max(u.completedDays || 0, attemptsCompletedDays)
          : u.completedDays || 0,
      attemptsCount: userAttempts.length,
      createdAt: u.createdAt,
      lastActiveAt: lastAttempt?.completedAt || u.createdAt,
      deviceCount: devices.length,
      primaryDevice: devices[0]?.deviceName || 'Thiết bị di động',
    };
  });

  if (cleanSearch) {
    const q = cleanSearch.toLowerCase();
    users = users.filter(
      (u) =>
        u.employeeId.includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }

  users.sort((a, b) => b.totalScore - a.totalScore || b.completedDays - a.completedDays);
  const total = users.length;
  const paged = users
    .slice((safePage - 1) * safeLimit, safePage * safeLimit)
    .map((u, idx) => ({ ...u, rank: (safePage - 1) * safeLimit + idx + 1 }));

  return { users: paged, total, page: safePage, limit: safeLimit };
}

export async function getAdminUserDetails(ctx: StoreContext, userId: string) {
  const data = ctx.getData();
  const prisma = ctx.getPrisma();
  const challengeByDay = new Map(data.challenges.map((c) => [c.dayNumber, c]));
  const devices = getUserDevices(ctx, userId);

  if (prisma) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return null;

    const dbAttempts = await prisma.challengeAttempt.findMany({
      where: { userId },
      include: { challenge: { select: { dayNumber: true } } },
    });

    const attempts = dbAttempts
      .map((a) => {
        const dayNumber = a.challenge?.dayNumber ?? a.challengeId;
        const challenge = challengeByDay.get(dayNumber);
        const meta = (a.answersDetail as Record<string, any>)?._meta;
        const q11Pronunciation = (a.answersDetail as Record<string, any>)?._q11 || null;
        return {
          id: a.id,
          userId: a.userId,
          challengeId: a.challengeId,
          dayNumber,
          score: a.score,
          practiceScore: meta?.practiceScore ?? meta?.rawScore ?? a.score,
          isExpired: Boolean(meta?.isExpired),
          correctCount: a.correctCount,
          wrongCount: a.wrongCount,
          timeSpentMs: a.timeSpentMs,
          answersDetail: (a.answersDetail as Record<string, any>) || {},
          q11Pronunciation,
          startedAt: a.startedAt.toISOString(),
          completedAt: a.completedAt.toISOString(),
          dayTitle: challenge?.title || `Bài thi ngày ${dayNumber}`,
          totalPoints: challenge ? calcChallengeMaxPoints(challenge.questions) : 100,
        };
      })
      .sort((a, b) => a.dayNumber - b.dayNumber);

    const practiceScoreSum = attempts.reduce(
      (acc, a) => acc + (Number(a.practiceScore ?? a.score) || 0),
      0
    );

    return {
      user: {
        id: user.id,
        employeeId: user.employeeId,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        totalScore: user.totalScore,
        practiceScore: practiceScoreSum,
        completedDays: user.completedDays,
        createdAt: user.createdAt.toISOString(),
      },
      attempts,
      devices,
    };
  }

  const user = data.users.find((u) => u.id === userId);
  if (!user) return null;

  const attempts = data.attempts
    .filter((a) => a.userId === userId)
    .sort((a, b) => a.dayNumber - b.dayNumber)
    .map((a) => {
      const challenge = challengeByDay.get(a.dayNumber);
      const q11Pronunciation = (a.answersDetail as Record<string, any>)?._q11 || null;
      return {
        ...a,
        q11Pronunciation,
        dayTitle: challenge?.title || `Bài thi ngày ${a.dayNumber}`,
        totalPoints: challenge ? calcChallengeMaxPoints(challenge.questions) : 100,
      };
    });

  const attemptsScoreSum = attempts.reduce((acc, a) => acc + (Number(a.score) || 0), 0);
  const attemptsPracticeScoreSum = attempts.reduce(
    (acc, a) => acc + (Number(a.practiceScore ?? a.score) || 0),
    0
  );
  const attemptsCompletedDays = new Set(attempts.map((a) => a.dayNumber)).size;

  return {
    user: {
      id: user.id,
      employeeId: user.employeeId,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      totalScore:
        attempts.length > 0 ? Math.max(user.totalScore || 0, attemptsScoreSum) : user.totalScore || 0,
      practiceScore: attemptsPracticeScoreSum,
      completedDays:
        attempts.length > 0
          ? Math.max(user.completedDays || 0, attemptsCompletedDays)
          : user.completedDays || 0,
      createdAt: user.createdAt,
    },
    attempts,
    devices,
  };
}

export async function deleteUserRecord(ctx: StoreContext, userId: string): Promise<boolean> {
  const data = ctx.getData();
  const prisma = ctx.getPrisma();

  if (prisma) {
    try {
      const target = await prisma.user.findFirst({
        where: { OR: [{ id: userId }, { employeeId: userId }] },
        select: { id: true, employeeId: true },
      });
      if (!target) return false;
      await prisma.challengeAttempt.deleteMany({ where: { userId: target.id } });
      await prisma.pwaPushSubscription.deleteMany({ where: { userId: target.id } });
      await prisma.user.delete({ where: { id: target.id } });
      data.users = data.users.filter((u) => u.id !== target.id);
      data.attempts = data.attempts.filter((a) => a.userId !== target.id);
      await invalidateLeaderboardCache();
      console.log(`[DB] Đã xóa user ${target.employeeId} khỏi PostgreSQL!`);
      return true;
    } catch (err: any) {
      console.error('[DB Error] Không thể xóa user trong PostgreSQL:', err?.message || err);
      return false;
    }
  }

  const idx = data.users.findIndex((u) => u.id === userId || u.employeeId === userId);
  if (idx === -1) return false;
  const removed = data.users.splice(idx, 1)[0];
  data.attempts = data.attempts.filter((a) => a.userId !== removed.id);
  await invalidateLeaderboardCache();
  ctx.save();
  return true;
}

export async function adminResetUserPassword(
  ctx: StoreContext,
  userId: string,
  newPassPlain: string
): Promise<boolean> {
  const hash = await bcrypt.hash(newPassPlain, 10);
  const prisma = ctx.getPrisma();

  if (prisma) {
    try {
      const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, employeeId: true } });
      if (!target) return false;
      await prisma.user.update({ where: { id: target.id }, data: { passwordHash: hash } });
      const mem = ctx.getData().users.find((u) => u.id === userId);
      if (mem) mem.passwordHash = hash;
      console.log(`[DB] Đã đổi mật khẩu cho user ${target.employeeId} trong PostgreSQL!`);
      return true;
    } catch (err: any) {
      console.error('[DB Error] Không thể update password user trong PostgreSQL:', err?.message || err);
      return false;
    }
  }

  const freshUser = ctx.getData().users.find((u) => u.id === userId);
  if (!freshUser) return false;
  freshUser.passwordHash = hash;
  ctx.save();
  return true;
}

export async function adminResetUserProgress(
  ctx: StoreContext,
  userId: string
): Promise<boolean> {
  const data = ctx.getData();
  const prisma = ctx.getPrisma();

  if (prisma) {
    try {
      const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, employeeId: true } });
      if (!target) return false;
      await prisma.$transaction([
        prisma.challengeAttempt.deleteMany({ where: { userId: target.id } }),
        prisma.user.update({
          where: { id: target.id },
          data: { totalScore: 0, totalTimeMs: 0, completedDays: 0 },
        }),
      ]);
      const memUser = data.users.find((u) => u.id === userId);
      if (memUser) {
        memUser.totalScore = 0;
        memUser.totalTimeMs = 0;
        memUser.completedDays = 0;
      }
      data.attempts = data.attempts.filter((a) => a.userId !== userId);
      await invalidateLeaderboardCache();
      console.log(`[DB] Đã reset tiến độ cho user ${target.employeeId} trong PostgreSQL!`);
      return true;
    } catch (err: any) {
      console.error('[DB Error] Không thể reset progress user trong PostgreSQL:', err?.message || err);
      return false;
    }
  }

  const user = data.users.find((u) => u.id === userId);
  if (!user) return false;
  user.totalScore = 0;
  user.totalTimeMs = 0;
  user.completedDays = 0;
  data.attempts = data.attempts.filter((a) => a.userId !== user.id);
  await invalidateLeaderboardCache();
  ctx.save();
  return true;
}
