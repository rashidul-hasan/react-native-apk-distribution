import os from 'node:os';
import path from 'node:path';

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  apksDir: string;
  dbPath: string;
  adminPassword: string | null;
  maxUploadBytes: number;
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.DATA_DIR ?? path.join(process.cwd(), 'data')
  );
  const apksDir = overrides.apksDir ?? path.join(dataDir, 'apks');
  const dbPath = overrides.dbPath ?? path.join(dataDir, 'apk-dist.sqlite');

  return {
    port: overrides.port ?? Number(process.env.PORT ?? 4000),
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    dataDir,
    apksDir,
    dbPath,
    adminPassword:
      overrides.adminPassword !== undefined
        ? overrides.adminPassword
        : process.env.ADMIN_PASSWORD?.trim() || null,
    maxUploadBytes:
      overrides.maxUploadBytes ??
      Number(process.env.MAX_UPLOAD_MB ?? 500) * 1024 * 1024,
  };
}

export function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const urls: string[] = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }

  return urls;
}
