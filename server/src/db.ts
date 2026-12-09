import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface AccessTokenRecord {
  id: string;
  name: string;
  token: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ApkRecord {
  id: string;
  projectName: string;
  displayName: string;
  version: string | null;
  filename: string;
  storedFilename: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  shareCode: string;
  downloadCount: number;
  uploadedByTokenId: string | null;
  createdAt: string;
}

export interface ProjectGroup {
  projectName: string;
  displayName: string;
  latestVersion: string | null;
  latestUploadedAt: string;
  totalBuilds: number;
  apks: ApkRecord[];
}

export interface NewApkInput {
  id: string;
  projectName: string;
  displayName: string;
  version: string | null;
  filename: string;
  storedFilename: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  shareCode: string;
  uploadedByTokenId: string | null;
}

export function sanitizeProjectName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-');
}

export function generateTokenValue(): string {
  return `apkd_${crypto.randomBytes(24).toString('hex')}`;
}

export function generateShareCode(): string {
  return crypto.randomBytes(8).toString('base64url');
}

export class ApkDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS apks (
        id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        version TEXT,
        filename TEXT NOT NULL,
        stored_filename TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        notes TEXT,
        share_code TEXT NOT NULL UNIQUE,
        download_count INTEGER NOT NULL DEFAULT 0,
        uploaded_by_token_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (uploaded_by_token_id) REFERENCES tokens(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_apks_project_created
        ON apks(project_name, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_apks_share_code
        ON apks(share_code);
    `);
  }

  close(): void {
    this.db.close();
  }

  ensureDefaultToken(): { created: boolean; token: AccessTokenRecord } {
    const existing = this.listTokens();
    if (existing.length > 0) {
      return { created: false, token: existing[0] };
    }
    const token = this.createToken('Default Token');
    return { created: true, token };
  }

  listTokens(): AccessTokenRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, token, is_active, created_at, last_used_at
         FROM tokens
         ORDER BY created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map(mapTokenRow);
  }

  createToken(name: string): AccessTokenRecord {
    const id = crypto.randomUUID();
    const token = generateTokenValue();
    const createdAt = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO tokens (id, name, token, is_active, created_at)
         VALUES (?, ?, ?, 1, ?)`
      )
      .run(id, name.trim() || 'Access Token', token, createdAt);

    return {
      id,
      name: name.trim() || 'Access Token',
      token,
      isActive: true,
      createdAt,
      lastUsedAt: null,
    };
  }

  findActiveToken(rawToken: string): AccessTokenRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, token, is_active, created_at, last_used_at
         FROM tokens
         WHERE token = ? AND is_active = 1`
      )
      .get(rawToken) as Record<string, unknown> | undefined;

    if (!row) return null;
    return mapTokenRow(row);
  }

  touchTokenUsage(id: string): void {
    this.db
      .prepare(`UPDATE tokens SET last_used_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
  }

  updateToken(
    id: string,
    patch: { name?: string; isActive?: boolean }
  ): AccessTokenRecord | null {
    const existing = this.db
      .prepare(
        `SELECT id, name, token, is_active, created_at, last_used_at FROM tokens WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!existing) return null;

    const nextName =
      patch.name !== undefined ? patch.name.trim() || String(existing.name) : String(existing.name);
    const nextActive =
      patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : Number(existing.is_active);

    this.db
      .prepare(`UPDATE tokens SET name = ?, is_active = ? WHERE id = ?`)
      .run(nextName, nextActive, id);

    const updated = this.db
      .prepare(
        `SELECT id, name, token, is_active, created_at, last_used_at FROM tokens WHERE id = ?`
      )
      .get(id) as Record<string, unknown>;

    return mapTokenRow(updated);
  }

  deleteToken(id: string): boolean {
    const result = this.db.prepare(`DELETE FROM tokens WHERE id = ?`).run(id);
    return result.changes > 0;
  }

  createApk(input: NewApkInput): ApkRecord {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO apks (
          id, project_name, display_name, version, filename, stored_filename,
          file_size, sha256, notes, share_code, download_count, uploaded_by_token_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        input.id,
        input.projectName,
        input.displayName,
        input.version,
        input.filename,
        input.storedFilename,
        input.fileSize,
        input.sha256,
        input.notes,
        input.shareCode,
        input.uploadedByTokenId,
        createdAt
      );

    return {
      ...input,
      downloadCount: 0,
      createdAt,
    };
  }

  getApkById(id: string): ApkRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM apks WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapApkRow(row) : null;
  }

  getApkByShareCode(shareCode: string): ApkRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM apks WHERE share_code = ?`)
      .get(shareCode) as Record<string, unknown> | undefined;
    return row ? mapApkRow(row) : null;
  }

  listApks(filter?: { projectName?: string; query?: string }): ApkRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];

    if (filter?.projectName) {
      clauses.push('project_name = ?');
      params.push(filter.projectName);
    }

    if (filter?.query) {
      clauses.push('(project_name LIKE ? OR filename LIKE ? OR COALESCE(version, \'\') LIKE ?)');
      const like = `%${filter.query}%`;
      params.push(like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM apks ${where} ORDER BY created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapApkRow);
  }

  listProjects(query?: string): ProjectGroup[] {
    const apks = this.listApks({ query });
    const grouped = new Map<string, ProjectGroup>();

    for (const apk of apks) {
      let group = grouped.get(apk.projectName);
      if (!group) {
        group = {
          projectName: apk.projectName,
          displayName: apk.displayName,
          latestVersion: apk.version,
          latestUploadedAt: apk.createdAt,
          totalBuilds: 0,
          apks: [],
        };
        grouped.set(apk.projectName, group);
      }
      group.apks.push(apk);
      group.totalBuilds += 1;
    }

    return Array.from(grouped.values()).sort((a, b) =>
      b.latestUploadedAt.localeCompare(a.latestUploadedAt)
    );
  }

  incrementDownloadCount(id: string): void {
    this.db
      .prepare(`UPDATE apks SET download_count = download_count + 1 WHERE id = ?`)
      .run(id);
  }

  deleteApk(id: string): ApkRecord | null {
    const existing = this.getApkById(id);
    if (!existing) return null;
    this.db.prepare(`DELETE FROM apks WHERE id = ?`).run(id);
    return existing;
  }
}

function mapTokenRow(row: Record<string, unknown>): AccessTokenRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    token: String(row.token),
    isActive: Number(row.is_active) === 1,
    createdAt: String(row.created_at),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
  };
}

function mapApkRow(row: Record<string, unknown>): ApkRecord {
  return {
    id: String(row.id),
    projectName: String(row.project_name),
    displayName: String(row.display_name),
    version: row.version ? String(row.version) : null,
    filename: String(row.filename),
    storedFilename: String(row.stored_filename),
    fileSize: Number(row.file_size),
    sha256: String(row.sha256),
    notes: row.notes ? String(row.notes) : null,
    shareCode: String(row.share_code),
    downloadCount: Number(row.download_count),
    uploadedByTokenId: row.uploaded_by_token_id ? String(row.uploaded_by_token_id) : null,
    createdAt: String(row.created_at),
  };
}
