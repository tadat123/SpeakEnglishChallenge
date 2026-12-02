import crypto from 'crypto';
import type { DailyChallengeItem } from '@speak-right/shared';
import {
  ALLOWED_NOTIFICATION_TYPES,
  DEFAULT_POPUP_EVENTS,
  EventPopupItem,
  InAppNotificationRecord,
  PushCampaignLogEntry,
  PushCampaignRecord,
  PushStaggerConfig,
  PwaPushSubscriptionRecord,
  StoreContext,
  UserDeviceRecord,
  UserRecord,
  parseDeviceFromUserAgent,
} from './storeTypes.js';
import { isDayUnlocked } from './challengeStore.js';

const campaignLogsMap = new Map<string, PushCampaignLogEntry[]>();

export function getPushConfig(ctx: StoreContext): PushStaggerConfig {
  const data = ctx.getData();
  if (!data.pushConfig) ctx.ensurePushState(data);
  return data.pushConfig!;
}

export async function updatePushConfig(
  ctx: StoreContext,
  patch: Partial<PushStaggerConfig>
): Promise<PushStaggerConfig> {
  const data = ctx.getData();
  const current = getPushConfig(ctx);
  data.pushConfig = { ...current, ...patch };
  await ctx.saveAndWait();
  return data.pushConfig;
}

export async function getPwaSubscriptions(
  ctx: StoreContext,
  onlyInstalledPwa = true
): Promise<PwaPushSubscriptionRecord[]> {
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      const rows = await prisma.pwaPushSubscription.findMany({
        where: {
          userId: { not: null },
          endpoint: { not: { contains: 'speakright.local' } },
          ...(onlyInstalledPwa ? { isPwaInstalled: true } : {}),
        },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((r) => ({
        id: r.id,
        endpoint: r.endpoint,
        keys: { p256dh: r.p256dh, auth: r.auth },
        userId: r.userId,
        employeeId: r.employeeId,
        fullName: r.fullName,
        isPwaInstalled: r.isPwaInstalled,
        isSimulated: false,
        userAgent: r.userAgent || 'PWA Client',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        lastNotifiedAt: r.lastNotifiedAt ? r.lastNotifiedAt.toISOString() : null,
      }));
    } catch (err: any) {
      console.warn('[PWA Sub Read Warning]:', err?.message || err);
    }
  }
  const list = (ctx.getData().pwaSubscriptions || []).filter(
    (s) => Boolean(s.userId) && !s.endpoint.includes('speakright.local')
  );
  return onlyInstalledPwa ? list.filter((s) => s.isPwaInstalled) : list;
}

export async function upsertPwaSubscription(
  ctx: StoreContext,
  input: {
    endpoint: string;
    keys?: { p256dh?: string; auth?: string };
    userId?: string | null;
    deviceId?: string | null;
    employeeId?: string | null;
    fullName?: string | null;
    isPwaInstalled?: boolean;
    userAgent?: string;
  }
): Promise<PwaPushSubscriptionRecord> {
  const data = ctx.getData();
  const prisma = ctx.getPrisma();
  const nowIso = new Date().toISOString();

  if (prisma) {
    let resolvedEmployeeId = input.employeeId || null;
    let resolvedFullName = input.fullName || null;
    if (input.userId && (!resolvedEmployeeId || !resolvedFullName)) {
      const u = await prisma.user.findUnique({
        where: { id: input.userId },
        select: { employeeId: true, fullName: true },
      });
      resolvedEmployeeId = resolvedEmployeeId || u?.employeeId || null;
      resolvedFullName = resolvedFullName || u?.fullName || null;
    }

    const row = await prisma.pwaPushSubscription.upsert({
      where: { endpoint: input.endpoint },
      update: {
        ...(input.keys?.p256dh ? { p256dh: input.keys.p256dh } : {}),
        ...(input.keys?.auth ? { auth: input.keys.auth } : {}),
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        employeeId: resolvedEmployeeId,
        fullName: resolvedFullName,
        isPwaInstalled: input.isPwaInstalled ?? true,
        ...(input.userAgent ? { userAgent: input.userAgent } : {}),
      },
      create: {
        id: `pwa-${crypto.randomUUID().slice(0, 8)}`,
        endpoint: input.endpoint,
        p256dh: input.keys?.p256dh || '',
        auth: input.keys?.auth || '',
        userId: input.userId || null,
        employeeId: resolvedEmployeeId,
        fullName: resolvedFullName,
        isPwaInstalled: input.isPwaInstalled ?? true,
        userAgent: input.userAgent || 'PWA Client',
      },
    });

    if (input.userId) {
      await prisma.pwaPushSubscription
        .deleteMany({
          where: {
            userId: input.userId,
            endpoint: { contains: 'speakright.local' },
          },
        })
        .catch(() => {});
    }

    return {
      id: row.id,
      endpoint: row.endpoint,
      keys: { p256dh: row.p256dh, auth: row.auth },
      userId: row.userId,
      deviceId: input.deviceId || null,
      employeeId: row.employeeId,
      fullName: row.fullName,
      isPwaInstalled: row.isPwaInstalled,
      isSimulated: row.endpoint.includes('speakright.local'),
      userAgent: row.userAgent || 'PWA Client',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lastNotifiedAt: row.lastNotifiedAt ? row.lastNotifiedAt.toISOString() : null,
    };
  }

  if (!data.pwaSubscriptions) data.pwaSubscriptions = [];
  data.pwaSubscriptions = data.pwaSubscriptions.filter(
    (s) => Boolean(s.userId) && !s.endpoint.includes('speakright.local')
  );

  const userObj = input.userId ? data.users.find((u) => u.id === input.userId) : undefined;
  const resolvedEmployeeId = input.employeeId || userObj?.employeeId || null;
  const resolvedFullName = input.fullName || userObj?.fullName || null;

  const existingByEndpoint = data.pwaSubscriptions.find((s) => s.endpoint === input.endpoint);
  const existingSeedByUser =
    input.userId && !input.endpoint.includes('speakright.local')
      ? data.pwaSubscriptions.find((s) => s.userId === input.userId && s.isSimulated)
      : undefined;
  const target = existingByEndpoint || existingSeedByUser;

  if (target) {
    target.endpoint = input.endpoint;
    target.keys = {
      p256dh: input.keys?.p256dh || target.keys.p256dh || '',
      auth: input.keys?.auth || target.keys.auth || '',
    };
    if (input.userId !== undefined) target.userId = input.userId;
    if (input.deviceId !== undefined) target.deviceId = input.deviceId;
    target.employeeId = resolvedEmployeeId;
    target.fullName = resolvedFullName;
    target.isPwaInstalled = input.isPwaInstalled ?? true;
    target.isSimulated = input.endpoint.includes('speakright.local');
    if (input.userAgent) target.userAgent = input.userAgent;
    target.updatedAt = nowIso;
    return target;
  }

  const created: PwaPushSubscriptionRecord = {
    id: `pwa-${crypto.randomUUID().slice(0, 8)}`,
    endpoint: input.endpoint,
    keys: { p256dh: input.keys?.p256dh || '', auth: input.keys?.auth || '' },
    userId: input.userId || null,
    deviceId: input.deviceId || null,
    employeeId: resolvedEmployeeId,
    fullName: resolvedFullName,
    isPwaInstalled: input.isPwaInstalled ?? true,
    isSimulated: input.endpoint.includes('speakright.local'),
    userAgent: input.userAgent || 'PWA Client',
    createdAt: nowIso,
    updatedAt: nowIso,
    lastNotifiedAt: null,
  };

  data.pwaSubscriptions.push(created);
  return created;
}

export async function removePwaSubscription(
  ctx: StoreContext,
  endpoint: string
): Promise<boolean> {
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      const res = await prisma.pwaPushSubscription.deleteMany({ where: { endpoint } });
      return res.count > 0;
    } catch {
      return false;
    }
  }
  const data = ctx.getData();
  if (!data.pwaSubscriptions) return false;
  const before = data.pwaSubscriptions.length;
  data.pwaSubscriptions = data.pwaSubscriptions.filter((s) => s.endpoint !== endpoint);
  return data.pwaSubscriptions.length !== before;
}

export async function unbindDeviceSubscriptions(
  ctx: StoreContext,
  userId?: string | null,
  endpoint?: string | null,
  deviceId?: string | null
): Promise<number> {
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      const orConds: Array<Record<string, unknown>> = [];
      if (endpoint) orConds.push({ endpoint });
      if (userId && deviceId) {
        orConds.push({ userId, endpoint: { contains: deviceId } });
      }
      if (orConds.length === 0) return 0;
      const res = await prisma.pwaPushSubscription.deleteMany({ where: { OR: orConds } });
      return res.count;
    } catch {
      return 0;
    }
  }

  const data = ctx.getData();
  if (!data.pwaSubscriptions || data.pwaSubscriptions.length === 0) return 0;
  const before = data.pwaSubscriptions.length;
  data.pwaSubscriptions = data.pwaSubscriptions.filter((s) => {
    if (!s.userId) return false;
    const matchEndpoint = Boolean(endpoint && s.endpoint === endpoint);
    const matchDevice = Boolean(deviceId && s.deviceId === deviceId);
    const matchUserDevice = Boolean(userId && s.userId === userId && (matchEndpoint || matchDevice));
    return !(matchEndpoint || matchUserDevice || (matchDevice && !userId));
  });
  return before - data.pwaSubscriptions.length;
}

export function getLatestUnlockedChallenge(ctx: StoreContext): DailyChallengeItem {
  const data = ctx.getData();
  const unlocked = data.challenges
    .filter((c) => isDayUnlocked(ctx, c))
    .sort((a, b) => b.dayNumber - a.dayNumber);
  return unlocked[0] || data.challenges[0];
}

export async function getUnstudiedAccountsWithPwa(ctx: StoreContext) {
  const targetDay = getLatestUnlockedChallenge(ctx);
  const pwaSubs = await getPwaSubscriptions(ctx, true);
  const subsByUser = new Map<string, PwaPushSubscriptionRecord[]>();
  for (const s of pwaSubs) {
    if (!s.userId) continue;
    let arr = subsByUser.get(s.userId);
    if (!arr) {
      arr = [];
      subsByUser.set(s.userId, arr);
    }
    arr.push(s);
  }

  const prisma = ctx.getPrisma();
  if (prisma && targetDay) {
    const [dbUsers, pgChallenge] = await Promise.all([
      prisma.user.findMany({
        where: { role: 'USER' },
        select: {
          id: true,
          employeeId: true,
          fullName: true,
          email: true,
          phone: true,
          avatarUrl: true,
          totalScore: true,
          totalTimeMs: true,
          completedDays: true,
          createdAt: true,
        },
      }),
      prisma.dailyChallenge.findUnique({
        where: { dayNumber: targetDay.dayNumber },
        select: { id: true },
      }),
    ]);

    const doneUserIds = new Set<string>();
    if (pgChallenge) {
      const doneRows = await prisma.challengeAttempt.findMany({
        where: { challengeId: pgChallenge.id },
        select: { userId: true },
      });
      for (const r of doneRows) doneUserIds.add(r.userId);
    }

    const results: {
      user: UserRecord;
      subscriptions: PwaPushSubscriptionRecord[];
      targetDay: DailyChallengeItem;
      neverStudiedAnyDay: boolean;
    }[] = [];

    for (const u of dbUsers) {
      const doneTarget = doneUserIds.has(u.id);
      const neverStudiedAnyDay = u.completedDays === 0 && !doneTarget;
      if (!doneTarget || neverStudiedAnyDay) {
        results.push({
          user: {
            id: u.id,
            employeeId: u.employeeId,
            fullName: u.fullName,
            email: u.email,
            phone: u.phone || '',
            avatarUrl: u.avatarUrl || '',
            passwordHash: '',
            role: 'USER',
            totalScore: u.totalScore,
            totalTimeMs: u.totalTimeMs,
            completedDays: u.completedDays,
            createdAt: u.createdAt.toISOString(),
          },
          subscriptions: subsByUser.get(u.id) || [],
          targetDay,
          neverStudiedAnyDay,
        });
      }
    }
    return results;
  }

  const data = ctx.getData();
  const results: {
    user: UserRecord;
    subscriptions: PwaPushSubscriptionRecord[];
    targetDay: DailyChallengeItem;
    neverStudiedAnyDay: boolean;
  }[] = [];

  for (const user of data.users) {
    if (user.role !== 'USER') continue;
    const userAttempts = data.attempts.filter((a) => a.userId === user.id);
    const doneTargetDay = userAttempts.some((a) => a.dayNumber === targetDay.dayNumber);
    const neverStudiedAnyDay = user.completedDays === 0 && userAttempts.length === 0;

    if (!doneTargetDay || neverStudiedAnyDay) {
      results.push({
        user,
        subscriptions: subsByUser.get(user.id) || [],
        targetDay,
        neverStudiedAnyDay,
      });
    }
  }
  return results;
}

export async function getCompletedAccountsForCurrentDay(ctx: StoreContext) {
  const targetDay = getLatestUnlockedChallenge(ctx);
  const pwaSubs = await getPwaSubscriptions(ctx, true);
  const subsByUser = new Map<string, PwaPushSubscriptionRecord[]>();
  for (const s of pwaSubs) {
    if (!s.userId) continue;
    let arr = subsByUser.get(s.userId);
    if (!arr) {
      arr = [];
      subsByUser.set(s.userId, arr);
    }
    arr.push(s);
  }

  const prisma = ctx.getPrisma();
  if (prisma && targetDay) {
    const pgChallenge = await prisma.dailyChallenge.findUnique({
      where: { dayNumber: targetDay.dayNumber },
      select: { id: true },
    });
    if (!pgChallenge) return [];

    const attempts = await prisma.challengeAttempt.findMany({
      where: { challengeId: pgChallenge.id },
      include: {
        user: {
          select: {
            id: true,
            employeeId: true,
            fullName: true,
            email: true,
            phone: true,
            avatarUrl: true,
            role: true,
            totalScore: true,
            totalTimeMs: true,
            completedDays: true,
            createdAt: true,
          },
        },
      },
    });

    return attempts
      .filter((a) => a.user.role === 'USER')
      .map((a) => ({
        user: {
          id: a.user.id,
          employeeId: a.user.employeeId,
          fullName: a.user.fullName,
          email: a.user.email,
          phone: a.user.phone || '',
          avatarUrl: a.user.avatarUrl || '',
          passwordHash: '',
          role: 'USER' as const,
          totalScore: a.user.totalScore,
          totalTimeMs: a.user.totalTimeMs,
          completedDays: a.user.completedDays,
          createdAt: a.user.createdAt.toISOString(),
        },
        subscriptions: subsByUser.get(a.user.id) || [],
        targetDay,
        attemptScore: a.score,
      }));
  }

  const data = ctx.getData();
  const results: {
    user: UserRecord;
    subscriptions: PwaPushSubscriptionRecord[];
    targetDay: DailyChallengeItem;
    attemptScore: number;
  }[] = [];

  for (const user of data.users) {
    if (user.role !== 'USER') continue;
    const attempt = data.attempts.find(
      (a) => a.userId === user.id && a.dayNumber === targetDay.dayNumber
    );
    if (attempt) {
      results.push({
        user,
        subscriptions: subsByUser.get(user.id) || [],
        targetDay,
        attemptScore: attempt.score,
      });
    }
  }
  return results;
}

export async function getPushCampaigns(ctx: StoreContext): Promise<PushCampaignRecord[]> {
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      const rows = await prisma.pushCampaign.findMany({
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      return rows.map((r) => ({
        id: r.id,
        type: r.type as PushCampaignRecord['type'],
        title: r.title,
        body: r.body,
        targetUrl: r.targetUrl,
        totalTargets: r.totalTargets,
        sentCount: r.sentCount,
        successCount: r.successCount,
        failedCount: r.failedCount,
        staggerIntervalMs: r.staggerIntervalMs,
        totalSpreadMs: r.totalSpreadMs,
        status: r.status as PushCampaignRecord['status'],
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        recentLogs: campaignLogsMap.get(r.id) || [],
      }));
    } catch {
      // fall back to memory
    }
  }
  const data = ctx.getData();
  if (!data.pushCampaigns) data.pushCampaigns = [];
  return data.pushCampaigns;
}

export async function addPushCampaign(
  ctx: StoreContext,
  campaign: PushCampaignRecord
): Promise<PushCampaignRecord> {
  campaignLogsMap.set(campaign.id, campaign.recentLogs || []);
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      await prisma.pushCampaign.create({
        data: {
          id: campaign.id,
          type: campaign.type,
          title: campaign.title,
          body: campaign.body,
          targetUrl: campaign.targetUrl,
          totalTargets: campaign.totalTargets,
          sentCount: campaign.sentCount,
          successCount: campaign.successCount,
          failedCount: campaign.failedCount,
          staggerIntervalMs: campaign.staggerIntervalMs,
          totalSpreadMs: campaign.totalSpreadMs,
          status: campaign.status,
          createdAt: new Date(campaign.createdAt),
          completedAt: campaign.completedAt ? new Date(campaign.completedAt) : null,
        },
      });
    } catch (err: any) {
      console.warn('[PushCampaign Create Warning]:', err?.message || err);
    }
  }
  const data = ctx.getData();
  if (!data.pushCampaigns) data.pushCampaigns = [];
  data.pushCampaigns.unshift(campaign);
  if (data.pushCampaigns.length > 30) data.pushCampaigns = data.pushCampaigns.slice(0, 30);
  return campaign;
}

export async function updatePushCampaignProgress(
  ctx: StoreContext,
  campaign: PushCampaignRecord
): Promise<void> {
  campaignLogsMap.set(campaign.id, campaign.recentLogs || []);
  const prisma = ctx.getPrisma();
  if (prisma) {
    try {
      await prisma.pushCampaign.update({
        where: { id: campaign.id },
        data: {
          sentCount: campaign.sentCount,
          successCount: campaign.successCount,
          failedCount: campaign.failedCount,
          status: campaign.status,
          completedAt: campaign.completedAt ? new Date(campaign.completedAt) : null,
        },
      });
    } catch {
      // ignore if campaign row missing
    }
  }
}

export function addInAppNotification(ctx: StoreContext, notif: InAppNotificationRecord) {
  const data = ctx.getData();
  if (!data.inAppNotifications) data.inAppNotifications = [];
  data.inAppNotifications.unshift(notif);
  if (data.inAppNotifications.length > 1000) {
    data.inAppNotifications = data.inAppNotifications.slice(0, 1000);
  }
  ctx.setLastNotificationTimestamp(Date.now());
  ctx.save();
}

export function addBatchInAppNotifications(ctx: StoreContext, notifs: InAppNotificationRecord[]) {
  if (!notifs || notifs.length === 0) return;
  const data = ctx.getData();
  if (!data.inAppNotifications) data.inAppNotifications = [];
  data.inAppNotifications.unshift(...notifs);
  if (data.inAppNotifications.length > 1000) {
    data.inAppNotifications = data.inAppNotifications.slice(0, 1000);
  }
  ctx.setLastNotificationTimestamp(Date.now());
  ctx.save();
}

export function markNotificationsDelivered(
  ctx: StoreContext,
  notificationIds: string[],
  userId?: string | null,
  deviceId?: string | null
): boolean {
  if (!notificationIds || notificationIds.length === 0) return false;
  if (!userId && !deviceId) return false;

  const list = ctx.getData().inAppNotifications;
  if (!list || list.length === 0) return false;

  const idSet = new Set(notificationIds);
  let changed = false;

  for (const n of list) {
    if (!idSet.has(n.id)) continue;
    if (userId) {
      if (!n.deliveredToUserIds) n.deliveredToUserIds = [];
      if (!n.deliveredToUserIds.includes(userId)) {
        n.deliveredToUserIds.push(userId);
        changed = true;
      }
    }
    if (deviceId) {
      if (!n.deliveredToDeviceIds) n.deliveredToDeviceIds = [];
      if (!n.deliveredToDeviceIds.includes(deviceId)) {
        n.deliveredToDeviceIds.push(deviceId);
        changed = true;
      }
    }
  }

  if (changed) ctx.save();
  return changed;
}

export function getRecentInAppNotifications(
  ctx: StoreContext,
  userId?: string | null,
  sinceMs = 0,
  options?: { forPushPoll?: boolean; deviceId?: string | null; userCreatedAt?: string }
): InAppNotificationRecord[] {
  if (!userId) return [];

  if (sinceMs > 0 && sinceMs >= ctx.getLastNotificationTimestamp()) {
    return [];
  }

  const data = ctx.getData();
  const list = data.inAppNotifications || [];
  if (list.length === 0) return [];

  const userObj = data.users.find((u) => u.id === userId);
  const createdStr = options?.userCreatedAt || userObj?.createdAt;
  const userCreatedMs = createdStr ? new Date(createdStr).getTime() : 0;
  const pollWindowFloorMs = options?.forPushPoll
    ? Math.max(sinceMs, Date.now() - 24 * 60 * 60 * 1000)
    : sinceMs;

  return list.filter((n) => {
    if (!ALLOWED_NOTIFICATION_TYPES.has(n.type)) return false;
    const deliveredMs = new Date(n.deliveredAt).getTime();
    if (deliveredMs <= pollWindowFloorMs) return false;

    if (n.userId === null && Number.isFinite(userCreatedMs) && userCreatedMs > 0) {
      if (deliveredMs < userCreatedMs - 60_000) return false;
    }

    if (n.userId !== null && n.userId !== userId) return false;
    if (n.excludedUserIds && n.excludedUserIds.includes(userId)) return false;

    if (options?.forPushPoll && n.deliveredToUserIds && n.deliveredToUserIds.includes(userId)) {
      return false;
    }
    return true;
  });
}

/** Pure read-only lookup of user devices (no mutation or save side-effects). */
export function getUserDevices(
  ctx: StoreContext,
  userId: string,
  currentUa = ''
): UserDeviceRecord[] {
  const data = ctx.getData();
  const userDevices = (data.devices || []).filter((d) => d.userId === userId);
  if (userDevices.length === 0) {
    const parsed = parseDeviceFromUserAgent(currentUa);
    return [
      {
        id: `dev-${userId}-main`,
        userId,
        deviceType: parsed.deviceType,
        deviceName: `${parsed.browser} trên ${parsed.os}`,
        browser: parsed.browser,
        os: parsed.os,
        userAgent: currentUa || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        isCurrent: true,
        isPwaInstalled: true,
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      },
    ];
  }

  return userDevices.map((d) => ({
    ...d,
    isCurrent: Boolean(currentUa && d.userAgent === currentUa),
  }));
}

export function recordUserDevice(
  ctx: StoreContext,
  userId: string,
  userAgent = '',
  ip = ''
): UserDeviceRecord {
  const data = ctx.getData();
  if (!data.devices) data.devices = [];
  const parsed = parseDeviceFromUserAgent(userAgent);
  const existing = data.devices.find(
    (d) =>
      d.userId === userId &&
      (d.userAgent === userAgent || (d.browser === parsed.browser && d.os === parsed.os))
  );
  const now = new Date().toISOString();
  if (existing) {
    existing.lastActiveAt = now;
    if (ip) existing.ip = ip;
    ctx.save();
    return existing;
  }

  const newDevice: UserDeviceRecord = {
    id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId,
    deviceType: parsed.deviceType,
    deviceName: `${parsed.browser} trên ${parsed.os}`,
    browser: parsed.browser,
    os: parsed.os,
    ip,
    userAgent,
    isCurrent: true,
    isPwaInstalled: /standalone|pwa/i.test(userAgent),
    createdAt: now,
    lastActiveAt: now,
  };

  // Cap at max 5 devices per user and 5000 total to keep AppStateStore small
  const userDevCount = data.devices.filter((d) => d.userId === userId).length;
  if (userDevCount >= 5) {
    const oldestIdx = data.devices.findIndex((d) => d.userId === userId);
    if (oldestIdx !== -1) data.devices.splice(oldestIdx, 1);
  }
  data.devices.push(newDevice);
  if (data.devices.length > 5000) {
    data.devices = data.devices.slice(-5000);
  }
  ctx.save();
  return newDevice;
}

export function removeUserDevice(ctx: StoreContext, userId: string, deviceId: string): boolean {
  const data = ctx.getData();
  if (!data.devices) return false;
  const initialLen = data.devices.length;
  data.devices = data.devices.filter((d) => !(d.userId === userId && d.id === deviceId));
  if (data.devices.length !== initialLen) {
    ctx.save();
    return true;
  }
  return false;
}

export function getEvents(ctx: StoreContext, onlyVisible = false): EventPopupItem[] {
  const data = ctx.getData();
  if (!Array.isArray(data.events) || data.events.length === 0) {
    data.events = JSON.parse(JSON.stringify(DEFAULT_POPUP_EVENTS));
  }
  const list = [...(data.events || [])].sort((a, b) => a.orderIndex - b.orderIndex);
  return onlyVisible ? list.filter((e) => e.isVisible) : list;
}

export async function createEvent(
  ctx: StoreContext,
  input: Partial<EventPopupItem>
): Promise<EventPopupItem> {
  const data = ctx.getData();
  if (!Array.isArray(data.events)) {
    data.events = JSON.parse(JSON.stringify(DEFAULT_POPUP_EVENTS));
  }
  const events = data.events || [];
  const nextOrder = events.length + 1;

  const newEvent: EventPopupItem = {
    id: input.id?.trim() || `event-${Date.now()}`,
    orderIndex: input.orderIndex !== undefined ? Number(input.orderIndex) : nextOrder,
    num: input.num?.trim() || String(input.orderIndex || nextOrder).padStart(2, '0'),
    titleA: input.titleA?.trim() || 'SỰ KIỆN',
    titleB: input.titleB?.trim() || '',
    titleC: input.titleC?.trim() || 'MỚI',
    desc: input.desc?.trim() || '',
    img: input.img?.trim() || 'events/golden-bell.jpg',
    iconName: input.iconName || 'Sparkles',
    chips: Array.isArray(input.chips) ? input.chips.filter(Boolean) : [],
    note: input.note?.trim() || '',
    more: Array.isArray(input.more) ? input.more.filter(Boolean) : [],
    themeColor: input.themeColor || 'amber',
    actionType: input.actionType || 'expand',
    actionUrl: input.actionUrl?.trim() || '',
    isVisible: input.isVisible ?? true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  events.push(newEvent);
  data.events = events;
  await ctx.saveAndWait();
  return newEvent;
}

export async function updateEvent(
  ctx: StoreContext,
  id: string,
  patch: Partial<EventPopupItem>
): Promise<EventPopupItem | null> {
  const data = ctx.getData();
  if (!Array.isArray(data.events)) {
    data.events = JSON.parse(JSON.stringify(DEFAULT_POPUP_EVENTS));
  }
  const events = data.events || [];
  const idx = events.findIndex((e) => e.id === id);
  if (idx === -1) return null;

  const current = events[idx];
  const updated: EventPopupItem = {
    ...current,
    ...patch,
    id: current.id,
    orderIndex: patch.orderIndex !== undefined ? Number(patch.orderIndex) : current.orderIndex,
    num: patch.num !== undefined ? String(patch.num) : current.num,
    chips: Array.isArray(patch.chips) ? patch.chips.filter(Boolean) : current.chips,
    more: Array.isArray(patch.more) ? patch.more.filter(Boolean) : current.more,
    updatedAt: new Date().toISOString(),
  };

  events[idx] = updated;
  data.events = events;
  await ctx.saveAndWait();
  return updated;
}

export async function toggleEventVisibility(
  ctx: StoreContext,
  id: string
): Promise<EventPopupItem | null> {
  const data = ctx.getData();
  if (!Array.isArray(data.events)) {
    data.events = JSON.parse(JSON.stringify(DEFAULT_POPUP_EVENTS));
  }
  const events = data.events || [];
  const event = events.find((e) => e.id === id);
  if (!event) return null;

  event.isVisible = !event.isVisible;
  event.updatedAt = new Date().toISOString();
  data.events = events;
  await ctx.saveAndWait();
  return event;
}

export async function deleteEvent(ctx: StoreContext, id: string): Promise<boolean> {
  const data = ctx.getData();
  if (!Array.isArray(data.events)) return false;
  const initialLen = data.events.length;
  data.events = data.events.filter((e) => e.id !== id);
  if (data.events.length !== initialLen) {
    await ctx.saveAndWait();
    return true;
  }
  return false;
}

export async function resetEventsToDefault(ctx: StoreContext): Promise<EventPopupItem[]> {
  const defaults: EventPopupItem[] = JSON.parse(JSON.stringify(DEFAULT_POPUP_EVENTS));
  ctx.getData().events = defaults;
  await ctx.saveAndWait();
  return defaults;
}
