import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import webpush from 'web-push';
import { getVietnamDateAndHour } from '@speak-right/shared';
import type { DailyChallengeItem } from '@speak-right/shared';
import {
  store,
  PushNotificationType,
  ALLOWED_NOTIFICATION_TYPES,
  PwaPushSubscriptionRecord,
  PushCampaignRecord,
} from './store.js';
import { redisService } from './redisClient.js';

interface VapidKeysFile {
  publicKey: string;
  privateKey: string;
}

interface QueuedPushTask {
  campaignId: string;
  notificationId?: string;
  subscription: PwaPushSubscriptionRecord;
  type: PushNotificationType;
  userId: string | null;
  recipientName: string;
  employeeId: string;
  title: string;
  body: string;
  targetUrl: string;
  orderIndex: number;
  totalInCampaign: number;
  delayAfterMs: number;
}

const resolveDataDir = () => {
  const fromRepoRoot = path.resolve(process.cwd(), 'apps', 'api', 'data');
  if (fs.existsSync(path.resolve(process.cwd(), 'apps', 'api'))) {
    return fromRepoRoot;
  }
  return path.resolve(process.cwd(), 'data');
};

const DATA_DIR = resolveDataDir();
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin.speakright@gmail.com';
const hasEnvVapidKeys = Boolean(
  process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim()
);
let vapidFileMtimeMs = 0;

function readVapidFileSafe(): VapidKeysFile | null {
  if (!fs.existsSync(VAPID_FILE)) return null;
  try {
    const stat = fs.statSync(VAPID_FILE);
    const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf-8')) as VapidKeysFile;
    if (parsed.publicKey && parsed.privateKey) {
      vapidFileMtimeMs = stat.mtimeMs;
      return parsed;
    }
  } catch {
    // ignore read/parse error
  }
  return null;
}

function loadOrCreateVapidKeys(): VapidKeysFile {
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
    };
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const existing = readVapidFileSafe();
  if (existing) {
    return existing;
  }

  const generated = webpush.generateVAPIDKeys();
  const keys: VapidKeysFile = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
  };
  try {
    fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2), {
      encoding: 'utf-8',
      flag: 'wx',
    });
    vapidFileMtimeMs = fs.statSync(VAPID_FILE).mtimeMs;
    return keys;
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      const concurrentKeys = readVapidFileSafe();
      if (concurrentKeys) return concurrentKeys;
    }
    throw err;
  }
}

let currentVapidKeys = loadOrCreateVapidKeys();
webpush.setVapidDetails(VAPID_SUBJECT, currentVapidKeys.publicKey, currentVapidKeys.privateKey);

function ensureFreshVapidKeys(): VapidKeysFile {
  if (hasEnvVapidKeys) return currentVapidKeys;
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const stat = fs.statSync(VAPID_FILE);
      if (stat.mtimeMs !== vapidFileMtimeMs) {
        const refreshed = readVapidFileSafe();
        if (
          refreshed &&
          (refreshed.publicKey !== currentVapidKeys.publicKey ||
            refreshed.privateKey !== currentVapidKeys.privateKey)
        ) {
          currentVapidKeys = refreshed;
          webpush.setVapidDetails(
            VAPID_SUBJECT,
            currentVapidKeys.publicKey,
            currentVapidKeys.privateKey
          );
        }
      }
    }
  } catch {
    // ignore stat/read errors
  }
  return currentVapidKeys;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class StaggeredPushService {
  private pendingQueue: QueuedPushTask[] = [];
  private isProcessing = false;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private activeCampaigns = new Map<string, PushCampaignRecord>();

  public getVapidPublicKey(): string {
    return ensureFreshVapidKeys().publicKey;
  }

  public getQueueStatus() {
    const { dateKey, hour, minute } = getVietnamDateAndHour();
    const cfg = store.getPushConfig();
    return {
      isProcessing: this.isProcessing,
      pendingRequestsCount: this.pendingQueue.length,
      currentVnDate: dateKey,
      currentVnTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      sentToday: {
        morningNewDay: cfg.lastMorningNotifiedDate === dateKey,
        evening19hTop1: cfg.lastEveningTop1NotifiedDate === dateKey,
        night23hUnstudied: cfg.lastNightUnstudiedNotifiedDate === dateKey,
      },
      config: cfg,
    };
  }

  public computeStaggerIntervalMs(totalRecipients: number): number {
    if (totalRecipients <= 1) return 0;
    const cfg = store.getPushConfig();
    const totalWindowMs = Math.max(3000, cfg.spreadWindowSeconds * 1000);
    const rawInterval = Math.floor(totalWindowMs / totalRecipients);
    return Math.max(cfg.minIntervalMs, Math.min(cfg.maxIntervalMs, rawInterval));
  }

  public async enqueueNewDayUnlocked(challenge: DailyChallengeItem): Promise<PushCampaignRecord> {
    const { dateKey } = getVietnamDateAndHour();
    const pwaSubs = (await store.getPwaSubscriptions(true)).filter((s) => Boolean(s.userId));
    const leaderboard = await store.getLeaderboard();
    const top1 = leaderboard.find((u) => u.totalScore > 0) || leaderboard[0] || null;

    const title = `🔥 TOP 1 đã lộ diện – Bài thi mới đã mở!`;
    const body = top1
      ? `🏆 Chúc mừng ${top1.fullName} đã xuất sắc dẫn đầu bảng xếp hạng hiện tại! Bài thi mới đã mở, nhanh tay vào chiến thôi, chậm một giây là đối thủ vượt mặt mất rồi! 😆⚡`
      : `🏆 Bài thi mới (${challenge.title}) đã mở, nhanh tay vào chiến thôi, chậm một giây là đối thủ vượt mặt mất rồi! 😆⚡`;
    const targetUrl = '/#challenges';

    const campaignId = `camp-morning-${Date.now()}`;
    const notificationId = `notif-morning-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    store.addInAppNotification({
      id: notificationId,
      campaignId,
      type: 'NEW_DAY_UNLOCKED',
      userId: null,
      title,
      body,
      targetUrl,
      deliveredAt: new Date().toISOString(),
    });

    const tasks = pwaSubs.map((sub) => ({
      notificationId,
      subscription: sub,
      userId: sub.userId,
      recipientName: sub.fullName || 'Người dùng PWA',
      employeeId: sub.employeeId || 'PWA',
      title,
      body,
      targetUrl,
    }));

    const cfg = store.getPushConfig();
    await store.updatePushConfig({
      lastMorningNotifiedDate: dateKey,
      notifiedUnlockedDays: cfg.notifiedUnlockedDays.includes(challenge.dayNumber)
        ? cfg.notifiedUnlockedDays
        : [...cfg.notifiedUnlockedDays, challenge.dayNumber],
    });

    return this.createAndDispatchStaggeredCampaign(
      'NEW_DAY_UNLOCKED',
      title,
      body,
      targetUrl,
      tasks
    );
  }

  public async enqueueNewTop1(
    currentTop1?: { id: string; fullName: string; employeeId: string; totalScore: number } | null,
    runnerUp?: { id: string; fullName: string; employeeId: string; totalScore: number } | null
  ): Promise<PushCampaignRecord> {
    const { dateKey } = getVietnamDateAndHour();
    const pwaSubs = (await store.getPwaSubscriptions(true)).filter((s) => Boolean(s.userId));
    const latestDay = store.getLatestUnlockedChallenge();
    const completedList = await store.getCompletedAccountsForCurrentDay();
    const completedUserIds = new Set(completedList.map((c) => c.user.id));

    const title = `🌟 Bản tin Khen ngợi 19:00 – Tinh thần học tập xuất sắc!`;
    const body =
      currentTop1 && completedList.length > 0
        ? `👏 Tuyên dương ${completedList.length} thành viên đã hoàn thành xuất sắc ${latestDay.title} hôm nay! 🏆 Chúc mừng ${currentTop1.fullName} đang dẫn đầu BXH (${currentTop1.totalScore.toLocaleString()} điểm)${runnerUp && runnerUp.id !== currentTop1.id ? `, theo sát là ${runnerUp.fullName}` : ''}. Tiếp tục giữ vững phong độ nhé! ✨🔥`
        : currentTop1
        ? `👏 Tuyên dương tinh thần học tập tuyệt vời hôm nay! 🏆 Chúc mừng ${currentTop1.fullName} (GEN ${currentTop1.employeeId}) đang dẫn đầu BXH với ${currentTop1.totalScore.toLocaleString()} điểm. Hãy tiếp tục bứt phá nhé! ✨🔥`
        : `👏 Bản tin Khen ngợi 19:00: Tuyên dương các thành viên chăm chỉ rèn luyện tại Speak Right 2026! Hãy tiếp tục giữ vững phong độ mỗi ngày nhé! 🏆✨`;
    const targetUrl = '/#leaderboard';
    const campaignId = `camp-praise-${Date.now()}`;
    const broadcastNotifId = `notif-praise-all-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    const inAppList: any[] = [
      {
        id: broadcastNotifId,
        campaignId,
        type: 'NEW_TOP_1',
        userId: null,
        excludedUserIds: Array.from(completedUserIds),
        title,
        body,
        targetUrl,
        deliveredAt: new Date().toISOString(),
      },
    ];

    const tasks: {
      notificationId?: string;
      subscription: PwaPushSubscriptionRecord;
      userId: string | null;
      recipientName: string;
      employeeId: string;
      title: string;
      body: string;
      targetUrl: string;
    }[] = [];

    for (const item of completedList) {
      const personalTitle = `🌟 Khen ngợi ${item.user.fullName} đã hoàn thành xuất sắc ${item.targetDay.title}!`;
      const personalBody = `👏 Chúc mừng ${item.user.fullName} (GEN ${item.user.employeeId}) đã chinh phục ${item.targetDay.title} (đạt ${item.attemptScore} điểm)! Tổng điểm tích lũy của bạn là ${item.user.totalScore} điểm. Hãy tiếp tục giữ vững phong độ tuyệt vời này nhé! 🏆🔥`;
      const personalNotifId = `notif-praise-${Date.now()}-${item.user.id}-${crypto.randomBytes(2).toString('hex')}`;

      inAppList.push({
        id: personalNotifId,
        campaignId,
        type: 'NEW_TOP_1',
        userId: item.user.id,
        title: personalTitle,
        body: personalBody,
        targetUrl,
        deliveredAt: new Date().toISOString(),
      });

      for (const sub of item.subscriptions) {
        if (!sub.userId) continue;
        tasks.push({
          notificationId: personalNotifId,
          subscription: sub,
          userId: item.user.id,
          recipientName: item.user.fullName,
          employeeId: item.user.employeeId,
          title: personalTitle,
          body: personalBody,
          targetUrl,
        });
      }
    }

    for (const sub of pwaSubs) {
      if (!sub.userId) continue;
      if (completedUserIds.has(sub.userId)) continue;
      tasks.push({
        notificationId: broadcastNotifId,
        subscription: sub,
        userId: sub.userId,
        recipientName: sub.fullName || 'Người dùng PWA',
        employeeId: sub.employeeId || 'PWA',
        title,
        body,
        targetUrl,
      });
    }

    store.addBatchInAppNotifications(inAppList);

    await store.updatePushConfig({
      lastEveningTop1NotifiedDate: dateKey,
      lastTop1UserId: currentTop1?.id || null,
    });

    return this.createAndDispatchStaggeredCampaign(
      'NEW_TOP_1',
      title,
      body,
      targetUrl,
      tasks
    );
  }

  public async enqueueUnstudiedAccountsReminder(): Promise<PushCampaignRecord> {
    const { dateKey } = getVietnamDateAndHour();
    const unstudiedList = await store.getUnstudiedAccountsWithPwa();
    const latestDay = store.getLatestUnlockedChallenge();

    const summaryTitle = `⚠️ Cảnh báo 21:00: ${unstudiedList.length} thành viên chưa làm ${latestDay.title}`;
    const summaryBody = `Thông báo cảnh báo lúc 21:00 gửi tới ${unstudiedList.length} tài khoản USER chưa hoàn thành ${latestDay.title} trước giờ đóng đề 00:00.`;
    const targetUrl = '/#challenges';
    const campaignId = `camp-warn-${Date.now()}`;

    const tasks: {
      notificationId?: string;
      subscription: PwaPushSubscriptionRecord;
      userId: string | null;
      recipientName: string;
      employeeId: string;
      title: string;
      body: string;
      targetUrl: string;
    }[] = [];

    const inAppList: any[] = [];

    for (const item of unstudiedList) {
      const personalTitle = `⚠️ Cảnh báo 21:00: ${item.user.fullName} ơi, bạn chưa làm bài thi hôm nay!`;
      const personalBody = item.neverStudiedAnyDay
        ? `⏰ Đã 21:00 rồi! Tài khoản ${item.user.fullName} (GEN ${item.user.employeeId}) vẫn chưa làm bài thi nào. ${item.targetDay.title} sẽ đóng lúc 00:00 đêm nay, nhanh tay vào làm ngay kẻo lỡ chuỗi điểm nhé! 🔥⚡`
        : `⏰ Đã 21:00 rồi! Chào ${item.user.fullName} (GEN ${item.user.employeeId}), bạn vẫn chưa hoàn thành ${item.targetDay.title}. Bài thi sẽ đóng lúc 00:00 đêm nay, nhanh tay vào chiến ngay kẻo đối thủ bỏ xa nhé! 🔥⚡`;

      const personalNotifId = `notif-warn-${Date.now()}-${item.user.id}-${crypto.randomBytes(2).toString('hex')}`;
      inAppList.push({
        id: personalNotifId,
        campaignId,
        type: 'UNSTUDIED_REMINDER',
        userId: item.user.id,
        title: personalTitle,
        body: personalBody,
        targetUrl,
        deliveredAt: new Date().toISOString(),
      });

      for (const sub of item.subscriptions) {
        if (!sub.userId) continue;
        tasks.push({
          notificationId: personalNotifId,
          subscription: sub,
          userId: item.user.id,
          recipientName: item.user.fullName,
          employeeId: item.user.employeeId,
          title: personalTitle,
          body: personalBody,
          targetUrl,
        });
      }
    }

    if (inAppList.length > 0) {
      store.addBatchInAppNotifications(inAppList);
    }

    await store.updatePushConfig({
      lastNightUnstudiedNotifiedDate: dateKey,
    });

    return this.createAndDispatchStaggeredCampaign(
      'UNSTUDIED_REMINDER',
      summaryTitle,
      summaryBody,
      targetUrl,
      tasks
    );
  }

  public async enqueuePersonalizedNotification(payload: {
    targetType: 'all' | 'user';
    targetValue?: string;
    notifType?: PushNotificationType;
    title: string;
    body: string;
    targetUrl?: string;
  }): Promise<{
    success: boolean;
    message: string;
    sentCount: number;
    pwaDevicesCount: number;
    campaign?: PushCampaignRecord;
  }> {
    let targets: Array<{ id: string; employeeId: string; fullName: string; totalScore: number }> = [];
    const allUsers = await store.getAllUsersLite();
    const resolvedType: PushNotificationType = ALLOWED_NOTIFICATION_TYPES.has(payload.notifType || '')
      ? (payload.notifType as PushNotificationType)
      : 'NEW_TOP_1';

    if (payload.targetType === 'user') {
      if (!payload.targetValue) {
        return {
          success: false,
          message: 'Vui lòng chọn một nhân viên cụ thể.',
          sentCount: 0,
          pwaDevicesCount: 0,
        };
      }
      const u = allUsers.find(
        (user) => user.id === payload.targetValue || user.employeeId === payload.targetValue
      );
      if (!u) {
        return {
          success: false,
          message: 'Không tìm thấy nhân viên được chỉ định.',
          sentCount: 0,
          pwaDevicesCount: 0,
        };
      }
      targets = [u];
    } else {
      targets = allUsers;
    }

    if (targets.length === 0) {
      return {
        success: false,
        message: 'Không có nhân viên nào trong danh sách nhận thông báo.',
        sentCount: 0,
        pwaDevicesCount: 0,
      };
    }

    const campaignId = `camp-custom-${Date.now()}`;
    const targetUrl = payload.targetUrl || '/#challenges';
    const allPwaSubs = (await store.getPwaSubscriptions(true)).filter((s) => Boolean(s.userId));
    const subsByUser = new Map<string, PwaPushSubscriptionRecord[]>();
    for (const s of allPwaSubs) {
      if (!s.userId) continue;
      let arr = subsByUser.get(s.userId);
      if (!arr) {
        arr = [];
        subsByUser.set(s.userId, arr);
      }
      arr.push(s);
    }

    const tasks: {
      notificationId?: string;
      subscription: PwaPushSubscriptionRecord;
      userId: string | null;
      recipientName: string;
      employeeId: string;
      title: string;
      body: string;
      targetUrl: string;
    }[] = [];

    const inAppList: any[] = [];

    targets.forEach((user) => {
      const personalTitle = payload.title
        .replace(/\{name\}/gi, user.fullName)
        .replace(/\{gen\}/gi, user.employeeId)
        .replace(/\{score\}/gi, String(user.totalScore || 0));

      const personalBody = payload.body
        .replace(/\{name\}/gi, user.fullName)
        .replace(/\{gen\}/gi, user.employeeId)
        .replace(/\{score\}/gi, String(user.totalScore || 0));

      const personalNotifId = `inapp-${Date.now()}-${user.id}-${crypto.randomBytes(2).toString('hex')}`;
      inAppList.push({
        id: personalNotifId,
        campaignId,
        type: resolvedType,
        userId: user.id,
        title: personalTitle,
        body: personalBody,
        targetUrl,
        deliveredAt: new Date().toISOString(),
      });

      const userSubs = subsByUser.get(user.id) || [];
      for (const sub of userSubs) {
        tasks.push({
          notificationId: personalNotifId,
          subscription: sub,
          userId: user.id,
          recipientName: user.fullName,
          employeeId: user.employeeId,
          title: personalTitle,
          body: personalBody,
          targetUrl,
        });
      }
    });

    store.addBatchInAppNotifications(inAppList);

    let campaign: PushCampaignRecord;
    if (tasks.length > 0) {
      campaign = await this.createAndDispatchStaggeredCampaign(
        resolvedType,
        payload.title,
        payload.body,
        targetUrl,
        tasks,
        true
      );
    } else {
      campaign = {
        id: campaignId,
        type: resolvedType,
        title: payload.title,
        body: payload.body,
        targetUrl,
        totalTargets: 0,
        sentCount: 0,
        successCount: 0,
        failedCount: 0,
        staggerIntervalMs: 0,
        totalSpreadMs: 0,
        status: 'COMPLETED',
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        recentLogs: [],
      };
      await store.addPushCampaign(campaign);
    }

    console.log(
      `[PERSONALIZED NOTIF] 📢 Đã gửi thông báo cá nhân hóa tới ${targets.length} nhân viên (${tasks.length} thiết bị PWA)`
    );

    return {
      success: true,
      message: `Đã gửi thành công thông báo cá nhân hóa tới ${targets.length} nhân viên (${tasks.length} thiết bị PWA)!`,
      sentCount: targets.length,
      pwaDevicesCount: tasks.length,
      campaign,
    };
  }

  private async createAndDispatchStaggeredCampaign(
    type: PushNotificationType,
    title: string,
    body: string,
    targetUrl: string,
    rawTasks: {
      notificationId?: string;
      subscription: PwaPushSubscriptionRecord;
      userId: string | null;
      recipientName: string;
      employeeId: string;
      title: string;
      body: string;
      targetUrl: string;
    }[],
    isManualAdmin = false
  ): Promise<PushCampaignRecord> {
    const totalTargets = rawTasks.length;
    const staggerIntervalMs = isManualAdmin
      ? totalTargets <= 1
        ? 0
        : 150
      : this.computeStaggerIntervalMs(totalTargets);
    const totalSpreadMs = Math.max(0, (totalTargets - 1) * staggerIntervalMs);

    const campaign: PushCampaignRecord = {
      id: `camp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      type,
      title,
      body,
      targetUrl,
      totalTargets,
      sentCount: 0,
      successCount: 0,
      failedCount: 0,
      staggerIntervalMs,
      totalSpreadMs,
      status: totalTargets === 0 ? 'COMPLETED' : 'QUEUED',
      createdAt: new Date().toISOString(),
      completedAt: totalTargets === 0 ? new Date().toISOString() : null,
      recentLogs: [],
    };

    this.activeCampaigns.set(campaign.id, campaign);
    await store.addPushCampaign(campaign);

    console.log(
      `[PUSH QUEUE] 🚀 Khởi tạo chiến dịch [${type}] "${title}" cho ${totalTargets} thiết bị | Chia đều: ${staggerIntervalMs}ms/request`
    );

    if (totalTargets === 0) {
      return campaign;
    }

    rawTasks.forEach((t, idx) => {
      this.pendingQueue.push({
        campaignId: campaign.id,
        notificationId: t.notificationId,
        subscription: t.subscription,
        type,
        userId: t.userId,
        recipientName: t.recipientName,
        employeeId: t.employeeId,
        title: t.title,
        body: t.body,
        targetUrl: t.targetUrl,
        orderIndex: idx + 1,
        totalInCampaign: totalTargets,
        delayAfterMs: idx < totalTargets - 1 ? staggerIntervalMs : 300,
      });
    });

    void this.processQueueLoop();
    return campaign;
  }

  private async processQueueLoop(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    ensureFreshVapidKeys();

    try {
      while (this.pendingQueue.length > 0) {
        const task = this.pendingQueue.shift()!;
        const campaign = this.activeCampaigns.get(task.campaignId);

        if (campaign && campaign.status === 'QUEUED') {
          campaign.status = 'SENDING';
          await store.updatePushCampaignProgress(campaign);
        }

        let deliveryStatus: 'SENT' | 'DELIVERED_LOCAL' | 'FAILED' = 'DELIVERED_LOCAL';

        const notifTag = task.notificationId || `${task.type}-${task.campaignId}`;
        const pushPayload = JSON.stringify({
          notificationId: task.notificationId || notifTag,
          title: task.title,
          body: task.body,
          icon: './logo.png',
          badge: './logo.png',
          tag: notifTag,
          url: task.targetUrl,
          type: task.type,
          timestamp: Date.now(),
        });

        if (
          task.subscription.userId &&
          !task.subscription.isSimulated &&
          task.subscription.endpoint.startsWith('http') &&
          task.subscription.keys?.p256dh &&
          task.subscription.keys?.auth
        ) {
          try {
            await webpush.sendNotification(
              {
                endpoint: task.subscription.endpoint,
                keys: {
                  p256dh: task.subscription.keys.p256dh,
                  auth: task.subscription.keys.auth,
                },
              },
              pushPayload,
              { TTL: 86400, urgency: 'high' }
            );
            deliveryStatus = 'SENT';
            if (task.notificationId) {
              store.markNotificationsDelivered(
                [task.notificationId],
                task.userId || task.subscription.userId,
                task.subscription.deviceId
              );
            }
          } catch (err: any) {
            const statusCode = Number(err?.statusCode || 0);
            console.error(
              `[PUSH ERROR] Lỗi gửi tới ${task.recipientName} (status=${statusCode || 'N/A'}):`,
              err?.message || err
            );
            if (
              statusCode === 401 ||
              statusCode === 403 ||
              statusCode === 404 ||
              statusCode === 410
            ) {
              await store.removePwaSubscription(task.subscription.endpoint);
            }
            deliveryStatus = 'FAILED';
          }
        }

        task.subscription.lastNotifiedAt = new Date().toISOString();

        if (campaign) {
          campaign.sentCount += 1;
          if (deliveryStatus === 'FAILED') campaign.failedCount += 1;
          else campaign.successCount += 1;

          campaign.recentLogs.unshift({
            recipientName: task.recipientName,
            employeeId: task.employeeId,
            sentAt: new Date().toISOString(),
            orderIndex: task.orderIndex,
            total: task.totalInCampaign,
            status: deliveryStatus,
          });
          if (campaign.recentLogs.length > 25) {
            campaign.recentLogs = campaign.recentLogs.slice(0, 25);
          }

          if (campaign.sentCount >= campaign.totalTargets) {
            campaign.status = 'COMPLETED';
            campaign.completedAt = new Date().toISOString();
            console.log(
              `[PUSH COMPLETED] ✅ Hoàn tất chiến dịch ${campaign.id}: ${campaign.successCount}/${campaign.totalTargets}`
            );
          }
          await store.updatePushCampaignProgress(campaign);
        }

        if (this.pendingQueue.length > 0 && task.delayAfterMs > 0) {
          await sleep(task.delayAfterMs);
        }
      }
    } finally {
      this.isProcessing = false;
    }
  }

  public startAutoScheduler() {
    if (this.schedulerTimer) return;

    this.schedulerTimer = setInterval(async () => {
      try {
        if (this.isProcessing) return;

        // Distributed Redis leader lock so standby replicas auto-promote if api-1 crashes
        const isLeader = await redisService.tryAcquireOrRenewLeaderLock('sr:cron:push-leader', 45);
        if (!isLeader) return;

        const cfg = store.getPushConfig();
        if (!cfg.autoRemindUnstudied) return;

        const latestDay = store.getLatestUnlockedChallenge();
        if (!latestDay || !store.isDayUnlocked(latestDay)) {
          return;
        }

        const { dateKey, hour, minute } = getVietnamDateAndHour();
        const alreadyDoneMorning = cfg.lastMorningNotifiedDate === dateKey;
        const alreadyDoneEvening = cfg.lastEveningTop1NotifiedDate === dateKey;
        const alreadyDoneNight = cfg.lastNightUnstudiedNotifiedDate === dateKey;

        if (alreadyDoneMorning && alreadyDoneEvening && alreadyDoneNight) {
          return;
        }

        const currentMinutes = hour * 60 + minute;
        const morningTargetMinutes = (cfg.morningHour ?? 7) * 60 + (cfg.morningMinute ?? 0);
        const top1TargetMinutes = (cfg.eveningTop1Hour ?? 19) * 60 + (cfg.eveningTop1Minute ?? 0);
        const nightTargetMinutes =
          (cfg.nightUnstudiedHour ?? 21) * 60 + (cfg.nightUnstudiedMinute ?? 0);

        if (currentMinutes >= morningTargetMinutes && !alreadyDoneMorning) {
          await store.updatePushConfig({ lastMorningNotifiedDate: dateKey });
          await this.enqueueNewDayUnlocked(latestDay);
          return;
        }

        if (currentMinutes >= top1TargetMinutes && !alreadyDoneEvening) {
          await store.updatePushConfig({ lastEveningTop1NotifiedDate: dateKey });
          const leaderboard = await store.getLeaderboard();
          const currentTop1 = leaderboard.find((u) => u.totalScore > 0) || leaderboard[0] || null;
          const runnerUp = leaderboard[1] || null;
          await this.enqueueNewTop1(currentTop1, runnerUp);
          return;
        }

        if (currentMinutes >= nightTargetMinutes && !alreadyDoneNight) {
          await store.updatePushConfig({ lastNightUnstudiedNotifiedDate: dateKey });
          const unstudied = await store.getUnstudiedAccountsWithPwa();
          if (unstudied.length > 0) {
            await this.enqueueUnstudiedAccountsReminder();
          }
        }
      } catch (e) {
        console.error('Push scheduler error:', e);
      }
    }, 20_000);
  }

  public stopAutoScheduler() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }
}

export const pushService = new StaggeredPushService();
