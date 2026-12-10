import { requireOptionalNativeModule } from 'expo-modules-core';

export type NativeDownloadState =
  | 'pending'
  | 'running'
  | 'paused'
  | 'successful'
  | 'failed'
  | 'missing';

export interface NativeDownloadStatus {
  status: NativeDownloadState;
  bytesDownloaded?: number;
  totalBytes?: number;
  reason?: number;
  localUri?: string | null;
  contentUri?: string | null;
}

export interface LocalApkInfo {
  exists: boolean;
  sizeBytes: number;
}

export interface LocalCacheSummary {
  fileCount: number;
  totalBytes: number;
  files: string[];
}

interface ApkDownloadManagerNative {
  enqueueDownload(
    url: string,
    token: string,
    filename: string,
    title: string,
    description: string
  ): Promise<string>;
  getDownloadStatus(downloadId: string): Promise<NativeDownloadStatus>;
  cancelDownload(downloadId: string): Promise<boolean>;
  installDownload(downloadId: string): Promise<boolean>;
  installLocalFile(filename: string): Promise<boolean>;
  getLocalApkInfo(filename: string): Promise<LocalApkInfo>;
  deleteLocalApk(filename: string): Promise<boolean>;
  getLocalCacheSummary(): Promise<LocalCacheSummary>;
  clearLocalCache(): Promise<number>;
}

const Native = requireOptionalNativeModule<ApkDownloadManagerNative>('ApkDownloadManager');

export function isDownloadManagerAvailable(): boolean {
  return Native !== null;
}

function getModule(): ApkDownloadManagerNative {
  if (!Native) {
    throw new Error(
      'ApkDownloadManager native module is unavailable. Rebuild the Android app with npx expo prebuild / expo run:android.'
    );
  }
  return Native;
}

export const ApkDownloadManager = {
  enqueueDownload: (
    url: string,
    token: string,
    filename: string,
    title: string,
    description: string
  ) => getModule().enqueueDownload(url, token, filename, title, description),

  getDownloadStatus: (downloadId: string) => getModule().getDownloadStatus(downloadId),
  cancelDownload: (downloadId: string) => getModule().cancelDownload(downloadId),
  installDownload: (downloadId: string) => getModule().installDownload(downloadId),
  installLocalFile: (filename: string) => getModule().installLocalFile(filename),
  getLocalApkInfo: (filename: string) => getModule().getLocalApkInfo(filename),
  deleteLocalApk: (filename: string) => getModule().deleteLocalApk(filename),
  getLocalCacheSummary: () => getModule().getLocalCacheSummary(),
  clearLocalCache: () => getModule().clearLocalCache(),
};
