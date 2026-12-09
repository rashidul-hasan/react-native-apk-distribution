import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import {
  type AuthenticatedRequest,
  createSessionSecret,
  isAdminAuthenticated,
  requireAccessToken,
  requireAdmin,
  requireTokenOrAdmin,
} from './auth.js';
import { getLanUrls, type ServerConfig } from './config.js';
import {
  ApkDatabase,
  type ApkRecord,
  generateShareCode,
  sanitizeProjectName,
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppContext {
  app: express.Express;
  db: ApkDatabase;
  config: ServerConfig;
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeApk(req: Request, apk: ApkRecord) {
  const origin = `${req.protocol}://${req.get('host')}`;
  return {
    id: apk.id,
    projectName: apk.projectName,
    displayName: apk.displayName,
    version: apk.version,
    filename: apk.filename,
    fileSize: apk.fileSize,
    sha256: apk.sha256,
    notes: apk.notes,
    shareCode: apk.shareCode,
    downloadCount: apk.downloadCount,
    createdAt: apk.createdAt,
    downloadPath: `/api/apks/${apk.id}/download`,
    sharePath: `/s/${apk.shareCode}`,
    shareUrl: `${origin}/s/${apk.shareCode}`,
  };
}

export function createApp(config: ServerConfig): AppContext {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.apksDir, { recursive: true });

  const tmpUploadDir = path.join(config.dataDir, 'tmp');
  fs.mkdirSync(tmpUploadDir, { recursive: true });

  const db = new ApkDatabase(config.dbPath);
  const defaultTokenResult = db.ensureDefaultToken();
  if (defaultTokenResult.created) {
    console.log(`\n  [APK-Dist] Created initial access token: ${defaultTokenResult.token.token}\n`);
  }

  const app = express();
  app.set('trust proxy', true);
  app.use(cors());
  app.use(express.json());

  const upload = multer({
    dest: tmpUploadDir,
    limits: {
      fileSize: config.maxUploadBytes,
    },
    fileFilter: (_req, file, cb) => {
      if (!file.originalname.toLowerCase().endsWith('.apk')) {
        cb(new Error('Only .apk files are allowed.'));
        return;
      }
      cb(null, true);
    },
  });

  // ── Health & Auth ──────────────────────────────────────────────────────────

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'apk-distribution-server', version: '1.0.0' });
  });

  app.get('/api/auth/status', (req, res) => {
    res.json({
      requiresAdminPassword: Boolean(config.adminPassword),
      authenticated: isAdminAuthenticated(req, config.adminPassword),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!config.adminPassword) {
      res.json({ ok: true, token: null });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const actualBuf = Buffer.from(password);
    const expectedBuf = Buffer.from(config.adminPassword);

    if (
      actualBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(actualBuf, expectedBuf)
    ) {
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }

    res.json({
      ok: true,
      token: createSessionSecret(config.adminPassword),
    });
  });

  // ── Server Info & QR ───────────────────────────────────────────────────────

  app.get('/api/server-info', requireTokenOrAdmin(db, config.adminPassword), (req, res) => {
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    const lanUrls = getLanUrls(config.port);
    const isLocalhost =
      req.hostname === 'localhost' || req.hostname === '127.0.0.1' || req.hostname === '::1';

    const recommendedUrl = isLocalhost && lanUrls.length > 0 ? lanUrls[0] : requestOrigin;

    res.json({
      port: config.port,
      requestOrigin,
      lanUrls,
      recommendedUrl,
    });
  });

  app.get('/api/qr', requireAdmin(config.adminPassword), async (req, res) => {
    const serverUrl =
      typeof req.query.serverUrl === 'string' ? req.query.serverUrl.trim().replace(/\/+$/, '') : '';
    const tokenId = typeof req.query.tokenId === 'string' ? req.query.tokenId.trim() : '';

    const tokens = db.listTokens().filter((t) => t.isActive);
    const chosenToken = tokenId
      ? tokens.find((t) => t.id === tokenId)
      : tokens[0];

    if (!chosenToken) {
      res.status(400).json({ error: 'No active access token available.' });
      return;
    }

    const lanUrls = getLanUrls(config.port);
    const fallbackOrigin = `${req.protocol}://${req.get('host')}`;
    const resolvedUrl = serverUrl || lanUrls[0] || fallbackOrigin;

    const payload = JSON.stringify({
      type: 'apk-dist-connect',
      serverUrl: resolvedUrl,
      token: chosenToken.token,
    });

    const dataUrl = await QRCode.toDataURL(payload, {
      margin: 2,
      width: 320,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });

    res.json({
      payload,
      serverUrl: resolvedUrl,
      tokenId: chosenToken.id,
      tokenName: chosenToken.name,
      dataUrl,
    });
  });

  // ── Access Token Management ────────────────────────────────────────────────

  app.get('/api/tokens', requireAdmin(config.adminPassword), (_req, res) => {
    res.json({ tokens: db.listTokens() });
  });

  app.post('/api/tokens', requireAdmin(config.adminPassword), (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Token name is required.' });
      return;
    }
    const token = db.createToken(name);
    res.status(201).json({ token });
  });

  app.patch('/api/tokens/:id', requireAdmin(config.adminPassword), (req, res) => {
    const patch: { name?: string; isActive?: boolean } = {};
    if (typeof req.body?.name === 'string') patch.name = req.body.name;
    if (typeof req.body?.isActive === 'boolean') patch.isActive = req.body.isActive;

    const updated = db.updateToken(req.params.id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Token not found.' });
      return;
    }
    res.json({ token: updated });
  });

  app.delete('/api/tokens/:id', requireAdmin(config.adminPassword), (req, res) => {
    const deleted = db.deleteToken(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Token not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // ── Verify Token (used by mobile app & CLI) ────────────────────────────────

  app.get('/api/verify', requireAccessToken(db), (req: AuthenticatedRequest, res) => {
    res.json({
      ok: true,
      tokenName: req.accessToken?.name ?? 'Unknown',
    });
  });

  // ── APK Upload & Listing ───────────────────────────────────────────────────

  app.post(
    '/api/apks/upload',
    requireAccessToken(db),
    upload.single('apk'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'APK file is required in form field "apk".' });
          return;
        }

        const projectName =
          typeof req.body?.projectName === 'string' ? req.body.projectName.trim() : '';
        if (!projectName) {
          fs.rmSync(req.file.path, { force: true });
          res.status(400).json({ error: '"projectName" (from package.json name) is required.' });
          return;
        }

        const displayName = sanitizeProjectName(projectName);
        const version =
          typeof req.body?.version === 'string' && req.body.version.trim()
            ? req.body.version.trim()
            : null;
        const notes =
          typeof req.body?.notes === 'string' && req.body.notes.trim()
            ? req.body.notes.trim()
            : null;

        const requestedName =
          typeof req.body?.filename === 'string' && req.body.filename.trim()
            ? path.basename(req.body.filename.trim())
            : path.basename(req.file.originalname);

        const safeFilename = requestedName.toLowerCase().endsWith('.apk')
          ? requestedName.replace(/[^a-zA-Z0-9._-]/g, '-')
          : `${requestedName.replace(/[^a-zA-Z0-9._-]/g, '-')}.apk`;

        const id = crypto.randomUUID();
        const storedFilename = `${id}-${safeFilename}`;
        const destPath = path.join(config.apksDir, storedFilename);

        fs.renameSync(req.file.path, destPath);
        const sha256 = await computeFileSha256(destPath);

        const created = db.createApk({
          id,
          projectName,
          displayName,
          version,
          filename: safeFilename,
          storedFilename,
          fileSize: req.file.size,
          sha256,
          notes,
          shareCode: generateShareCode(),
          uploadedByTokenId: req.accessToken?.id ?? null,
        });

        res.status(201).json({
          apk: serializeApk(req, created),
        });
      } catch (err) {
        if (req.file?.path) {
          fs.rmSync(req.file.path, { force: true });
        }
        next(err);
      }
    }
  );

  app.get('/api/projects', requireTokenOrAdmin(db, config.adminPassword), (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    const projects = db.listProjects(query).map((group) => ({
      projectName: group.projectName,
      displayName: group.displayName,
      latestVersion: group.latestVersion,
      latestUploadedAt: group.latestUploadedAt,
      totalBuilds: group.totalBuilds,
      apks: group.apks.map((apk) => serializeApk(req, apk)),
    }));

    res.json({ projects });
  });

  app.get('/api/apks', requireTokenOrAdmin(db, config.adminPassword), (req, res) => {
    const projectName =
      typeof req.query.projectName === 'string' ? req.query.projectName.trim() : undefined;
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    const apks = db.listApks({ projectName, query }).map((apk) => serializeApk(req, apk));
    res.json({ apks });
  });

  app.get(
    '/api/apks/:id/download',
    requireTokenOrAdmin(db, config.adminPassword),
    (req, res) => {
      const apk = db.getApkById(req.params.id);
      if (!apk) {
        res.status(404).json({ error: 'APK not found.' });
        return;
      }

      const filePath = path.join(config.apksDir, apk.storedFilename);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'APK binary missing on disk.' });
        return;
      }

      db.incrementDownloadCount(apk.id);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
      res.setHeader('Content-Length', String(apk.fileSize));
      fs.createReadStream(filePath).pipe(res);
    }
  );

  app.delete('/api/apks/:id', requireTokenOrAdmin(db, config.adminPassword), (req, res) => {
    const deleted = db.deleteApk(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'APK not found.' });
      return;
    }
    const filePath = path.join(config.apksDir, deleted.storedFilename);
    fs.rmSync(filePath, { force: true });
    res.json({ ok: true });
  });

  // ── Public Client Share Page & Download ────────────────────────────────────

  app.get('/s/:shareCode', (req, res) => {
    const apk = db.getApkByShareCode(req.params.shareCode);
    if (!apk) {
      res.status(404).send('<h1>Build not found</h1>');
      return;
    }

    const downloadUrl = `/s/${encodeURIComponent(apk.shareCode)}/download`;
    const uploadedDate = new Date(apk.createdAt).toLocaleString();

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(apk.projectName)} — Download APK</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #f8fafc; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
      .card { background: #1e293b; border: 1px solid #334155; border-radius: 16px; max-width: 440px; width: 100%; padding: 28px; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
      .badge { display: inline-block; background: #064e3b; color: #34d399; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; margin-bottom: 12px; }
      h1 { margin: 0 0 6px; font-size: 22px; word-break: break-word; }
      .filename { color: #94a3b8; font-size: 14px; margin-bottom: 20px; word-break: break-all; }
      .meta { background: #0f172a; border-radius: 10px; padding: 14px; font-size: 13px; display: grid; gap: 8px; margin-bottom: 22px; }
      .row { display: flex; justify-content: space-between; gap: 12px; }
      .label { color: #94a3b8; }
      .btn { display: block; text-align: center; background: #10b981; color: #022c22; font-weight: 700; text-decoration: none; padding: 14px 18px; border-radius: 10px; font-size: 16px; }
      .btn:hover { background: #34d399; }
      .notes { margin-top: 16px; font-size: 13px; color: #cbd5e1; border-top: 1px solid #334155; padding-top: 12px; }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="badge">Android Release APK</div>
      <h1>${escapeHtml(apk.projectName)}</h1>
      <div class="filename">${escapeHtml(apk.filename)}</div>
      <div class="meta">
        <div class="row"><span class="label">Version</span><span>${escapeHtml(apk.version || '—')}</span></div>
        <div class="row"><span class="label">Size</span><span>${escapeHtml(formatBytes(apk.fileSize))}</span></div>
        <div class="row"><span class="label">Uploaded</span><span>${escapeHtml(uploadedDate)}</span></div>
        <div class="row"><span class="label">SHA-256</span><span>${escapeHtml(apk.sha256.slice(0, 12))}…</span></div>
      </div>
      <a class="btn" href="${downloadUrl}">Download APK</a>
      ${apk.notes ? `<div class="notes"><strong>Notes:</strong> ${escapeHtml(apk.notes)}</div>` : ''}
    </main>
  </body>
</html>`);
  });

  app.get('/s/:shareCode/download', (req, res) => {
    const apk = db.getApkByShareCode(req.params.shareCode);
    if (!apk) {
      res.status(404).send('Build not found');
      return;
    }

    const filePath = path.join(config.apksDir, apk.storedFilename);
    if (!fs.existsSync(filePath)) {
      res.status(404).send('APK binary missing');
      return;
    }

    db.incrementDownloadCount(apk.id);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
    res.setHeader('Content-Length', String(apk.fileSize));
    fs.createReadStream(filePath).pipe(res);
  });

  // ── Serve Built Web UI ─────────────────────────────────────────────────────

  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/s/')) {
        next();
        return;
      }
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  // ── Error Handler ──────────────────────────────────────────────────────────

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err.message || 'Internal server error' });
  });

  return { app, db, config };
}
