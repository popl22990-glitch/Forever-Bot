import { auth } from './firebase';

const SESSION_STORAGE_KEY = 'foreverbot_client_session_id';
const DEFAULT_REMOTE_API_ORIGIN =
  'https://ais-pre-gmelaw7q2e4kyxaxpwkokq-1002569248098.asia-southeast1.run.app';
const FIREBASE_HOSTING_HOSTS = new Set([
  'gen-lang-client-0250089335.web.app',
  'gen-lang-client-0250089335.firebaseapp.com',
]);

export function getApiBaseUrl(): string {
  const configured = String(import.meta.env?.VITE_API_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (configured) return configured;

  if (typeof window !== 'undefined' && FIREBASE_HOSTING_HOSTS.has(window.location.hostname)) {
    return DEFAULT_REMOTE_API_ORIGIN;
  }
  return '';
}

export function resolveApiUrl(input: string): string {
  if (!input) return input;
  if (/^(https?:\/\/|blob:|data:)/i.test(input)) return input;
  const base = getApiBaseUrl();
  if (!base) return input;
  if (input.startsWith('/')) return `${base}${input}`;
  return `${base}/${input}`;
}

export function resolveWsUrl(pathWithQuery: string): string {
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const base = getApiBaseUrl();
  if (base) {
    const parsed = new URL(base);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}${cleanPath}`;
  }
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}${cleanPath}`;
  }
  return cleanPath;
}

export function getClientSessionId(): string {
  if (typeof window === 'undefined') return 'sess_ssr';
  try {
    let existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!existing || !/^[a-zA-Z0-9_\-]{6,128}$/.test(existing)) {
      const rand =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '')
          : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      existing = `sess_${rand}`;
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return `sess_${Date.now().toString(36)}`;
  }
}

export function resetClientSessionId(): string {
  if (typeof window === 'undefined') return 'sess_ssr';
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
  return getClientSessionId();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  const headers = new Headers(init.headers || {});
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Session-Id', getClientSessionId());
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const targetUrl = resolveApiUrl(input);
  const res = await fetch(targetUrl, { ...init, headers });
  if (typeof window !== 'undefined' && (res.status === 401 || res.status === 503)) {
    try {
      const clone = res.clone();
      const json = (await clone.json()) as { code?: string; error?: string };
      if (res.status === 401 && json?.code === 'SESSION_REVOKED') {
        window.dispatchEvent(
          new CustomEvent('foreverbot:session-revoked', {
            detail: { message: json.error || 'Session revoked by Administrator.' },
          })
        );
      } else if (res.status === 503 && json?.code === 'MAINTENANCE_MODE') {
        window.dispatchEvent(
          new CustomEvent('foreverbot:maintenance', {
            detail: { message: json.error || 'System maintenance active.' },
          })
        );
      }
    } catch {
      // Ignore non-JSON bodies
    }
  }
  return res;
}

export async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    if (!res.ok) {
      throw new Error(`API returned HTTP ${res.status} with an empty response.`);
    }
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(`API endpoint error (HTTP ${res.status}): ${snippet}`);
  }
}

export async function prepareImageForAssetUpload(file: File): Promise<{
  mimeType: string;
  dataBase64: string;
  fileName: string;
}> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const fileMime = (file.type || '').toLowerCase();
  if (!allowed.includes(fileMime)) {
    throw new Error('Only PNG, JPEG, WEBP, or GIF images are supported.');
  }

  // If GIF or small PNG/JPG/WEBP under 450 KB, read directly without losing animation
  if (file.size <= 450 * 1024) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected image file.'));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.split(',')[1] || '';
    return { mimeType: fileMime, dataBase64: base64, fileName: file.name };
  }

  // Compress larger photos cleanly via canvas so they always persist inside database limits
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected image.'));
      el.src = imgUrl;
    });

    const maxDim = 1280;
    let width = img.naturalWidth || 800;
    let height = img.naturalHeight || 800;
    if (width > maxDim || height > maxDim) {
      const scale = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processor unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    const outMime = fileMime === 'image/png' ? 'image/png' : 'image/jpeg';
    let quality = 0.85;
    let dataUrl = canvas.toDataURL(outMime, quality);

    if (outMime === 'image/png' && dataUrl.length > 760_000) {
      // Fallback to JPEG if PNG stays too large for Firestore document
      dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    } else {
      while (dataUrl.length > 760_000 && quality > 0.4) {
        quality -= 0.12;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
    }

    const finalMime = dataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64 || base64.length > 860_000) {
      throw new Error('Compressed image is still too large. Please choose an image under 2 MB.');
    }
    return { mimeType: finalMime, dataBase64: base64, fileName: file.name };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}
