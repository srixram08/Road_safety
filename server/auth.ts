import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import type { UserRole } from '../src/types/ecosystem.ts';
import type { DurableStore } from './store.ts';

export const BOOTSTRAP_ADMIN_EMAIL = '71382502170.sriram@sritcbe.ac.in';

export interface VerifiedActor {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      actor?: VerifiedActor;
    }
  }
}

export type TokenVerifier = (token: string) => Promise<{
  uid: string;
  email?: string;
  name?: string;
  email_verified?: boolean;
}>;

let cachedAdminAuth: ReturnType<typeof getAuth> | null = null;

function getAdminAuth() {
  if (cachedAdminAuth) return cachedAdminAuth;
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId });
  cachedAdminAuth = getAuth(app);
  return cachedAdminAuth;
}

export const defaultTokenVerifier: TokenVerifier = async (token: string) => {
  const decoded = await getAdminAuth().verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email,
    name: decoded.name,
    email_verified: Boolean(decoded.email_verified),
  };
};

export function resolveServerRole(
  store: DurableStore,
  uid: string,
  email: string,
  emailVerified: boolean,
  displayName: string,
): UserRole {
  const normalizedEmail = email.toLowerCase();
  if (emailVerified && normalizedEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    const existing = store.db.userRoles[uid];
    if (!existing || existing.role !== 'Super Administrator') {
      store.db.userRoles[uid] = {
        uid,
        email: normalizedEmail,
        displayName,
        role: 'Super Administrator',
        updatedAt: new Date().toISOString(),
        updatedBy: 'System Bootstrap',
      };
      store.schedulePersist();
    }
    return 'Super Administrator';
  }

  const byUid = store.db.userRoles[uid];
  if (byUid) return byUid.role;

  const byEmail = Object.values(store.db.userRoles).find(
    (r) => r.email && r.email.toLowerCase() === normalizedEmail,
  );
  if (byEmail && emailVerified) {
    store.db.userRoles[uid] = {
      uid,
      email: normalizedEmail,
      displayName,
      role: byEmail.role,
      updatedAt: new Date().toISOString(),
      updatedBy: 'Email Role Sync',
    };
    store.schedulePersist();
    return byEmail.role;
  }

  // Default least-privilege role for new verified accounts; never trust client role claims.
  store.db.userRoles[uid] = {
    uid,
    email: normalizedEmail,
    displayName,
    role: 'Vehicle User',
    updatedAt: new Date().toISOString(),
    updatedBy: 'Default Registration',
  };
  store.schedulePersist();
  return 'Vehicle User';
}

export function extractBearerToken(headerValue?: string): string | null {
  if (!headerValue) return null;
  const parts = headerValue.split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  const token = parts[1].trim();
  return token.length > 0 ? token : null;
}

export function createAuthMiddleware(
  store: DurableStore,
  verifier: TokenVerifier = defaultTokenVerifier,
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return res.status(401).json({
        error: 'Authentication required. Sign in with Google to send a verified Bearer token.',
      });
    }

    try {
      const decoded = await verifier(token);
      if (!decoded?.uid) {
        return res.status(401).json({ error: 'Invalid authentication token.' });
      }
      const email = String(decoded.email || '');
      const displayName = String(decoded.name || email || decoded.uid);
      const emailVerified = Boolean(decoded.email_verified);
      const role = resolveServerRole(store, decoded.uid, email, emailVerified, displayName);

      req.actor = {
        uid: decoded.uid,
        email,
        displayName,
        emailVerified,
        role,
      };
      next();
    } catch {
      return res.status(401).json({
        error: 'Invalid or expired Firebase ID token.',
      });
    }
  };
}

export function requireRoles(
  allowed: UserRole[],
  onDenied?: (actor: VerifiedActor, path: string, allowed: UserRole[]) => void,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.actor) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowed.includes(req.actor.role)) {
      onDenied?.(req.actor, req.originalUrl, allowed);
      return res.status(403).json({
        error: `Forbidden: role "${req.actor.role}" is not permitted for this operation.`,
        requiredRoles: allowed,
      });
    }
    next();
  };
}

export function isValidDeviceIngestKey(providedHeader?: string | string[]): boolean {
  const configured = process.env.DEVICE_INGEST_KEY?.trim();
  if (!configured) return false;
  const candidate = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
  if (!candidate) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(candidate.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createTelemetryAuthMiddleware(
  store: DurableStore,
  verifier: TokenVerifier = defaultTokenVerifier,
) {
  const bearerMw = createAuthMiddleware(store, verifier);
  return async (req: Request, res: Response, next: NextFunction) => {
    if (isValidDeviceIngestKey(req.headers['x-device-key'])) {
      req.actor = {
        uid: String(req.body?.deviceId || 'hardware-device'),
        email: 'device@rapidresqx.local',
        displayName: `ESP32 Node ${String(req.body?.deviceId || 'unknown')}`,
        emailVerified: false,
        role: 'Vehicle User',
      };
      return next();
    }
    return bearerMw(req, res, next);
  };
}
