const RAW_API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
const RAW_STORAGE_ORIGIN = (import.meta.env.VITE_API_ORIGIN || '').trim().replace(/\/+$/, '');

export const API_BASE_URL = RAW_API_BASE;

function resolveApiEndpoint(path: string): string {
  const trimmed = String(path || '').trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!API_BASE_URL) return trimmed;
  if (trimmed.startsWith('/')) {
    return `${API_BASE_URL}${trimmed}`;
  }
  return `${API_BASE_URL}/${trimmed}`;
}

export function resolveMediaUrl(url?: string | null, fallbackUrl?: string): string {
  const trimmed = String(url || '').trim();
  const target = trimmed || String(fallbackUrl || '').trim();
  if (!target) return '';
  if (/^(https?:|data:|blob:)/i.test(target)) {
    return target;
  }
  const normalized = target.startsWith('/uploads/') ? `/api${target}` : target;
  const origin = API_BASE_URL || RAW_STORAGE_ORIGIN;
  if (origin && normalized.startsWith('/')) {
    return `${origin}${normalized}`;
  }
  return normalized;
}

const LEGACY_STORAGE_KEYS = [
  'sr_guest_mode',
  'speakright_guest_mode',
  'speakright_mock_db',
  'speakright_local_fallback_db',
  'speakright_fallback_challenges',
];

export function cleanupLegacyClientStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_STORAGE_KEYS) {
      window.localStorage?.removeItem(key);
    }
    window.sessionStorage?.removeItem('sr_guest_mode');
  } catch {
    // Ignore storage quota/security errors
  }
}

export interface ApiFetchOptions extends RequestInit {
  token?: string | null;
}

function buildGatewayFallbackResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function apiFetch(path: string, options: ApiFetchOptions = {}): Promise<Response> {
  const { token, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders || {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const isFormData = typeof FormData !== 'undefined' && rest.body instanceof FormData;
  if (!isFormData && rest.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const url = resolveApiEndpoint(path);

  try {
    const response = await window.fetch(url, {
      ...rest,
      headers,
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok && response.status >= 500 && !contentType.includes('application/json')) {
      return buildGatewayFallbackResponse(
        response.status,
        'Server is temporarily unavailable. Please try again in a moment.',
      );
    }

    return response;
  } catch {
    return buildGatewayFallbackResponse(
      503,
      'Network connection failed. Please check your internet connection.',
    );
  }
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await window.fetch(dataUrl);
  return res.blob();
}

export interface UploadMediaResult {
  url: string;
  filename?: string;
  size?: number;
}

export async function uploadMediaFile(
  fileOrBlob: Blob,
  filename: string,
  token: string,
): Promise<UploadMediaResult> {
  const formData = new FormData();
  formData.append('file', fileOrBlob, filename);

  const res = await apiFetch('/api/admin/upload-media', {
    method: 'POST',
    token,
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    throw new Error(data?.error || 'Upload failed');
  }
  return data as UploadMediaResult;
}
