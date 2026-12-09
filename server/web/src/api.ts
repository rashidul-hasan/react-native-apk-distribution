export interface ApkItem {
  id: string;
  projectName: string;
  displayName: string;
  version: string | null;
  filename: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  shareCode: string;
  downloadCount: number;
  createdAt: string;
  downloadPath: string;
  sharePath: string;
  shareUrl: string;
}

export interface ProjectGroup {
  projectName: string;
  displayName: string;
  latestVersion: string | null;
  latestUploadedAt: string;
  totalBuilds: number;
  apks: ApkItem[];
}

export interface AccessToken {
  id: string;
  name: string;
  token: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ServerInfo {
  port: number;
  requestOrigin: string;
  lanUrls: string[];
  recommendedUrl: string;
}

export interface QrResponse {
  payload: string;
  serverUrl: string;
  tokenId: string;
  tokenName: string;
  dataUrl: string;
}

const ADMIN_STORAGE_KEY = 'apk_dist_admin_token';

export function getStoredAdminToken(): string | null {
  return localStorage.getItem(ADMIN_STORAGE_KEY);
}

export function setStoredAdminToken(token: string | null): void {
  if (token) {
    localStorage.setItem(ADMIN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(ADMIN_STORAGE_KEY);
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const adminToken = getStoredAdminToken();
  if (adminToken) {
    headers.set('x-admin-token', adminToken);
  }

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getAuthStatus: () =>
    request<{ requiresAdminPassword: boolean; authenticated: boolean }>('/api/auth/status'),

  login: (password: string) =>
    request<{ ok: boolean; token: string | null }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }),

  getServerInfo: () => request<ServerInfo>('/api/server-info'),

  getProjects: (query?: string) => {
    const qs = query ? `?q=${encodeURIComponent(query)}` : '';
    return request<{ projects: ProjectGroup[] }>(`/api/projects${qs}`);
  },

  deleteApk: (id: string) =>
    request<{ ok: boolean }>(`/api/apks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getTokens: () => request<{ tokens: AccessToken[] }>('/api/tokens'),

  createToken: (name: string) =>
    request<{ token: AccessToken }>('/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  updateToken: (id: string, patch: { name?: string; isActive?: boolean }) =>
    request<{ token: AccessToken }>(`/api/tokens/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteToken: (id: string) =>
    request<{ ok: boolean }>(`/api/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getQr: (serverUrl?: string, tokenId?: string) => {
    const params = new URLSearchParams();
    if (serverUrl) params.set('serverUrl', serverUrl);
    if (tokenId) params.set('tokenId', tokenId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request<QrResponse>(`/api/qr${qs}`);
  },
};
