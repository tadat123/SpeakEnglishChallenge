// Quản lý cài đặt PWA, đăng ký Service Worker & Web Push Notification
import { apiFetch } from './apiClient';

const PWA_INSTALLED_KEY = 'sr_pwa_installed_v1';
const PWA_DEVICE_ID_KEY = 'sr_pwa_device_id_v1';
const PUSH_SYNCED_ENDPOINT_KEY = 'sr_pwa_push_endpoint_v1';
const PUSH_SYNCED_VAPID_KEY = 'sr_pwa_vapid_pub_v1';

export function getOrCreatePwaDeviceId(): string {
  let id = localStorage.getItem(PWA_DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(PWA_DEVICE_ID_KEY, id);
  }
  return id;
}

export function isRunningStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const isStandaloneDisplay =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://');

  if (isStandaloneDisplay) {
    localStorage.setItem(PWA_INSTALLED_KEY, 'true');
    return true;
  }

  return localStorage.getItem(PWA_INSTALLED_KEY) === 'true';
}

function markPwaAsInstalled() {
  localStorage.setItem(PWA_INSTALLED_KEY, 'true');
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArrayEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function ensureRealPushSubscription(): Promise<PushSubscriptionJSON | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  await registerPwaServiceWorker();

  // Đợi Service Worker thực sự ở trạng thái active trước khi gọi pushManager.subscribe
  let readyReg = await Promise.race([
    navigator.serviceWorker.ready.catch(() => null),
    new Promise<ServiceWorkerRegistration | null>((resolve) =>
      setTimeout(() => resolve(null), 8000)
    ),
  ]);

  if (!readyReg) {
    const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    if (reg?.active) {
      readyReg = reg;
    }
  }

  if (!readyReg || !('pushManager' in readyReg)) {
    return null;
  }

  const keyRes = await apiFetch('/api/push/vapid-public-key', { cache: 'no-store' });
  if (!keyRes.ok) {
    return null;
  }
  const { publicKey } = await keyRes.json();
  if (!publicKey || typeof publicKey !== 'string') {
    return null;
  }

  const expectedServerKey = urlBase64ToUint8Array(publicKey);
  let sub = await readyReg.pushManager.getSubscription();

  if (sub) {
    let needsResubscribe = sub.endpoint.includes('speakright.local');

    if (!needsResubscribe) {
      const existingAppKey = sub.options?.applicationServerKey;
      if (existingAppKey) {
        const existingBytes = new Uint8Array(existingAppKey);
        if (!uint8ArrayEquals(existingBytes, expectedServerKey)) {
          needsResubscribe = true;
        }
      } else {
        try {
          const syncedVapid = localStorage.getItem(PUSH_SYNCED_VAPID_KEY);
          if (syncedVapid && syncedVapid !== publicKey) {
            needsResubscribe = true;
          }
        } catch {
          // ignore
        }
      }
    }

    if (needsResubscribe) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
  }

  if (!sub) {
    sub = await readyReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedServerKey as any,
    });
  }

  try {
    localStorage.setItem(PUSH_SYNCED_VAPID_KEY, publicKey);
  } catch {
    // ignore
  }

  return sub ? sub.toJSON() : null;
}

type UpdateCallback = (hasUpdate: boolean, details?: { current?: string; latest?: string }) => void;
const updateListeners = new Set<UpdateCallback>();

export function onPwaUpdate(callback: UpdateCallback): () => void {
  updateListeners.add(callback);
  return () => updateListeners.delete(callback);
}

function notifyUpdateListeners(hasUpdate: boolean, details?: { current?: string; latest?: string }) {
  for (const listener of updateListeners) {
    try {
      listener(hasUpdate, details);
    } catch {}
  }
}

let globalRegistration: ServiceWorkerRegistration | null = null;

export async function registerPwaServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (globalRegistration) {
    return globalRegistration;
  }
  try {
    const swUrl = `${import.meta.env.BASE_URL || './'}sw.js`;
    // Thêm { updateViaCache: 'none' } để trình duyệt bỏ qua HTTP cache khi kiểm tra sw.js
    const registration = await navigator.serviceWorker.register(swUrl, {
      updateViaCache: 'none',
    });
    globalRegistration = registration;

    // 1. Nếu có Service Worker mới đang chờ kích hoạt (waiting)
    if (registration.waiting) {
      notifyUpdateListeners(true);
    }

    // 2. Lắng nghe phát hiện Service Worker mới (updatefound)
    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      if (!newWorker) return;

      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          // Phiên bản mới đã được tải và sẵn sàng kích hoạt
          notifyUpdateListeners(true);
        }
      });
    });

    // 3. Lắng nghe khi worker mới đã chiếm quyền điều khiển (controllerchange)
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      if (sessionStorage.getItem('sr_auto_reload_pending') === 'true') {
        sessionStorage.removeItem('sr_auto_reload_pending');
        refreshing = true;
        window.location.reload();
      } else {
        notifyUpdateListeners(true);
      }
    });

    // 4. Chủ động kiểm tra cập nhật ngay khi đăng ký
    registration.update().catch(() => {});

    return registration;
  } catch (err) {
    console.warn('Không thể đăng ký Service Worker:', err);
    return null;
  }
}

export async function checkForAppUpdate(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  try {
    // 1. Kiểm tra Service Worker
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => {});
        if (reg.waiting) {
          notifyUpdateListeners(true);
          return true;
        }
      }
    }

    // 2. Kiểm tra version.json từ static assets
    const currentBuildTime = typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '';
    const res = await fetch(`./version.json?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.buildTime && currentBuildTime && data.buildTime !== currentBuildTime) {
        notifyUpdateListeners(true, { current: currentBuildTime, latest: data.buildTime });
        return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

export async function applyAppUpdate(): Promise<void> {
  if (typeof window === 'undefined') return;

  sessionStorage.setItem('sr_auto_reload_pending', 'true');

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        await reg.update().catch(() => {});
      }
    }
    await fetch(window.location.pathname, { cache: 'reload' }).catch(() => {});
  } catch {}

  // Đợi nhẹ để worker hoàn tất kích hoạt rồi tải lại trang
  setTimeout(() => {
    window.location.reload();
  }, 250);
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function syncAndSubscribePwaPush(options: {
  user?: { id?: string; employeeId?: string; fullName?: string } | null;
  token?: string | null;
  askPermission?: boolean;
  forcePwaFlag?: boolean;
}): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  message: string;
}> {
  const { user, token, askPermission = false, forcePwaFlag = false } = options;

  // Khách vãng lai (chưa đăng nhập) tuyệt đối không đăng ký Web Push
  if (!token || !user?.id) {
    return {
      ok: false,
      permission: getNotificationPermissionState(),
      message: 'Vui lòng đăng nhập tài khoản trước khi bật thông báo.',
    };
  }

  if (forcePwaFlag) {
    markPwaAsInstalled();
  }

  const isPwa = isRunningStandalonePwa() || forcePwaFlag;
  const registration = await registerPwaServiceWorker();

  let permission = getNotificationPermissionState();
  if (askPermission && permission === 'default' && 'Notification' in window) {
    try {
      permission = await Notification.requestPermission();
    } catch {
      // ignore
    }
  }

  // Nếu chưa cài PWA và người dùng cũng chưa chủ động bấm bật thông báo PWA thì không tự ý đăng ký
  if (!isPwa && !askPermission && permission !== 'granted') {
    return {
      ok: false,
      permission,
      message: 'Thiết bị chưa cài đặt PWA.',
    };
  }

  let pushSubscriptionJson: any = null;

  if (registration && 'pushManager' in registration && permission === 'granted') {
    try {
      pushSubscriptionJson = await ensureRealPushSubscription();
    } catch (err) {
      console.warn('[Web Push] Không tạo được Push Subscription thật:', err);
    }
  }

  const deviceId = getOrCreatePwaDeviceId();

  // Không có Push Subscription thật (FCM / Apple / Mozilla) => KHÔNG đăng ký endpoint giả lập.
  // Endpoint giả lập chỉ nhận được thông báo khi đang mở app (polling), tắt màn hình sẽ không nổ.
  if (!pushSubscriptionJson?.endpoint || !pushSubscriptionJson?.keys?.p256dh) {
    return {
      ok: false,
      permission,
      message:
        permission === 'granted'
          ? 'Thiết bị/trình duyệt này chưa hỗ trợ thông báo nền. Trên iPhone/iPad hãy "Thêm vào MH chính" rồi mở từ icon.'
          : 'Chưa được cấp quyền thông báo.',
    };
  }

  try {
    const res = await apiFetch('/api/push/subscribe', {
      method: 'POST',
      token,
      body: JSON.stringify({
        subscription: pushSubscriptionJson,
        deviceId,
        employeeId: user?.employeeId || null,
        fullName: user?.fullName || null,
        isPwaInstalled: true,
        userAgent: navigator.userAgent,
      }),
    });

    if (res.ok) {
      markPwaAsInstalled();
      try {
        localStorage.setItem(PUSH_SYNCED_ENDPOINT_KEY, pushSubscriptionJson.endpoint);
      } catch {
        // ignore
      }
      return {
        ok: true,
        permission,
        message: 'Đã bật thông báo đẩy cho ứng dụng PWA thành công!',
      };
    }
  } catch (err) {
    console.warn('Lỗi gửi đăng ký PWA Push:', err);
  }

  return {
    ok: false,
    permission,
    message: 'Không thể kết nối máy chủ thông báo.',
  };
}

export async function unsubscribePwaPush(token?: string | null): Promise<void> {
  try {
    const deviceId = getOrCreatePwaDeviceId();
    let endpoint: string | undefined;
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription().catch(() => null);
      if (sub?.endpoint) endpoint = sub.endpoint;
    }
    try {
      localStorage.removeItem(PUSH_SYNCED_ENDPOINT_KEY);
    } catch {
      // ignore
    }
    await apiFetch('/api/push/unsubscribe', {
      method: 'POST',
      token,
      body: JSON.stringify({ endpoint, deviceId }),
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export async function triggerLocalServiceWorkerNotification(payload: {
  title: string;
  body: string;
  targetUrl?: string;
  type?: string;
  tag?: string;
}) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg && reg.active) {
      reg.active.postMessage({
        type: 'SHOW_NATIVE_PWA_NOTIFICATION',
        payload,
      });
      return;
    }
    if (reg && 'showNotification' in reg) {
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: './logo.png',
        badge: './logo.png',
        tag: payload.tag || `sr-notif-${Date.now()}`,
        data: { url: payload.targetUrl || './#challenges', type: payload.type },
      });
      return;
    }
    new Notification(payload.title, {
      body: payload.body,
      icon: './logo.png',
    });
  } catch {
    // ignore
  }
}
