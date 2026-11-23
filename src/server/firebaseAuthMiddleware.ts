import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getServerFirebaseConfig } from './firebaseConfig.ts';

export interface WorkspaceIdentity {
  uid: string;
  email?: string;
  iat?: number;
  authTime?: number;
}

export interface AuthRequest extends Request {
  user?: WorkspaceIdentity;
  sessionId?: string;
}

export type TokenVerifier = (token: string) => Promise<WorkspaceIdentity>;

export interface RequireAuthOptions {
  onAuthFailure?: (req: Request, reason: string) => void;
  isSessionRevoked?: (uid: string, sessionId?: string, tokenIatSec?: number) => Promise<boolean> | boolean;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && certCache && Date.now() < certCache.expiresAtMs) {
    return certCache.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    if (certCache) return certCache.certs;
    throw new Error(`Unable to fetch Google public keys (HTTP ${res.status})`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 21600) : 3600;
  certCache = {
    certs,
    expiresAtMs: Date.now() + maxAgeSec * 1000,
  };
  return certs;
}

/**
 * Full cryptographic RS256 verification of Firebase ID Tokens against Google's
 * official securetoken x509 certificates. Works in both Node and serverless environments.
 */
export async function verifyFirebaseJwtWithGoogleCerts(
  token: string
): Promise<WorkspaceIdentity> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    user_id?: string;
    email?: string;
    email_verified?: boolean;
    exp?: number;
    iat?: number;
    auth_time?: number;
  };

  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid token encoding.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signature algorithm.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Unknown signing key ID.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBuf = Buffer.from(signatureB64, 'base64url');
  const isValidSig = verifier.verify(pem, signatureBuf);
  if (!isValidSig) {
    throw new Error('Invalid token cryptographic signature.');
  }

  const { projectId } = getServerFirebaseConfig();
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new Error('Session token has expired. Please sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }

  const uid = payload.sub || payload.user_id || '';
  if (!uid || uid.length > 128) {
    throw new Error('Invalid user subject claim.');
  }
  if (payload.email_verified !== true) {
    throw new Error('Verified Google email is required.');
  }

  return {
    uid,
    email: payload.email,
    iat: payload.iat,
    authTime: payload.auth_time,
  };
}

export function createRequireAuth(
  verifyToken?: TokenVerifier,
  options: RequireAuthOptions = {}
) {
  const effectiveVerifier: TokenVerifier = verifyToken ?? verifyFirebaseJwtWithGoogleCerts;

  return async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';

    if (!token) {
      options.onAuthFailure?.(req, 'Missing sign-in token');
      res.status(401).json({ ok: false, error: 'Unauthorized: Missing sign-in token.' });
      return;
    }

    try {
      const identity = await effectiveVerifier(token);
      const rawSessionId = String(req.headers['x-session-id'] || '').trim().slice(0, 128);
      const sessionId = /^[a-zA-Z0-9_\-]{6,128}$/.test(rawSessionId) ? rawSessionId : undefined;

      if (options.isSessionRevoked) {
        const revoked = await options.isSessionRevoked(identity.uid, sessionId, identity.iat);
        if (revoked) {
          options.onAuthFailure?.(req, `Revoked session blocked (${identity.email || identity.uid})`);
          res.status(401).json({
            ok: false,
            code: 'SESSION_REVOKED',
            error: 'Your session has been terminated by an Administrator. Please sign in again.',
          });
          return;
        }
      }

      req.user = identity;
      req.sessionId = sessionId;
      next();
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unauthorized: Invalid token.';
      options.onAuthFailure?.(req, reason);
      res.status(401).json({
        ok: false,
        error: reason,
      });
    }
  };
}
