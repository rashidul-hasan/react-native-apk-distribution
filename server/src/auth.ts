import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AccessTokenRecord, ApkDatabase } from './db.js';

export interface AuthenticatedRequest extends Request {
  accessToken?: AccessTokenRecord;
  isAdmin?: boolean;
}

const SESSION_HEADER = 'x-admin-token';

export function createSessionSecret(adminPassword: string): string {
  return crypto.createHash('sha256').update(`apkd-session:${adminPassword}`).digest('hex');
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim() || null;
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  return queryToken || null;
}

export function isAdminAuthenticated(req: Request, adminPassword: string | null): boolean {
  if (!adminPassword) return true;
  const headerToken = req.headers[SESSION_HEADER];
  if (typeof headerToken !== 'string') return false;

  const expected = createSessionSecret(adminPassword);
  const actualBuf = Buffer.from(headerToken);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function requireAccessToken(db: ApkDatabase) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const rawToken = extractBearerToken(req);
    if (!rawToken) {
      res.status(401).json({ error: 'Missing access token. Provide Authorization: Bearer <token>.' });
      return;
    }

    const tokenRecord = db.findActiveToken(rawToken);
    if (!tokenRecord) {
      res.status(401).json({ error: 'Invalid or revoked access token.' });
      return;
    }

    db.touchTokenUsage(tokenRecord.id);
    req.accessToken = tokenRecord;
    next();
  };
}

export function requireTokenOrAdmin(db: ApkDatabase, adminPassword: string | null) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const rawToken = extractBearerToken(req);
    if (rawToken) {
      const tokenRecord = db.findActiveToken(rawToken);
      if (tokenRecord) {
        db.touchTokenUsage(tokenRecord.id);
        req.accessToken = tokenRecord;
        next();
        return;
      }
      res.status(401).json({ error: 'Invalid or revoked access token.' });
      return;
    }

    if (isAdminAuthenticated(req, adminPassword)) {
      req.isAdmin = true;
      next();
      return;
    }

    res.status(401).json({ error: 'Authentication required.' });
  };
}

export function requireAdmin(adminPassword: string | null) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (isAdminAuthenticated(req, adminPassword)) {
      req.isAdmin = true;
      next();
      return;
    }
    res.status(401).json({ error: 'Admin authentication required.' });
  };
}
