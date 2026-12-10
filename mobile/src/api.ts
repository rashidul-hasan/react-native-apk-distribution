import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';
import {
  ApkDownloadManager,
  isDownloadManagerAvailable,
  type LocalCacheSummary,
  type NativeDownloadStatus,
} from '../modules/apk-download-manager';
import type { ServerConnection } from './storage';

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

export function parseQrPayload(raw: string): ServerConnection | null {
  try {
    const parsed = JSON.parse(raw) as {
      type?: string;
      serverUrl?: string;
      token?: string;
    };
    if (
      parsed &&
      typeof parsed.serverUrl === 'string' &&
      /^https?:\/\/.+/.test(parsed.serverUrl.trim()) &&
      typeof parsed.token === 'string' &&
      parsed.token.trim()
    ) {
      return {
        serverUrl: parsed.serverUrl.trim().replace(/\/+$/, ''),
        token: parsed.token.trim(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyConnection(conn: ServerConnection): Promise<{ tokenName: string }> {
  const res = await fetch(`${conn.serverUrl}/api/verify`, {
    headers: {
      Authorization: `Bearer ${conn.token}`,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Server returned ${res.status}`);
  }
  return res.json() as Promise<{ tokenName: string }>;
}

export async function fetchProjects(
  conn: ServerConnection,
  query?: string
): Promise<ProjectGroup[]> {
  const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  const res = await fetch(`${conn.serverUrl}/api/projects${qs}`, {
    headers: {
      Authorization: `Bearer ${conn.token}`,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Failed to load projects (${res.status})`);
  }
  const data = (await res.json()) as { projects: ProjectGroup[] };
  return data.projects;
}

export async function enqueueBackgroundApkDownload(
  conn: ServerConnection,
  apk: ApkItem
): Promise<string> {
  if (Platform.OS !== 'android') {
    throw new Error('APK download and installation is only supported on Android devices.');
  }
  if (!isDownloadManagerAvailable()) {
    throw new Error(
      'Native ApkDownloadManager module is not linked. Rebuild the app with npx expo prebuild --platform android.'
    );
  }

  const downloadUrl = `${conn.serverUrl}${apk.downloadPath}`;
  const title = apk.filename;
  const description = `${apk.projectName}${apk.version ? ` v${apk.version}` : ''} — APK Dist`;

  return ApkDownloadManager.enqueueDownload(
    downloadUrl,
    conn.token,
    apk.filename,
    title,
    description
  );
}

export async function getDownloadStatus(downloadId: string): Promise<NativeDownloadStatus> {
  if (!isDownloadManagerAvailable()) {
    return { status: 'missing' };
  }
  return ApkDownloadManager.getDownloadStatus(downloadId);
}

export async function cancelBackgroundDownload(downloadId: string): Promise<void> {
  if (!isDownloadManagerAvailable()) return;
  await ApkDownloadManager.cancelDownload(downloadId);
}

export async function installDownloadedById(downloadId: string): Promise<void> {
  await ApkDownloadManager.installDownload(downloadId);
}

export async function installLocalApk(filename: string): Promise<void> {
  await ApkDownloadManager.installLocalFile(filename);
}

export async function deleteLocalApkOnly(filename: string): Promise<void> {
  if (!isDownloadManagerAvailable()) return;
  await ApkDownloadManager.deleteLocalApk(filename);
}

export async function deleteApkFromServerAndPhone(
  conn: ServerConnection,
  apkId: string,
  filename: string
): Promise<void> {
  const res = await fetch(`${conn.serverUrl}/api/apks/${encodeURIComponent(apkId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${conn.token}`,
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Failed to delete APK (${res.status})`);
  }

  if (isDownloadManagerAvailable()) {
    await ApkDownloadManager.deleteLocalApk(filename);
  }
}

export async function getLocalCacheSummary(): Promise<LocalCacheSummary> {
  if (!isDownloadManagerAvailable()) {
    return { fileCount: 0, totalBytes: 0, files: [] };
  }
  return ApkDownloadManager.getLocalCacheSummary();
}

export async function clearAllLocalApks(): Promise<void> {
  if (!isDownloadManagerAvailable()) return;
  await ApkDownloadManager.clearLocalCache();
}

export async function openUnknownSourcesSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const packageId = Application.applicationId;
  await IntentLauncher.startActivityAsync(
    IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES,
    packageId ? { data: `package:${packageId}` } : {}
  );
}
