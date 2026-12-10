import * as Application from 'expo-application';
import { Directory, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';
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

export class DownloadCancelledError extends Error {
  constructor() {
    super('Download cancelled.');
    this.name = 'DownloadCancelledError';
  }
}

export interface ActiveDownloadHandle {
  promise: Promise<void>;
  cancel: () => void;
}

function getApksCacheDir(): Directory {
  return new Directory(Paths.cache, 'apks');
}

function safeDeleteFile(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors
  }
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

export async function deleteServerApk(
  conn: ServerConnection,
  apkId: string,
  filename?: string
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

  if (filename) {
    safeDeleteFile(new File(getApksCacheDir(), filename));
  }
}

export function getCachedApksSizeBytes(): number {
  const dir = getApksCacheDir();
  if (!dir.exists) return 0;
  try {
    return dir.size ?? 0;
  } catch {
    return 0;
  }
}

export function clearCachedApks(): void {
  const dir = getApksCacheDir();
  if (!dir.exists) return;
  try {
    dir.delete();
  } catch {
    // Ignore cleanup errors
  }
}

export function startApkDownloadAndInstall(
  conn: ServerConnection,
  apk: ApkItem,
  onProgress: (fraction: number) => void
): ActiveDownloadHandle {
  const controller = new AbortController();
  let cancelled = false;
  let task: ReturnType<typeof File.createDownloadTask> | null = null;
  const apksDir = getApksCacheDir();
  const targetFile = new File(apksDir, apk.filename);

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    try {
      task?.cancel();
    } catch {
      // Ignore if already finished/cancelled
    }
    controller.abort();
    safeDeleteFile(targetFile);
  };

  const promise = (async () => {
    if (Platform.OS !== 'android') {
      throw new Error('APK installation is only supported on Android devices.');
    }

    if (!apksDir.exists) {
      apksDir.create({ idempotent: true });
    }

    safeDeleteFile(targetFile);

    const downloadUrl = `${conn.serverUrl}${apk.downloadPath}`;
    task = File.createDownloadTask(downloadUrl, targetFile, {
      headers: {
        Authorization: `Bearer ${conn.token}`,
      },
      signal: controller.signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (!cancelled && totalBytes > 0) {
          onProgress(Math.min(1, bytesWritten / totalBytes));
        }
      },
    });

    try {
      const downloadedFile = await task.downloadAsync();
      if (cancelled) {
        safeDeleteFile(targetFile);
        throw new DownloadCancelledError();
      }
      if (!downloadedFile) {
        throw new Error('Download did not complete.');
      }
      onProgress(1);

      const FLAG_GRANT_READ_URI_PERMISSION = 1;
      const FLAG_ACTIVITY_NEW_TASK = 268435456;

      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: downloadedFile.contentUri,
        flags: FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
        type: 'application/vnd.android.package-archive',
      });
    } catch (err) {
      if (cancelled) {
        safeDeleteFile(targetFile);
        throw new DownloadCancelledError();
      }
      safeDeleteFile(targetFile);
      throw err;
    }
  })();

  return { promise, cancel };
}

export async function openUnknownSourcesSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const packageId = Application.applicationId;
  await IntentLauncher.startActivityAsync(
    IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES,
    packageId ? { data: `package:${packageId}` } : {}
  );
}
