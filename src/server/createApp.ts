import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import {
  createRequireAuth,
  type AuthRequest,
  type TokenVerifier,
} from './firebaseAuthMiddleware.ts';
import {
  buildCustomerId,
  decryptToken,
  encryptToken,
  maskToken,
  runtimeVault,
  type ServerBotEntry,
} from './cryptoVault.ts';
import {
  deleteTelegramWebhook,
  deriveTelegramSecretToken,
  diagnoseWebhookReachability,
  fetchTelegramUpdates,
  getTelegramFileStreamUrl,
  isSafeMediaUrl,
  maskSensitiveText,
  removeViberWebhook,
  runBotTechnicalHealthCheck,
  sendTelegramMessage,
  sendViberMessage,
  setTelegramWebhook,
  setViberWebhook,
  testTelegramBot,
  testViberBot,
  verifyTelegramSecretToken,
  verifyViberSignature,
} from './botApis.ts';
import {
  buildFacebookOAuthUrl,
  checkFacebook24HourWindow,
  exchangeFacebookCodeForLongLivedToken,
  fetchFacebookPsidProfile,
  fetchFacebookUserAndPages,
  getMetaAppConfig,
  REQUIRED_META_SCOPES,
  sendFacebookMessage,
  signFacebookOAuthState,
  subscribeFacebookPageWebhook,
  unsubscribeFacebookPageWebhook,
  verifyFacebookOAuthState,
  verifyFacebookPageTokenAndSubscription,
  verifyMetaWebhookSignature,
} from './facebookApi.ts';
import { executeFlow } from './flowEngine.ts';
import { mountEmailAuthRoutes } from './emailAuthRoutes.ts';
import {
  buildNotificationChannelStatus,
  dispatchOwnerNotifications,
  getEffectiveTelegramNotifyGlobalEnabled,
  invalidateNotificationPolicyCache,
  isTelegramOwnerNotifyPermitted,
  sendTestOwnerNotification,
} from './pushNotifier.ts';
import {
  decidePaymentRequestInFirestore,
  fetchActiveFlowsFromFirestore,
  fetchAdminAuditLogsFromFirestore,
  fetchAdminDocExists,
  fetchAllBotsTechnicalFromFirestore,
  fetchAllUsersFromFirestore,
  fetchBotFromFirestore,
  fetchMaintenanceConfigFromFirestore,
  fetchMediaAssetFromFirestore,
  fetchPaymentRequestFromFirestore,
  fetchPricingConfigFromFirestore,
  fetchSecurityEventsFromFirestore,
  fetchUserBotsFromFirestore,
  fetchUserProfileFromFirestore,
  fetchUserSessionFromFirestore,
  fetchUserSessionsFromFirestore,
  persistErrorLogToFirestore,
  persistFlowExecutedToFirestore,
  persistIncomingMessageToFirestore,
  persistOutgoingMessageToFirestore,
  revokeUserSessionInFirestore,
  saveAdminAuditLogToFirestore,
  saveMaintenanceConfigToFirestore,
  saveMediaAssetToFirestore,
  saveNotificationPolicyToFirestore,
  saveSecurityEventToFirestore,
  saveUserSessionToFirestore,
  updateBotHealthInFirestore,
  updateBroadcastProgressInFirestore,
  updateUserTelegramNotifyAllowedInFirestore,
} from './firestoreRest.ts';
import {
  DEFAULT_MAINTENANCE_CONFIG,
  DEFAULT_PRICING_CONFIG,
  evaluateSubscription,
  SUPER_ADMIN_EMAIL,
} from '../lib/subscription.ts';
import type {
  AdminAuditLogRecord,
  AdminTechnicalBotView,
  AdminTelegramNotificationUserView,
  BotRecord,
  BroadcastDeliveryReportItem,
  BroadcastMessagingTag,
  FacebookConnectionStatus,
  FacebookPageCandidate,
  FlowRecord,
  MaintenanceConfigRecord,
  MediaAssetPurpose,
  MessageType,
  OwnerNotificationConfig,
  Platform,
  SecurityEventRecord,
  UserProfileRecord,
} from '../types.ts';

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'forever-bot-uploads')
  : path.resolve(process.cwd(), '.data', 'uploads');

try {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
} catch {
  // Ignore if directory already exists or is temporarily unavailable
}

const BLOCKED_UPLOAD_EXTS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.jsx',
  '.tsx',
  '.php',
  '.py',
  '.rb',
  '.sh',
  '.bash',
  '.bat',
  '.cmd',
  '.exe',
  '.dll',
  '.xml',
]);

const BLOCKED_UPLOAD_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/x-sh',
  'application/x-msdownload',
  'text/xml',
  'application/xml',
]);

const ALLOWED_IMAGE_ASSET_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 8) return false;
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/gif') {
    const hdr = buf.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        if (!fs.existsSync(UPLOAD_DIR)) {
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
      } catch {
        // ignore
      }
      cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const rawExt = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
      const safeName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${rawExt}`;
      cb(null, safeName);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (BLOCKED_UPLOAD_EXTS.has(ext) || BLOCKED_UPLOAD_MIMES.has(mime)) {
      cb(new Error('Disallowed file type for security reasons.'));
      return;
    }
    cb(null, true);
  },
  limits: { fileSize: 20 * 1024 * 1024 },
});

const recentBroadcastKeys = new Map<string, number>();

function getClientIp(req: express.Request): string {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .slice(0, 120);
}

// Sliding-window in-memory rate limiter
function createRateLimiter(
  maxRequests: number,
  windowMs: number,
  onLimit?: (req: express.Request) => void
) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const ip = getClientIp(req);
    const key = `${ip}:${req.baseUrl || ''}`;
    const entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      onLimit?.(req);
      res.status(429).json({
        ok: false,
        error: 'Too many requests. Please slow down and try again shortly.',
      });
      return;
    }
    next();
  };
}

export interface AppRuntimeHooks {
  broadcastToClients?: (ownerUid: string, event: Record<string, unknown>) => void;
  hasActiveWsClient?: (ownerUid: string) => boolean;
  getWsClientCount?: () => number;
  verifyToken?: TokenVerifier;
}

export function createApp(hooks: AppRuntimeHooks = {}) {
  const app = express();
  let lastMaintenanceFetchMs = 0;
  const sessionCheckCache = new Map<string, { revoked: boolean; checkedAtMs: number }>();

  function emitSecurityEvent(
    params: Omit<SecurityEventRecord, 'id' | 'createdAtIso' | 'createdAt'>,
    authHeader?: string
  ) {
    const evt: SecurityEventRecord = {
      id: `sec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      ...params,
      message: maskSensitiveText(params.message).slice(0, 500),
      details: params.details ? maskSensitiveText(params.details).slice(0, 1800) : '',
      createdAtIso: new Date().toISOString(),
    };
    runtimeVault.recordSecurityEvent(evt);
    if (authHeader) {
      void saveSecurityEventToFirestore(evt, authHeader);
    }
  }

  function emitAdminAudit(
    req: AuthRequest,
    params: {
      action: string;
      targetType: AdminAuditLogRecord['targetType'];
      targetId?: string;
      summary: string;
    }
  ) {
    const log: AdminAuditLogRecord = {
      id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      actorUid: req.user?.uid || 'system',
      actorEmail: req.user?.email || 'system',
      action: params.action.slice(0, 120),
      targetType: params.targetType,
      targetId: (params.targetId || '').slice(0, 128),
      summary: maskSensitiveText(params.summary).slice(0, 580),
      createdAtIso: new Date().toISOString(),
    };
    runtimeVault.recordAdminAuditLog(log);
    if (req.headers.authorization) {
      void saveAdminAuditLogToFirestore(log, req.headers.authorization);
    }
  }

  const requireAuth = createRequireAuth(hooks.verifyToken, {
    onAuthFailure: (req, reason) => {
      emitSecurityEvent({
        type: reason.toLowerCase().includes('revoked') ? 'session_revoked' : 'unauthorized_access',
        severity: reason.toLowerCase().includes('revoked') ? 'warning' : 'warning',
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 280),
        route: req.originalUrl || req.path,
        message: reason,
      });
    },
    isSessionRevoked: async (uid, sessionId, tokenIatSec) => {
      if (runtimeVault.isSessionRevoked(uid, sessionId, tokenIatSec)) {
        return true;
      }
      const profile = runtimeVault.getUserProfile(uid);
      if (profile?.sessionRevokedAfter && typeof tokenIatSec === 'number') {
        const cutoff = Date.parse(profile.sessionRevokedAfter);
        if (!Number.isNaN(cutoff) && tokenIatSec * 1000 < cutoff) {
          return true;
        }
      }
      if (sessionId) {
        const cached = sessionCheckCache.get(sessionId);
        if (cached && Date.now() - cached.checkedAtMs < 30_000) {
          return cached.revoked;
        }
        const remote = await fetchUserSessionFromFirestore(sessionId);
        const isRevoked = Boolean(remote?.isRevoked);
        if (isRevoked) {
          runtimeVault.revokeSession(sessionId, remote?.revokedBy || 'admin');
        }
        sessionCheckCache.set(sessionId, { revoked: isRevoked, checkedAtMs: Date.now() });
        return isRevoked;
      }
      return false;
    },
  });

  const broadcastToClients = hooks.broadcastToClients ?? (() => {});
  const hasActiveWsClient = hooks.hasActiveWsClient ?? (() => false);
  const getWsClientCount = hooks.getWsClientCount ?? (() => 0);

  // Baseline security headers (preserves iframe compatibility for preview environments)
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  // Cross-origin support for Firebase Hosting (gen-lang-client-0250089335.web.app) and configured APP_URL
  const allowedCorsOrigins = new Set(
    [
      'https://gen-lang-client-0250089335.web.app',
      'https://gen-lang-client-0250089335.firebaseapp.com',
      'https://forever-bot-myanmar.vercel.app',
      process.env.APP_URL ? process.env.APP_URL.replace(/\/+$/, '') : '',
    ].filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    const isAllowedLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const isAllowedFirebaseSubdomain = /^https:\/\/gen-lang-client-0250089335--[a-z0-9-]+\.web\.app$/i.test(origin);
    const isAllowedCloudRunPreview = /^https:\/\/ais-(dev|pre)-[a-z0-9-]+-[0-9]+\.asia-southeast1\.run\.app$/i.test(origin);
    if (
      origin &&
      (allowedCorsOrigins.has(origin) ||
        isAllowedLocalhost ||
        isAllowedFirebaseSubdomain ||
        isAllowedCloudRunPreview)
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Session-Id');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Handle serverless runtimes (e.g. Vercel) that pre-parse req.body
  app.use((req, _res, next) => {
    try {
      const preParsed = req.body;
      if (preParsed !== undefined && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
        (req as express.Request & { _body?: boolean })._body = true;
      }
    } catch {
      // Ignore if serverless runtime throws on invalid/multipart req.body getter
    }
    next();
  });

  // Capture raw body for Viber HMAC signature verification
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  const apiLimiter = createRateLimiter(180, 60_000, (req) => {
    emitSecurityEvent({
      type: 'rate_limited',
      severity: 'warning',
      ipAddress: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 280),
      route: req.originalUrl || req.path,
      message: 'API rate limit exceeded',
    });
  });
  const uploadLimiter = createRateLimiter(30, 60_000);
  const webhookLimiter = createRateLimiter(300, 60_000);

  // Safely serve uploaded media so Viber & Telegram servers can fetch attachments without script execution
  const uploadStaticOptions: Parameters<typeof express.static>[1] = {
    dotfiles: 'deny',
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self' data:; sandbox;");
      const ext = path.extname(filePath).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp3', '.ogg', '.wav', '.m4a', '.mp4'].includes(ext)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
    },
  };
  app.use('/uploads', express.static(UPLOAD_DIR, uploadStaticOptions));
  app.use('/api/uploads', express.static(UPLOAD_DIR, uploadStaticOptions));

  function resolvePublicBaseUrl(req?: express.Request): string {
    if (process.env.APP_URL && process.env.APP_URL.startsWith('http')) {
      return process.env.APP_URL.replace(/\/+$/, '');
    }
    if (req) {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      if (host) return `${proto}://${host}`;
    }
    if (process.env.VERCEL_URL) {
      return `https://${process.env.VERCEL_URL}`;
    }
    return `http://localhost:${PORT}`;
  }

  async function resolveBotEntry(
    botId: string,
    authHeader?: string
  ): Promise<ServerBotEntry | undefined> {
    if (!botId) return undefined;
    let entry = runtimeVault.getBot(botId);
    if (entry) return entry;

    const fsBot = await fetchBotFromFirestore(botId, authHeader);
    if (fsBot && fsBot.encryptedToken) {
      try {
        const plain = decryptToken(fsBot.encryptedToken);
        runtimeVault.setBot(fsBot, plain);
        entry = runtimeVault.getBot(botId);
      } catch (err) {
        console.warn(`Failed decrypting Firestore bot ${botId}:`, err);
      }
    }
    return entry;
  }

  async function resolveFlowsForBot(bot: BotRecord): Promise<FlowRecord[]> {
    let flows = runtimeVault.getFlowsForBot(bot.id, bot.platform, bot.ownerUid);
    if (flows.length === 0) {
      const remoteFlows = await fetchActiveFlowsFromFirestore(bot.ownerUid);
      if (remoteFlows.length > 0) {
        runtimeVault.syncFlowsForOwner(bot.ownerUid, remoteFlows);
        flows = runtimeVault.getFlowsForBot(bot.id, bot.platform, bot.ownerUid);
      }
    }
    return flows;
  }

  async function isCallerAdmin(
    user: { uid: string; email?: string },
    authHeader?: string
  ): Promise<boolean> {
    if (user.email?.toLowerCase() === SUPER_ADMIN_EMAIL) return true;
    const cached = runtimeVault.getUserProfile(user.uid);
    if (cached?.role === 'super_admin' || cached?.role === 'admin') return true;
    if (authHeader) {
      const [remote, adminExists] = await Promise.all([
        fetchUserProfileFromFirestore(user.uid, authHeader),
        fetchAdminDocExists(user.uid, authHeader),
      ]);
      if (remote) runtimeVault.setUserProfile(remote);
      if (adminExists || remote?.role === 'super_admin' || remote?.role === 'admin') {
        return true;
      }
    }
    return false;
  }

  async function requireAdmin(
    req: AuthRequest,
    res: express.Response,
    next: express.NextFunction
  ): Promise<void> {
    if (!req.user) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const admin = await isCallerAdmin(req.user, req.headers.authorization);
    if (!admin) {
      emitSecurityEvent(
        {
          type: 'unauthorized_access',
          severity: 'critical',
          uid: req.user.uid,
          email: req.user.email || '',
          ipAddress: getClientIp(req),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 280),
          route: req.originalUrl || req.path,
          message: `Non-admin user (${req.user.email || req.user.uid}) attempted Admin endpoint`,
        },
        req.headers.authorization
      );
      res.status(403).json({ ok: false, error: 'Forbidden: Administrator access required.' });
      return;
    }
    next();
  }

  async function getEffectiveMaintenanceConfig(
    authHeader?: string,
    forceRefresh = false
  ): Promise<MaintenanceConfigRecord> {
    const { config: cached, lastFetchedMs } = runtimeVault.getMaintenanceConfig();
    if (!forceRefresh && cached && Date.now() - lastFetchedMs < 15_000) {
      return cached;
    }
    const remote = await fetchMaintenanceConfigFromFirestore(authHeader);
    runtimeVault.markMaintenanceFetched();
    if (remote) {
      const merged: MaintenanceConfigRecord = {
        ...DEFAULT_MAINTENANCE_CONFIG,
        ...remote,
      };
      runtimeVault.setMaintenanceConfig(merged);
      return merged;
    }
    return cached || DEFAULT_MAINTENANCE_CONFIG;
  }

  async function enforceNotUnderMaintenance(
    req: AuthRequest,
    res: express.Response,
    next: express.NextFunction
  ): Promise<void> {
    const cfg = await getEffectiveMaintenanceConfig(req.headers.authorization);
    if (!cfg.enabled) {
      next();
      return;
    }
    if (req.user) {
      const admin = await isCallerAdmin(req.user, req.headers.authorization);
      if (admin) {
        next();
        return;
      }
      emitSecurityEvent(
        {
          type: 'maintenance_blocked',
          severity: 'info',
          uid: req.user.uid,
          email: req.user.email || '',
          ipAddress: getClientIp(req),
          route: req.originalUrl || req.path,
          message: `Blocked user API request during Maintenance Mode (${req.originalUrl})`,
        },
        req.headers.authorization
      );
    }
    res.status(503).json({
      ok: false,
      code: 'MAINTENANCE_MODE',
      error: cfg.mainCaption || 'Website is currently under maintenance. Please try again later.',
    });
  }

  /**
   * STRICT PRIVACY: Messaging, Inbox, Broadcast, Flow, and Sync operations allow ONLY the bot's ownerUid.
   * Admin CANNOT override to inspect or operate a user's customer chats or bots' customer messages.
   */
  async function assertStrictBotOwner(
    botId: string,
    req: AuthRequest
  ): Promise<{ entry: ServerBotEntry | undefined; allowed: boolean }> {
    const entry = await resolveBotEntry(botId, req.headers.authorization);
    if (!entry) {
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      if (!fsBot) return { entry: undefined, allowed: true };
      return {
        entry: undefined,
        allowed: fsBot.ownerUid === req.user!.uid,
      };
    }
    return {
      entry,
      allowed: entry.bot.ownerUid === req.user!.uid,
    };
  }

  /**
   * Technical-only access (e.g. Connection Diagnostics / Health Check) allows owner OR Admin.
   */
  async function assertBotTechnicalAccess(
    botId: string,
    req: AuthRequest
  ): Promise<{ entry: ServerBotEntry | undefined; allowed: boolean; isAdmin: boolean }> {
    const admin = await isCallerAdmin(req.user!, req.headers.authorization);
    const entry = await resolveBotEntry(botId, req.headers.authorization);
    if (!entry) {
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      if (!fsBot) return { entry: undefined, allowed: admin, isAdmin: admin };
      return {
        entry: undefined,
        allowed: admin || fsBot.ownerUid === req.user!.uid,
        isAdmin: admin,
      };
    }
    return {
      entry,
      allowed: admin || entry.bot.ownerUid === req.user!.uid,
      isAdmin: admin,
    };
  }

  async function checkOwnerSubscription(
    uid: string,
    email?: string,
    authHeader?: string
  ) {
    if (email && email.toLowerCase() === SUPER_ADMIN_EMAIL) {
      return evaluateSubscription(null, email);
    }
    let profile = runtimeVault.getUserProfile(uid);
    if (authHeader) {
      const remote = await fetchUserProfileFromFirestore(uid, authHeader);
      if (remote) {
        runtimeVault.setUserProfile(remote);
        profile = remote;
      }
    } else if (!profile) {
      const remote = await fetchUserProfileFromFirestore(uid);
      if (remote) {
        runtimeVault.setUserProfile(remote);
        profile = remote;
      }
    }
    return evaluateSubscription(profile, email || profile?.email);
  }

  async function processIncomingMessagePipeline(params: {
    bot: BotRecord;
    plainToken: string;
    platformUserId: string;
    platformName: string;
    username?: string;
    avatarUrl?: string;
    platformMessageId: string;
    messageType: MessageType;
    text: string;
    mediaUrl?: string;
    fileName?: string;
    timestampIso: string;
    authHeader?: string;
  }) {
    const {
      bot,
      plainToken,
      platformUserId,
      platformName,
      username,
      avatarUrl,
      platformMessageId,
      messageType,
      text,
      mediaUrl,
      fileName,
      timestampIso,
      authHeader,
    } = params;

    const dedupeId = `${bot.platform}:${bot.id}:${platformMessageId}`;
    if (runtimeVault.hasProcessedMessage(dedupeId)) {
      return;
    }
    runtimeVault.markMessageProcessed(dedupeId);

    const customerId = buildCustomerId(bot.id, platformUserId);
    const messageId = `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const useDirectFirestore = Boolean(authHeader) && (IS_SERVERLESS || !hasActiveWsClient(bot.ownerUid));
    let persistedDirect = false;

    if (useDirectFirestore) {
      persistedDirect = await persistIncomingMessageToFirestore({
        ownerUid: bot.ownerUid,
        botId: bot.id,
        platform: bot.platform,
        customerId,
        platformUserId,
        platformName,
        username: username || '',
        avatarUrl: avatarUrl || '',
        messageId,
        platformMessageId,
        messageType,
        text,
        mediaUrl: mediaUrl || '',
        fileName: fileName || '',
        timestampIso,
        isCustomerInitiated: true,
        authHeader,
      });
    }

    if (!persistedDirect) {
      const pendingEvent = runtimeVault.queuePendingEvent({
        type: 'incoming_message',
        payload: {
          ownerUid: bot.ownerUid,
          botId: bot.id,
          platform: bot.platform,
          customerId,
          platformUserId,
          platformName,
          username: username || '',
          avatarUrl: avatarUrl || '',
          messageId,
          platformMessageId,
          messageType,
          text,
          mediaUrl: mediaUrl || '',
          fileName: fileName || '',
          timestampIso,
          lastIncomingAt: timestampIso,
        },
      });

      broadcastToClients(bot.ownerUid, {
        type: 'inbox:incoming',
        syncEventId: pendingEvent.id,
        data: pendingEvent.payload,
      });
    }

    // Dispatch background owner notifications (Telegram, Viber, Android/Web FCM Push)
    void dispatchOwnerNotifications({
      ownerUid: bot.ownerUid,
      botId: bot.id,
      botName: bot.name,
      platform: bot.platform,
      customerId,
      customerName: platformName,
      messageId,
      dedupeKeyId: dedupeId,
      messagePreview: text,
      timestampIso,
      baseUrl: runtimeVault.getOwnerBaseUrl(bot.ownerUid) || resolvePublicBaseUrl(),
    }).catch((err) => {
      console.warn('Owner notification dispatch notice:', err);
    });

    // Execute matching active flows if permitted AND owner subscription is active.
    // Facebook Pages strictly default to human-only manual replies unless allowFlows is explicitly set to true.
    const ownerSub = await checkOwnerSubscription(bot.ownerUid, undefined, authHeader);
    const shouldRunFlows =
      bot.platform === 'facebook'
        ? bot.permissions?.allowFlows === true
        : bot.permissions?.allowFlows !== false;
    if (shouldRunFlows && ownerSub.active) {
      const flows = await resolveFlowsForBot(bot);
      for (const flow of flows) {
        try {
          const pendingOutPersists: Array<Promise<boolean>> = [];
          const result = await executeFlow(flow, {
            bot,
            plainToken,
            platformUserId,
            customerId,
            incomingText: text,
            onOutgoingMessage: (outMsg) => {
              const outId = `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
              const outIso = new Date().toISOString();
              const outPayload = {
                ownerUid: bot.ownerUid,
                botId: bot.id,
                platform: bot.platform,
                customerId,
                platformUserId,
                messageId: outId,
                platformMessageId: outMsg.platformMessageId || '',
                senderType: 'flow' as const,
                messageType: outMsg.messageType,
                text: outMsg.text || '',
                mediaUrl: outMsg.mediaUrl || '',
                status: outMsg.status,
                errorMessage: outMsg.errorMessage || '',
                timestampIso: outIso,
              };

              if (useDirectFirestore) {
                pendingOutPersists.push(
                  persistOutgoingMessageToFirestore({ ...outPayload, authHeader }).then((ok) => {
                    if (!ok) {
                      runtimeVault.queuePendingEvent({ type: 'outgoing_message', payload: outPayload });
                    }
                    return ok;
                  })
                );
              } else {
                const outEvt = runtimeVault.queuePendingEvent({
                  type: 'outgoing_message',
                  payload: outPayload,
                });
                broadcastToClients(bot.ownerUid, {
                  type: 'inbox:outgoing',
                  syncEventId: outEvt.id,
                  data: outEvt.payload,
                });
              }
            },
          });

          if (pendingOutPersists.length > 0) {
            await Promise.all(pendingOutPersists);
          }

          if (result.executed) {
            const executedAt = new Date().toISOString();
            let flowSaved = false;
            if (useDirectFirestore) {
              flowSaved = await persistFlowExecutedToFirestore(flow.id, executedAt, authHeader);
            }
            if (!flowSaved) {
              const flowEvt = runtimeVault.queuePendingEvent({
                type: 'flow_executed',
                payload: {
                  ownerUid: bot.ownerUid,
                  flowId: flow.id,
                  executedAt,
                },
              });
              broadcastToClients(bot.ownerUid, {
                type: 'flow:executed',
                syncEventId: flowEvt.id,
                data: flowEvt.payload,
              });
            }
          }
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          let errSaved = false;
          if (useDirectFirestore) {
            errSaved = await persistErrorLogToFirestore({
              ownerUid: bot.ownerUid,
              source: 'flow',
              botId: bot.id,
              severity: 'error',
              message: `Flow "${flow.name}" execution error`,
              details: detail,
              authHeader,
            });
          }
          if (!errSaved) {
            const errEvt = runtimeVault.queuePendingEvent({
              type: 'error_log',
              payload: {
                ownerUid: bot.ownerUid,
                source: 'flow',
                botId: bot.id,
                severity: 'error',
                message: `Flow "${flow.name}" execution error`,
                details: detail,
              },
            });
            broadcastToClients(bot.ownerUid, {
              type: 'system:error_log',
              syncEventId: errEvt.id,
              data: errEvt.payload,
            });
          }
        }
      }
    }
  }

  async function processTelegramUpdate(
    bot: BotRecord,
    plainToken: string,
    update: Record<string, unknown>,
    authHeader?: string
  ) {
    const updateId = String(update.update_id || '');
    const msg = (update.message || update.edited_message) as
      | Record<string, unknown>
      | undefined;
    const callback = update.callback_query as Record<string, unknown> | undefined;

    if (callback) {
      const from = callback.from as Record<string, unknown> | undefined;
      const cbMsg = callback.message as Record<string, unknown> | undefined;
      const chat = cbMsg?.chat as Record<string, unknown> | undefined;
      const chatId = chat?.id ? String(chat.id) : from?.id ? String(from.id) : '';
      if (!chatId) return;

      const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || 'Telegram User';
      await processIncomingMessagePipeline({
        bot,
        plainToken,
        platformUserId: chatId,
        platformName: name,
        username: from?.username ? `@${String(from.username)}` : '',
        platformMessageId: `cb_${updateId}`,
        messageType: 'text',
        text: String(callback.data || '[Button Action]'),
        timestampIso: new Date().toISOString(),
        authHeader,
      });
      return;
    }

    if (!msg) return;
    const chat = msg.chat as Record<string, unknown> | undefined;
    const from = msg.from as Record<string, unknown> | undefined;
    const chatId = chat?.id ? String(chat.id) : '';
    if (!chatId) return;

    const platformName =
      [from?.first_name, from?.last_name].filter(Boolean).join(' ') ||
      String(chat?.title || chat?.username || `User ${chatId}`);
    const username = from?.username ? `@${String(from.username)}` : '';

    const rawText = String(msg.text || msg.caption || '').trim();
    if (rawText) {
      const linked = runtimeVault.consumeNotificationLinkCode(rawText, 'telegram');
      if (linked && (!linked.botId || linked.botId === bot.id)) {
        const tgPerm = await isTelegramOwnerNotifyPermitted(linked.ownerUid, authHeader);
        if (!tgPerm.permitted) {
          await sendTelegramMessage(plainToken, chatId, {
            messageType: 'text',
            text: tgPerm.reason || 'Telegram Owner Notifications are currently disabled by Administrator.',
          });
          return;
        }
        const curCfg = runtimeVault.getNotificationConfig(linked.ownerUid);
        runtimeVault.setNotificationConfig(linked.ownerUid, {
          ...curCfg,
          telegramEnabled: true,
          telegramChatId: chatId,
          telegramBotId: bot.id,
          telegramUsername: username || platformName,
        });
        await sendTelegramMessage(plainToken, chatId, {
          messageType: 'text',
          text: `ForeverBot linked! Real-time customer notifications will now be sent to this Telegram account (Chat ID: ${chatId}).`,
        });
        return;
      }
    }

    let messageType: MessageType = 'text';
    let text = String(msg.text || msg.caption || '');
    let mediaUrl = '';
    let fileName = '';

    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      messageType = 'image';
      const largest = msg.photo[msg.photo.length - 1] as Record<string, unknown>;
      if (largest?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(largest.file_id))}`;
      }
      if (!text) text = '[Photo]';
    } else if (msg.audio || msg.voice) {
      messageType = 'audio';
      const audioObj = (msg.audio || msg.voice) as Record<string, unknown>;
      if (audioObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(audioObj.file_id))}`;
      }
      fileName = String(audioObj?.file_name || 'voice-note.ogg');
      if (!text) text = `[Audio: ${fileName}]`;
    } else if (msg.document) {
      messageType = 'file';
      const docObj = msg.document as Record<string, unknown>;
      if (docObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(docObj.file_id))}`;
      }
      fileName = String(docObj?.file_name || 'document');
      if (!text) text = `[File: ${fileName}]`;
    } else if (msg.video || msg.video_note || msg.animation) {
      messageType = 'file';
      const vidObj = (msg.video || msg.video_note || msg.animation) as Record<string, unknown>;
      if (vidObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(vidObj.file_id))}`;
      }
      fileName = String(vidObj?.file_name || 'video.mp4');
      if (!text) text = `[Video: ${fileName}]`;
    } else if (msg.sticker) {
      const stickerObj = msg.sticker as Record<string, unknown>;
      const emoji = String(stickerObj?.emoji || '');
      text = `[Sticker ${emoji}]`.trim();
    } else if (msg.location) {
      const loc = msg.location as Record<string, unknown>;
      text = `[Location: ${loc.latitude ?? ''}, ${loc.longitude ?? ''}]`;
    } else if (msg.contact) {
      const c = msg.contact as Record<string, unknown>;
      text = `[Contact: ${c.first_name || ''} ${c.phone_number || ''}]`.trim();
    }

    if (!text) {
      text = '[Unsupported Telegram Message]';
    }

    const msgDateSec = typeof msg.date === 'number' ? msg.date : Math.floor(Date.now() / 1000);
    await processIncomingMessagePipeline({
      bot,
      plainToken,
      platformUserId: chatId,
      platformName,
      username,
      platformMessageId: String(msg.message_id || updateId),
      messageType,
      text,
      mediaUrl,
      fileName,
      timestampIso: new Date(msgDateSec * 1000).toISOString(),
      authHeader,
    });
  }

  // ========================
  // API ROUTES
  // ========================

  app.get('/api/health', (_req, res) => {
    const bots = runtimeVault.getAllBots();
    res.json({
      ok: true,
      service: 'FOREVER BOT API',
      runtime: IS_SERVERLESS ? 'vercel-serverless' : 'node-server',
      uptimeSeconds: Math.floor(process.uptime()),
      activeBotsInVault: bots.filter((b) => b.bot.status === 'connected').length,
      totalBotsInVault: bots.length,
      wsClients: getWsClientCount(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/public/maintenance', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const maintenance = await getEffectiveMaintenanceConfig(undefined, true);
    res.json({ ok: true, maintenance });
  });

  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/webhooks/')) {
      webhookLimiter(req, res, next);
      return;
    }
    apiLimiter(req, res, next);
  });

  // Security Auth Event Reporter (records failed logins cleanly without storing passwords)
  app.post('/api/security/report-auth', (req, res) => {
    const { type, email, message } = (req.body || {}) as {
      type?: 'login_failed' | 'login_success';
      email?: string;
      message?: string;
    };
    const eventType = type === 'login_success' ? 'login_success' : 'login_failed';
    emitSecurityEvent({
      type: eventType,
      severity: eventType === 'login_failed' ? 'warning' : 'info',
      email: String(email || '').slice(0, 254),
      ipAddress: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 280),
      route: '/login',
      message: String(message || (eventType === 'login_failed' ? 'Failed login attempt' : 'User signed in')).slice(0, 400),
    });
    res.json({ ok: true });
  });

  // Email/Password Registration + Real Gmail OTP Verification Routes
  mountEmailAuthRoutes(app, createRateLimiter);

  // Authenticated Session Heartbeat (tracks Active Sessions + notifies if revoked or in Maintenance)
  app.post('/api/auth/session-heartbeat', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { displayName, isNewLogin } = (req.body || {}) as {
        displayName?: string;
        isNewLogin?: boolean;
      };
      const sid =
        req.sessionId ||
        `sess_${crypto.createHash('sha256').update(`${req.user!.uid}:${getClientIp(req)}`).digest('hex').slice(0, 20)}`;
      const nowIso = new Date().toISOString();
      const existing = runtimeVault.getAllSessions().find((s) => s.id === sid);
      const session = {
        id: sid,
        uid: req.user!.uid,
        email: req.user!.email || '',
        displayName: String(displayName || existing?.displayName || req.user!.email || '').slice(0, 120),
        ipAddress: getClientIp(req),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 280),
        isRevoked: false,
        lastSeenAt: nowIso,
        createdAtIso: existing?.createdAtIso || nowIso,
      };
      runtimeVault.upsertSession(session);
      void saveUserSessionToFirestore(session, req.headers.authorization);

      if (isNewLogin || !existing) {
        emitSecurityEvent(
          {
            type: 'login_success',
            severity: 'info',
            uid: req.user!.uid,
            email: req.user!.email || '',
            ipAddress: session.ipAddress,
            userAgent: session.userAgent,
            route: '/api/auth/session-heartbeat',
            message: `Signed in session active (${req.user!.email || req.user!.uid})`,
          },
          req.headers.authorization
        );
      }

      const maint = await getEffectiveMaintenanceConfig(req.headers.authorization);
      res.json({
        ok: true,
        sessionId: sid,
        maintenanceEnabled: maint.enabled,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Session heartbeat failed',
      });
    }
  });

  // Persistent Validated Image Asset Upload (Bank Logos, Payment Screenshots, Maintenance Graphics)
  app.post(
    '/api/assets/upload',
    uploadLimiter,
    requireAuth,
    enforceNotUnderMaintenance,
    async (req: AuthRequest, res) => {
      try {
        const { mimeType, dataBase64, fileName, purpose } = (req.body || {}) as {
          mimeType?: string;
          dataBase64?: string;
          fileName?: string;
          purpose?: MediaAssetPurpose;
        };

        const resolvedPurpose: MediaAssetPurpose =
          purpose === 'bank_logo' ||
          purpose === 'maintenance_logo' ||
          purpose === 'maintenance_bg' ||
          purpose === 'saved_note_image'
            ? purpose
            : 'payment_screenshot';

        if (resolvedPurpose !== 'payment_screenshot' && resolvedPurpose !== 'saved_note_image') {
          const admin = await isCallerAdmin(req.user!, req.headers.authorization);
          if (!admin) {
            emitSecurityEvent(
              {
                type: 'unauthorized_access',
                severity: 'warning',
                uid: req.user!.uid,
                email: req.user!.email || '',
                ipAddress: getClientIp(req),
                route: '/api/assets/upload',
                message: `Non-admin attempted privileged ${resolvedPurpose} asset upload`,
              },
              req.headers.authorization
            );
            res.status(403).json({ ok: false, error: 'Only Administrators can upload branding assets.' });
            return;
          }
        }

        const cleanMime = String(mimeType || '').toLowerCase().trim();
        if (!ALLOWED_IMAGE_ASSET_MIMES.has(cleanMime)) {
          emitSecurityEvent(
            {
              type: 'suspicious_activity',
              severity: 'warning',
              uid: req.user!.uid,
              email: req.user!.email || '',
              ipAddress: getClientIp(req),
              route: '/api/assets/upload',
              message: `Rejected unsupported upload MIME type: ${cleanMime || 'unknown'}`,
            },
            req.headers.authorization
          );
          res.status(400).json({
            ok: false,
            error: 'Only PNG, JPEG, WEBP, and GIF images are allowed.',
          });
          return;
        }

        const rawB64 = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
        if (!rawB64 || rawB64.length > 880_000) {
          res.status(400).json({
            ok: false,
            error: 'Image size must be under 650 KB after compression.',
          });
          return;
        }

        const buf = Buffer.from(rawB64, 'base64');
        if (!matchesImageMagicBytes(buf, cleanMime)) {
          emitSecurityEvent(
            {
              type: 'suspicious_activity',
              severity: 'critical',
              uid: req.user!.uid,
              email: req.user!.email || '',
              ipAddress: getClientIp(req),
              route: '/api/assets/upload',
              message: `Magic-byte signature mismatch on uploaded image (${cleanMime})`,
            },
            req.headers.authorization
          );
          res.status(400).json({
            ok: false,
            error: 'Invalid or corrupted image file signature.',
          });
          return;
        }

        const assetId = `ast_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
        const saved = await saveMediaAssetToFirestore(
          {
            id: assetId,
            ownerUid: req.user!.uid,
            mimeType: cleanMime,
            dataBase64: rawB64,
            fileName: String(fileName || 'image').slice(0, 180),
            purpose: resolvedPurpose,
          },
          req.headers.authorization
        );

        if (!saved) {
          res.status(500).json({
            ok: false,
            error: 'Could not persist image asset to database. Please try again.',
          });
          return;
        }

        res.json({
          ok: true,
          assetId,
          url: `/api/assets/${assetId}`,
        });
      } catch (error) {
        res.status(500).json({
          ok: false,
          error: error instanceof Error ? error.message : 'Asset upload failed',
        });
      }
    }
  );

  // Serve Persistent Image Assets safely (blocks SVG/HTML XSS; protects private payment screenshots)
  app.get('/api/assets/:assetId', async (req, res) => {
    try {
      const assetId = String(req.params.assetId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{4,128}$/.test(assetId)) {
        res.status(400).json({ ok: false, error: 'Invalid asset ID' });
        return;
      }

      const authHeader = req.headers.authorization;
      const asset = await fetchMediaAssetFromFirestore(assetId, authHeader);
      if (!asset || !ALLOWED_IMAGE_ASSET_MIMES.has(asset.mimeType)) {
        res.status(404).json({ ok: false, error: 'Asset not found' });
        return;
      }

      if (asset.purpose === 'payment_screenshot' || asset.purpose === 'saved_note_image') {
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          res.status(401).json({ ok: false, error: 'Authentication required to view this private image.' });
          return;
        }
        const verifier = hooks.verifyToken;
        try {
          const identity = verifier
            ? await verifier(authHeader.slice('Bearer '.length).trim())
            : await (await import('./firebaseAuthMiddleware.ts')).verifyFirebaseJwtWithGoogleCerts(
                authHeader.slice('Bearer '.length).trim()
              );
          if (asset.purpose === 'saved_note_image') {
            // Strict Customer/Owner Data Privacy: saved notes belong strictly to ownerUid (even Admins cannot access)
            if (asset.ownerUid !== identity.uid) {
              res.status(403).json({ ok: false, error: 'Forbidden' });
              return;
            }
          } else {
            const admin = await isCallerAdmin(identity, authHeader);
            if (!admin && asset.ownerUid !== identity.uid) {
              res.status(403).json({ ok: false, error: 'Forbidden' });
              return;
            }
          }
        } catch {
          res.status(401).json({ ok: false, error: 'Invalid authentication token.' });
          return;
        }
      }

      const buf = Buffer.from(asset.dataBase64, 'base64');
      res.setHeader('Content-Type', asset.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox;");
      res.setHeader(
        'Cache-Control',
        asset.purpose === 'payment_screenshot' || asset.purpose === 'saved_note_image'
          ? 'private, max-age=300'
          : 'public, max-age=86400'
      );
      res.send(buf);
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to load asset',
      });
    }
  });

  app.post('/api/upload', uploadLimiter, requireAuth, enforceNotUnderMaintenance, (req: AuthRequest, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        emitSecurityEvent(
          {
            type: 'suspicious_activity',
            severity: 'warning',
            uid: req.user?.uid,
            email: req.user?.email,
            ipAddress: getClientIp(req),
            route: '/api/upload',
            message: err instanceof Error ? err.message : 'Disallowed upload rejected',
          },
          req.headers.authorization
        );
        res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Upload rejected' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: 'No file uploaded' });
        return;
      }
      const baseUrl = resolvePublicBaseUrl(req);
      let fileBase64 = '';
      if (req.file.size <= 3.5 * 1024 * 1024) {
        try {
          fileBase64 = fs.readFileSync(req.file.path).toString('base64');
        } catch {
          fileBase64 = '';
        }
      }
      res.json({
        ok: true,
        url: `${baseUrl}/uploads/${req.file.filename}`,
        relativeUrl: `/uploads/${req.file.filename}`,
        localPath: req.file.path,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        fileBase64,
      });
    });
  });

  // Secure Telegram Media Proxy (never exposes bot token to frontend; blocks SVG/HTML XSS)
  app.get('/api/media/telegram/:botId/:fileId', async (req, res) => {
    try {
      const botId = String(req.params.botId || '').trim();
      const fileId = String(req.params.fileId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(botId) || !/^[a-zA-Z0-9_\-]{4,256}$/.test(fileId)) {
        res.status(400).json({ ok: false, error: 'Invalid media identifier.' });
        return;
      }
      const entry = await resolveBotEntry(botId);
      if (!entry) {
        res.status(404).json({ ok: false, error: 'Bot not found in active vault' });
        return;
      }
      const streamUrl = await getTelegramFileStreamUrl(entry.plainToken, fileId);
      if (!streamUrl) {
        res.status(404).json({ ok: false, error: 'Telegram file not found' });
        return;
      }
      const upstream = await fetch(streamUrl, { signal: AbortSignal.timeout(15000) });
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ ok: false, error: 'Failed to download Telegram media' });
        return;
      }
      const rawCt = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      const safeCt =
        rawCt.includes('html') || rawCt.includes('svg') || rawCt.includes('javascript') || rawCt.includes('xml')
          ? 'application/octet-stream'
          : rawCt;
      res.setHeader('Content-Type', safeCt);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (!safeCt.startsWith('image/') && !safeCt.startsWith('audio/') && !safeCt.startsWith('video/')) {
        res.setHeader('Content-Disposition', 'attachment');
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Media proxy failed' });
    }
  });

  // Bootstrap server vault from Firestore after login/redeploy (strictly tenant-isolated, zero customer cross-read)
  app.post('/api/sync/bootstrap', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const { bots, flows, userProfile, authoritativeBots } = req.body as {
        bots?: BotRecord[];
        flows?: FlowRecord[];
        userProfile?: UserProfileRecord;
        authoritativeBots?: boolean;
      };

      if (userProfile && userProfile.uid === req.user!.uid) {
        runtimeVault.setUserProfile(userProfile);
      }
      runtimeVault.setOwnerBaseUrl(req.user!.uid, resolvePublicBaseUrl(req));

      let loadedBots = 0;
      const activeBotIds: string[] = [];
      if (Array.isArray(bots)) {
        for (const bot of bots) {
          if (!bot?.id) continue;
          if (bot.ownerUid && bot.ownerUid !== req.user!.uid) continue;
          activeBotIds.push(bot.id);
          if (!bot.encryptedToken) continue;
          try {
            const plain = decryptToken(bot.encryptedToken);
            runtimeVault.setBot(bot, plain);
            loadedBots++;
          } catch (err) {
            const existing = runtimeVault.getBot(bot.id);
            if (existing?.plainToken && existing.bot.ownerUid === req.user!.uid) {
              runtimeVault.setBot(bot, existing.plainToken);
              loadedBots++;
            } else {
              console.warn(`Could not decrypt token for bot ${bot.id}:`, err);
            }
          }
        }
        if (authoritativeBots === true) {
          runtimeVault.reconcileOwnerBots(req.user!.uid, activeBotIds);
        }
      }

      if (Array.isArray(flows)) {
        runtimeVault.syncFlowsForOwner(req.user!.uid, flows);
      }

      const pendingEvents = runtimeVault.drainPendingEventsForOwner(req.user!.uid);
      res.json({
        ok: true,
        loadedBots,
        loadedFlows: Array.isArray(flows) ? flows.length : 0,
        pendingEvents,
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Bootstrap failed' });
    }
  });

  // Sync user subscription profile into server vault (called on login & by Admin updates)
  app.post('/api/sync/user-profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { profile } = (req.body || {}) as { profile?: UserProfileRecord };
      if (!profile || !profile.uid) {
        res.status(400).json({ ok: false, error: 'Invalid user profile payload.' });
        return;
      }
      const admin = await isCallerAdmin(req.user!, req.headers.authorization);
      if (profile.uid !== req.user!.uid && !admin) {
        emitSecurityEvent(
          {
            type: 'unauthorized_access',
            severity: 'warning',
            uid: req.user!.uid,
            email: req.user!.email || '',
            ipAddress: getClientIp(req),
            route: '/api/sync/user-profile',
            message: 'Attempted to sync another user profile',
          },
          req.headers.authorization
        );
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      if (!admin) {
        const remote = await fetchUserProfileFromFirestore(req.user!.uid, req.headers.authorization);
        if (remote) {
          runtimeVault.setUserProfile(remote);
          res.json({ ok: true });
          return;
        }
      }
      runtimeVault.setUserProfile(profile);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Sync failed' });
    }
  });

  // Telegram polling endpoint (strict ownerUid isolation; blocked when Maintenance ON for non-admins)
  app.post('/api/sync/poll', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const { bots, flows, offsets } = req.body as {
        bots?: BotRecord[];
        flows?: FlowRecord[];
        offsets?: Record<string, number>;
      };

      if (Array.isArray(flows)) {
        runtimeVault.syncFlowsForOwner(req.user!.uid, flows);
      }

      const nextOffsets: Record<string, number> = { ...(offsets || {}) };
      let processedCount = 0;

      if (Array.isArray(bots)) {
        for (const bot of bots) {
          if (
            !bot?.id ||
            bot.platform !== 'telegram' ||
            bot.status !== 'connected' ||
            bot.syncMode !== 'polling' ||
            !bot.encryptedToken
          ) {
            continue;
          }
          if (bot.ownerUid !== req.user!.uid) continue;

          if (!runtimeVault.acquirePollLock(bot.id, 8000)) {
            continue;
          }
          try {
            let plainToken = runtimeVault.getBot(bot.id)?.plainToken || '';
            if (!plainToken) {
              try {
                plainToken = decryptToken(bot.encryptedToken);
                runtimeVault.setBot(bot, plainToken);
              } catch {
                continue;
              }
            }

            const knownOffset =
              nextOffsets[bot.id] ?? runtimeVault.getBot(bot.id)?.lastTelegramUpdateId;
            const updates = await fetchTelegramUpdates(
              plainToken,
              knownOffset ? knownOffset + 1 : undefined
            );
            for (const upd of updates) {
              const uid = Number(upd.update_id || 0);
              if (uid > (nextOffsets[bot.id] || 0)) {
                nextOffsets[bot.id] = uid;
                runtimeVault.setTelegramOffset(bot.id, uid);
              }
              await processTelegramUpdate(bot, plainToken, upd, req.headers.authorization);
              processedCount++;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.includes('terminated by other getUpdates')) {
              console.warn(`Sync poll notice (${bot.name}): ${msg}`);
              emitSecurityEvent(
                {
                  type: 'api_error',
                  severity: 'warning',
                  uid: req.user!.uid,
                  email: req.user!.email || '',
                  route: '/api/sync/poll',
                  message: `Telegram polling error on ${bot.name}: ${msg}`,
                },
                req.headers.authorization
              );
            }
          } finally {
            runtimeVault.releasePollLock(bot.id);
          }
        }
      }

      const pendingEvents = runtimeVault.drainPendingEventsForOwner(req.user!.uid);
      res.json({ ok: true, processedCount, offsets: nextOffsets, pendingEvents });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Poll failed',
      });
    }
  });

  app.post('/api/sync/flows', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    const { flows } = req.body as { flows?: FlowRecord[] };
    if (Array.isArray(flows)) {
      runtimeVault.syncFlowsForOwner(req.user!.uid, flows);
    }
    res.json({ ok: true, count: Array.isArray(flows) ? flows.length : 0 });
  });

  app.post('/api/sync/ack', requireAuth, async (req: AuthRequest, res) => {
    const { eventIds } = req.body as { eventIds?: string[] };
    if (Array.isArray(eventIds)) {
      for (const id of eventIds) {
        runtimeVault.ackPendingEvent(id, req.user!.uid);
      }
    }
    res.json({ ok: true });
  });

  // ========================
  // REAL-TIME NOTIFICATION SETTINGS & FCM PUSH DEVICES
  // ========================

  app.get('/api/notifications/config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      runtimeVault.setOwnerBaseUrl(uid, resolvePublicBaseUrl(req));
      const config = runtimeVault.getNotificationConfig(uid);
      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      const knownViberSubscribers = runtimeVault.getKnownViberSubscribers(uid);
      res.json({
        ok: true,
        config,
        devices,
        status,
        knownViberSubscribers,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to load notification configuration.',
      });
    }
  });

  app.post('/api/notifications/config', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      runtimeVault.setOwnerBaseUrl(uid, resolvePublicBaseUrl(req));
      const body = (req.body || {}) as Partial<OwnerNotificationConfig>;
      if (body.telegramEnabled === true) {
        const tgPerm = await isTelegramOwnerNotifyPermitted(uid, req.headers.authorization);
        if (!tgPerm.permitted) {
          res.status(403).json({
            ok: false,
            error: tgPerm.reason || 'Telegram Owner Notifications are disabled by Administrator.',
          });
          return;
        }
      }
      const prev = runtimeVault.getNotificationConfig(uid);
      const updated = runtimeVault.setNotificationConfig(uid, {
        ...prev,
        ...body,
        ownerUid: uid,
      });
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      res.json({
        ok: true,
        config: updated,
        devices,
        status,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to save notification configuration.',
      });
    }
  });

  app.post('/api/notifications/link-code', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const { channel, botId } = (req.body || {}) as {
        channel?: 'telegram' | 'viber';
        botId?: string;
      };
      if (channel !== 'telegram' && channel !== 'viber') {
        res.status(400).json({ ok: false, error: 'Channel must be telegram or viber.' });
        return;
      }

      if (channel === 'telegram') {
        const tgPerm = await isTelegramOwnerNotifyPermitted(uid, req.headers.authorization);
        if (!tgPerm.permitted) {
          res.status(403).json({
            ok: false,
            error: tgPerm.reason || 'Telegram Owner Notifications are disabled by Administrator.',
          });
          return;
        }
      }

      if (botId) {
        const entry = runtimeVault.getBot(botId);
        if (entry && entry.bot.ownerUid !== uid) {
          res.status(403).json({ ok: false, error: 'Forbidden: You do not own this bot.' });
          return;
        }
      }

      const entry = runtimeVault.createNotificationLinkCode(uid, channel, botId?.trim() || undefined);
      const selectedBot = entry.botId
        ? runtimeVault.getBot(entry.botId)?.bot
        : runtimeVault
            .getBotsByOwner(uid)
            .find((b) => b.bot.platform === channel && b.bot.status === 'connected')?.bot;

      const cleanHandle = (selectedBot?.botUsername || '').replace(/^@+/, '');
      const deepLinkUrl =
        channel === 'telegram' && cleanHandle
          ? `https://t.me/${cleanHandle}?start=${entry.code}`
          : '';

      res.json({
        ok: true,
        code: entry.code,
        channel,
        expiresAtIso: new Date(entry.expiresAtMs).toISOString(),
        commandText: channel === 'telegram' ? `/start ${entry.code}` : entry.code,
        deepLinkUrl,
        botName: selectedBot?.name || '',
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to generate notification link code.',
      });
    }
  });

  app.post('/api/notifications/fcm/register', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      runtimeVault.setOwnerBaseUrl(uid, resolvePublicBaseUrl(req));
      const { token, deviceLabel, platform } = (req.body || {}) as {
        token?: string;
        deviceLabel?: string;
        platform?: 'android' | 'web' | 'desktop';
      };
      const cleanToken = String(token || '').trim();
      if (!cleanToken || cleanToken.length < 24 || cleanToken.length > 4096) {
        res.status(400).json({ ok: false, error: 'Valid FCM registration token is required.' });
        return;
      }

      const ua = String(req.headers['user-agent'] || '').slice(0, 260);
      const inferredPlatform: 'android' | 'web' | 'desktop' =
        platform === 'android' || platform === 'web' || platform === 'desktop'
          ? platform
          : /android/i.test(ua)
          ? 'android'
          : /mobile|iphone|ipad/i.test(ua)
          ? 'web'
          : 'desktop';

      const device = runtimeVault.upsertFcmDevice({
        ownerUid: uid,
        token: cleanToken,
        deviceLabel:
          deviceLabel?.trim() ||
          (inferredPlatform === 'android' ? 'Android Device' : 'Browser Device'),
        platform: inferredPlatform,
        userAgent: ua,
      });

      const curCfg = runtimeVault.getNotificationConfig(uid);
      if (!curCfg.fcmPushEnabled) {
        runtimeVault.setNotificationConfig(uid, { ...curCfg, fcmPushEnabled: true });
      }

      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      res.json({ ok: true, device, devices, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to register push device.',
      });
    }
  });

  app.delete('/api/notifications/fcm/devices/:deviceId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const deviceId = String(req.params.deviceId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{4,128}$/.test(deviceId)) {
        res.status(400).json({ ok: false, error: 'Invalid device ID.' });
        return;
      }
      const removed = runtimeVault.removeFcmDevice(deviceId, uid);
      if (!removed) {
        res.status(404).json({ ok: false, error: 'Registered push device not found.' });
        return;
      }
      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      res.json({ ok: true, devices, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to remove push device.',
      });
    }
  });

  app.post('/api/notifications/test', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const baseUrl = resolvePublicBaseUrl(req);
      runtimeVault.setOwnerBaseUrl(uid, baseUrl);
      const { channel } = (req.body || {}) as {
        channel?: 'telegram' | 'viber' | 'fcm' | 'all';
      };
      const targetChannel =
        channel === 'telegram' || channel === 'viber' || channel === 'fcm' || channel === 'all'
          ? channel
          : 'all';
      const report = await sendTestOwnerNotification({
        ownerUid: uid,
        channel: targetChannel,
        baseUrl,
        authHeader: req.headers.authorization,
      });
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      res.json({ ok: report.ok, results: report.results, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to run notification test.',
      });
    }
  });

  // Verify token against REAL Telegram or Viber Bot API, enforce platform + total bot quotas, & diagnose reachability
  app.post('/api/bots/verify', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const { botId, name, platform, token, encryptedToken, syncMode, webhookBaseUrl } =
        (req.body || {}) as {
          botId: string;
          name: string;
          platform: 'viber' | 'telegram';
          token?: string;
          encryptedToken?: string;
          syncMode?: 'webhook' | 'polling';
          webhookBaseUrl?: string;
        };

      if (!botId || !/^[a-zA-Z0-9_\-]{1,128}$/.test(botId)) {
        res.status(400).json({ ok: false, error: 'Invalid bot ID format.' });
        return;
      }

      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: You do not own this bot.' });
        return;
      }

      const isAdminCaller = await isCallerAdmin(req.user!, req.headers.authorization);

      const [fsBots, vaultBots] = await Promise.all([
        fetchUserBotsFromFirestore(req.user!.uid, req.headers.authorization),
        Promise.resolve(runtimeVault.getBotsByOwner(req.user!.uid)),
      ]);
      const mergedBotsMap = new Map<string, BotRecord>();
      for (const b of fsBots) mergedBotsMap.set(b.id, b);
      for (const v of vaultBots) mergedBotsMap.set(v.bot.id, v.bot);

      let plainToken = token?.trim() || '';
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken && ownership.entry) {
        plainToken = ownership.entry.plainToken;
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: 'Bot API token is required.' });
        return;
      }

      const testResult =
        platform === 'telegram'
          ? await testTelegramBot(plainToken)
          : await testViberBot(plainToken);

      if (!testResult.ok) {
        emitSecurityEvent(
          {
            type: 'api_error',
            severity: 'warning',
            uid: req.user!.uid,
            email: req.user!.email || '',
            route: '/api/bots/verify',
            message: `${platform} bot verification failed: ${testResult.error || 'Invalid token'}`,
          },
          req.headers.authorization
        );
        res.status(400).json({ ok: false, error: testResult.error });
        return;
      }

      const existingSameBot = !mergedBotsMap.has(botId) && testResult.platformId
        ? Array.from(mergedBotsMap.values()).find(
            (b) =>
              b.platform === platform &&
              Boolean(b.botPlatformId) &&
              b.botPlatformId === testResult.platformId
          )
        : undefined;

      const effectiveBotId = existingSameBot ? existingSameBot.id : botId;
      const reusedExistingBot = Boolean(existingSameBot);
      const isNewBot = !mergedBotsMap.has(effectiveBotId);

      // Enforce per-platform & total bot quotas only on genuinely new bot creation
      if (!isAdminCaller && isNewBot) {
        const sub = await checkOwnerSubscription(
          req.user!.uid,
          req.user!.email,
          req.headers.authorization
        );
        const viberCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === 'viber'
        ).length;
        const telegramCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === 'telegram'
        ).length;

        if (platform === 'viber' && viberCount >= sub.maxViberBots) {
          res.status(403).json({
            ok: false,
            error: `သင့် Plan (${sub.planName}) တွင် Viber Bot အများဆုံး ${sub.maxViberBots} ခုသာ ထည့်သွင်းခွင့်ပြုထားပါသည်။ Plan မြှင့်တင်ရန် Payments & Plans စာမျက်နှာမှ ငွေပေးချေတောင်းဆိုနိုင်ပါသည်။`,
          });
          return;
        }
        if (platform === 'telegram' && telegramCount >= sub.maxTelegramBots) {
          res.status(403).json({
            ok: false,
            error: `သင့် Plan (${sub.planName}) တွင် Telegram Bot အများဆုံး ${sub.maxTelegramBots} ခုသာ ထည့်သွင်းခွင့်ပြုထားပါသည်။ Plan မြှင့်တင်ရန် Payments & Plans စာမျက်နှာမှ ငွေပေးချေတောင်းဆိုနိုင်ပါသည်။`,
          });
          return;
        }
        if (mergedBotsMap.size >= sub.maxBots) {
          res.status(403).json({
            ok: false,
            error: `သင့်အကောင့် Plan တွင် Bot စုစုပေါင်း အများဆုံး ${sub.maxBots} ခုသာ ထည့်သွင်းခွင့်ပြုထားပါသည်။`,
          });
          return;
        }
      }

      const resolvedMode: 'webhook' | 'polling' =
        platform === 'viber' ? 'webhook' : syncMode || 'polling';

      const baseUrl = (webhookBaseUrl || resolvePublicBaseUrl(req)).replace(/\/+$/, '');
      const targetWebhookUrl = `${baseUrl}/api/webhooks/${platform}/${effectiveBotId}`;
      let webhookStatus: BotRecord['webhookStatus'] =
        resolvedMode === 'polling' ? 'polling' : 'unset';
      let webhookError = '';
      let activeWebhookUrl = testResult.webhookUrl || '';
      let reachability: Awaited<ReturnType<typeof diagnoseWebhookReachability>> | null = null;

      if (platform === 'telegram') {
        if (resolvedMode === 'polling') {
          await deleteTelegramWebhook(plainToken);
          webhookStatus = 'polling';
          activeWebhookUrl = '';
        } else {
          reachability = await diagnoseWebhookReachability(baseUrl);
          if (!reachability.reachable && reachability.blockedByAuthProxy) {
            webhookStatus = 'error';
            webhookError = reachability.reason || 'Preview URL blocks external webhooks.';
          } else if (targetWebhookUrl.startsWith('https://')) {
            const secretToken = deriveTelegramSecretToken(effectiveBotId);
            const wh = await setTelegramWebhook(plainToken, targetWebhookUrl, secretToken);
            if (wh.ok) {
              webhookStatus = 'active';
              activeWebhookUrl = targetWebhookUrl;
            } else {
              webhookStatus = 'error';
              webhookError = wh.error || 'Webhook registration failed';
            }
          } else {
            webhookStatus = 'pending';
            activeWebhookUrl = targetWebhookUrl;
            webhookError = reachability.reason || '';
          }
        }
      } else if (platform === 'viber') {
        reachability = await diagnoseWebhookReachability(baseUrl);
        if (reachability.blockedByAuthProxy) {
          webhookStatus = 'error';
          webhookError = reachability.reason || 'Preview URL blocks external Viber webhooks.';
        } else if (targetWebhookUrl.startsWith('https://')) {
          const wh = await setViberWebhook(plainToken, targetWebhookUrl);
          if (wh.ok) {
            webhookStatus = 'active';
            activeWebhookUrl = targetWebhookUrl;
          } else {
            webhookStatus = 'error';
            webhookError = wh.error || 'Viber webhook registration failed';
          }
        } else {
          webhookStatus = 'pending';
          activeWebhookUrl = targetWebhookUrl;
          webhookError = reachability.reason || '';
        }
      }

      const newEncrypted = encryptToken(plainToken);
      const tokenMasked = maskToken(plainToken);
      const nowIso = new Date().toISOString();

      const botRecord: BotRecord = {
        id: effectiveBotId,
        ownerUid: ownership.entry?.bot.ownerUid || existingSameBot?.ownerUid || req.user!.uid,
        name: name || testResult.displayName || existingSameBot?.name || `${platform} Bot`,
        platform,
        status: 'connected',
        encryptedToken: newEncrypted,
        tokenMasked,
        botUsername: testResult.username || '',
        botPlatformId: testResult.platformId || '',
        webhookUrl: activeWebhookUrl || targetWebhookUrl,
        webhookStatus,
        syncMode: resolvedMode,
        lastSyncAt: nowIso,
        lastError: webhookError,
        healthStatus: webhookStatus === 'error' ? 'webhook_error' : 'connected',
        lastCheckedAt: nowIso,
        healthErrorDetails: webhookError || 'Verified OK',
      };

      runtimeVault.setBot(botRecord, plainToken);

      res.json({
        ok: true,
        resolvedBotId: effectiveBotId,
        reusedExistingBot,
        encryptedToken: newEncrypted,
        tokenMasked,
        botPlatformId: botRecord.botPlatformId,
        botUsername: botRecord.botUsername,
        displayName: testResult.displayName,
        subscribersCount: testResult.subscribersCount,
        webhookUrl: botRecord.webhookUrl,
        webhookStatus: botRecord.webhookStatus,
        syncMode: botRecord.syncMode,
        lastSyncAt: nowIso,
        lastError: webhookError,
        healthStatus: botRecord.healthStatus,
        lastCheckedAt: nowIso,
        healthErrorDetails: botRecord.healthErrorDetails,
        reachability,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Verification failed',
      });
    }
  });

  // Live technical diagnostics endpoint (Owner or Admin technical check — NO customer data)
  app.post('/api/bots/:botId/diagnose', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const botId = String(req.params.botId || '').trim();
      const ownership = await assertBotTechnicalAccess(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }

      const { encryptedToken, platform, baseUrlOverride } = (req.body || {}) as {
        encryptedToken?: string;
        platform?: Platform;
        baseUrlOverride?: string;
      };

      let plainToken = ownership.entry?.plainToken || '';
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: 'Bot token not found.' });
        return;
      }

      const resolvedPlatform = ownership.entry?.bot.platform || platform || 'telegram';
      const baseUrl = (baseUrlOverride || resolvePublicBaseUrl(req)).replace(/\/+$/, '');

      if (resolvedPlatform === 'facebook') {
        const fbCheck = await verifyFacebookPageTokenAndSubscription(
          ownership.entry?.bot.botPlatformId || '',
          plainToken
        );
        const reachability = await diagnoseWebhookReachability(baseUrl);
        res.json({
          ok: true,
          platform: resolvedPlatform,
          botTest: {
            ok: fbCheck.ok,
            platformId: ownership.entry?.bot.botPlatformId || '',
            displayName: fbCheck.pageName || ownership.entry?.bot.name || 'Facebook Page',
            webhookUrl: fbCheck.subscribed ? `${baseUrl}/api/webhooks/facebook` : '',
            error: fbCheck.error,
          },
          reachability,
          testedBaseUrl: baseUrl,
        });
        return;
      }

      const [botTest, reachability] = await Promise.all([
        resolvedPlatform === 'telegram' ? testTelegramBot(plainToken) : testViberBot(plainToken),
        diagnoseWebhookReachability(baseUrl),
      ]);

      res.json({
        ok: true,
        platform: resolvedPlatform,
        botTest,
        reachability,
        testedBaseUrl: baseUrl,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Diagnostics failed',
      });
    }
  });

  app.post('/api/bots/:botId/webhook', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const botId = String(req.params.botId);
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: You do not own this bot.' });
        return;
      }

      const { action, webhookUrl, encryptedToken, platform } = req.body as {
        action: 'set' | 'remove' | 'polling';
        webhookUrl?: string;
        encryptedToken?: string;
        platform: 'viber' | 'telegram';
      };

      const entry = ownership.entry;
      let plainToken = entry?.plainToken || '';
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: 'Bot token not available in vault.' });
        return;
      }

      const targetUrl =
        webhookUrl?.trim() || `${resolvePublicBaseUrl(req)}/api/webhooks/${platform}/${botId}`;
      const baseOrigin = targetUrl.replace(/\/api\/webhooks\/.*$/, '');

      if (platform === 'telegram') {
        if (action === 'polling') {
          const del = await deleteTelegramWebhook(plainToken);
          if (entry) {
            entry.bot.syncMode = 'polling';
            entry.bot.webhookStatus = 'polling';
            entry.bot.webhookUrl = '';
            entry.bot.lastError = del.error || '';
            runtimeVault.setBot(entry.bot, plainToken);
          }
          res.json({ ok: del.ok, webhookStatus: 'polling', webhookUrl: '', error: del.error });
          return;
        }
        if (action === 'remove') {
          const del = await deleteTelegramWebhook(plainToken);
          res.json({ ok: del.ok, webhookStatus: 'unset', webhookUrl: '', error: del.error });
          return;
        }

        const reachability = await diagnoseWebhookReachability(baseOrigin);
        if (reachability.blockedByAuthProxy) {
          res.json({
            ok: false,
            webhookStatus: 'error',
            webhookUrl: targetUrl,
            reachability,
            error: reachability.reason,
          });
          return;
        }
        const secretToken = deriveTelegramSecretToken(botId);
        const setRes = await setTelegramWebhook(plainToken, targetUrl, secretToken);
        if (entry && setRes.ok) {
          entry.bot.syncMode = 'webhook';
          entry.bot.webhookStatus = 'active';
          entry.bot.webhookUrl = targetUrl;
          entry.bot.lastError = '';
          runtimeVault.setBot(entry.bot, plainToken);
        }
        res.json({
          ok: setRes.ok,
          webhookStatus: setRes.ok ? 'active' : 'error',
          webhookUrl: targetUrl,
          reachability,
          error: setRes.error,
        });
        return;
      }

      // Viber
      if (action === 'remove') {
        const rem = await removeViberWebhook(plainToken);
        res.json({ ok: rem.ok, webhookStatus: 'unset', webhookUrl: '', error: rem.error });
        return;
      }
      const reachability = await diagnoseWebhookReachability(baseOrigin);
      if (reachability.blockedByAuthProxy) {
        res.json({
          ok: false,
          webhookStatus: 'error',
          webhookUrl: targetUrl,
          reachability,
          error: reachability.reason,
        });
        return;
      }
      const vRes = await setViberWebhook(plainToken, targetUrl);
      if (entry && vRes.ok) {
        entry.bot.webhookStatus = 'active';
        entry.bot.webhookUrl = targetUrl;
        entry.bot.lastError = '';
        runtimeVault.setBot(entry.bot, plainToken);
      }
      res.json({
        ok: vRes.ok,
        webhookStatus: vRes.ok ? 'active' : 'error',
        webhookUrl: targetUrl,
        reachability,
        error: vRes.error,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Webhook operation failed',
      });
    }
  });

  app.post('/api/bots/:botId/disconnect', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    const botId = String(req.params.botId);
    const ownership = await assertStrictBotOwner(botId, req);
    if (!ownership.allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    if (ownership.entry) {
      ownership.entry.bot.status = 'disconnected';
      runtimeVault.setBot(ownership.entry.bot, ownership.entry.plainToken);
    }
    res.json({ ok: true });
  });

  app.delete('/api/bots/:botId', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    const botId = String(req.params.botId);
    const ownership = await assertStrictBotOwner(botId, req);
    if (!ownership.allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    runtimeVault.deleteBot(botId);
    res.json({ ok: true });
  });

  // Send real reply to customer in Inbox (Strict Owner Only + Maintenance Gate)
  app.post('/api/messages/send', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const sub = await checkOwnerSubscription(
        req.user!.uid,
        req.user!.email,
        req.headers.authorization
      );
      if (!sub.active) {
        res.status(403).json({ ok: false, error: sub.reason });
        return;
      }

      const {
        botId,
        platformUserId,
        messageType,
        text,
        mediaUrl,
        localFilePath,
        fileBase64,
        fileName,
        fileSize,
        encryptedToken,
        platform,
        botName,
      } = req.body as {
        botId: string;
        platformUserId: string;
        messageType: MessageType;
        text?: string;
        mediaUrl?: string;
        localFilePath?: string;
        fileBase64?: string;
        fileName?: string;
        fileSize?: number;
        encryptedToken?: string;
        platform?: Platform;
        botName?: string;
      };

      const cleanBotId = String(botId || '').trim();
      const cleanPlatformUserId = String(platformUserId || '').trim();
      const cleanMessageType: MessageType =
        messageType === 'image' || messageType === 'audio' || messageType === 'file'
          ? messageType
          : 'text';
      const cleanText = typeof text === 'string' ? text.trim() : '';

      if (!cleanBotId) {
        res.status(400).json({ ok: false, error: 'Bot ID is required to send a reply.' });
        return;
      }
      if (!cleanPlatformUserId) {
        res.status(400).json({
          ok: false,
          error: 'Customer platform user / chat ID is missing for this conversation.',
        });
        return;
      }
      if (cleanMessageType === 'text' && !cleanText) {
        res.status(400).json({ ok: false, error: 'Message text cannot be empty.' });
        return;
      }

      const ownership = await assertStrictBotOwner(cleanBotId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: Bot does not belong to your account.' });
        return;
      }

      if (mediaUrl && !isSafeMediaUrl(mediaUrl)) {
        res.status(400).json({ ok: false, error: 'Unsafe or invalid media URL.' });
        return;
      }

      let entry = ownership.entry;
      let plainToken = entry?.plainToken || '';
      if (!plainToken && encryptedToken) {
        try {
          plainToken = decryptToken(encryptedToken);
        } catch {
          res.status(400).json({
            ok: false,
            error:
              'Bot token could not be decrypted on server. Please re-enter the Bot Token in Bot Management.',
          });
          return;
        }
      }
      const resolvedPlatform = entry?.bot.platform || platform;

      if (!plainToken || !resolvedPlatform) {
        res.status(400).json({
          ok: false,
          error: 'Bot is not connected or token is missing in server vault.',
        });
        return;
      }

      // Refresh stale vault status from Firestore if vault says disconnected
      if (entry && entry.bot.status !== 'connected') {
        const fsBot = await fetchBotFromFirestore(cleanBotId, req.headers.authorization);
        if (fsBot && fsBot.ownerUid === req.user!.uid && fsBot.status === 'connected') {
          runtimeVault.setBot(fsBot, plainToken);
          entry = runtimeVault.getBot(cleanBotId);
        }
      }

      if (entry && entry.bot.status !== 'connected') {
        res.status(400).json({
          ok: false,
          error: 'Bot is currently disconnected. Connect the bot before sending messages.',
        });
        return;
      }

      const sendRes =
        resolvedPlatform === 'telegram'
          ? await sendTelegramMessage(plainToken, cleanPlatformUserId, {
              messageType: cleanMessageType,
              text: cleanText,
              mediaUrl,
              fileName,
              localFilePath,
              fileBase64,
            })
          : resolvedPlatform === 'facebook'
          ? await sendFacebookMessage(entry?.bot.botPlatformId || '', plainToken, cleanPlatformUserId, {
              messageType: cleanMessageType,
              text: cleanText,
              mediaUrl,
            })
          : await sendViberMessage(plainToken, cleanPlatformUserId, {
              messageType: cleanMessageType,
              text: cleanText,
              mediaUrl,
              fileName,
              fileSize,
              senderName: entry?.bot.name || botName || 'FOREVER BOT',
            });

      if (!sendRes.ok) {
        res.status(400).json({ ok: false, error: maskSensitiveText(sendRes.error || 'Failed to send reply.') });
        return;
      }

      res.json({ ok: true, platformMessageId: sendRes.platformMessageId || '' });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to send message',
      });
    }
  });

  // Real Broadcast Queue Processor with Rate Limiting, Deduplication & Cancellation
  app.post('/api/broadcasts/send', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const sub = await checkOwnerSubscription(
        req.user!.uid,
        req.user!.email,
        req.headers.authorization
      );
      if (!sub.active) {
        res.status(403).json({ ok: false, error: sub.reason });
        return;
      }

      const {
        broadcastId,
        botId,
        recipients,
        messageType,
        text,
        mediaUrl,
        localFilePath,
        fileBase64,
        fileName,
        fileSize,
        dedupeKey,
        rateLimitMs,
        encryptedToken,
        platform,
        botName,
        messagingTag,
      } = req.body as {
        broadcastId: string;
        botId: string;
        recipients: Array<{
          customerId: string;
          platformUserId: string;
          displayName: string;
          lastIncomingAt?: string;
        }>;
        messageType: MessageType;
        text?: string;
        mediaUrl?: string;
        localFilePath?: string;
        fileBase64?: string;
        fileName?: string;
        fileSize?: number;
        dedupeKey?: string;
        rateLimitMs?: number;
        encryptedToken?: string;
        platform?: Platform;
        botName?: string;
        messagingTag?: BroadcastMessagingTag;
      };

      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: Bot does not belong to your account.' });
        return;
      }

      if (mediaUrl && !isSafeMediaUrl(mediaUrl)) {
        res.status(400).json({ ok: false, error: 'Unsafe or invalid media URL.' });
        return;
      }

      if (!Array.isArray(recipients) || recipients.length === 0) {
        res.status(400).json({ ok: false, error: 'At least one eligible recipient is required.' });
        return;
      }

      if (dedupeKey) {
        const scopedKey = `${req.user!.uid}:${dedupeKey}`;
        const prev = recentBroadcastKeys.get(scopedKey);
        if (prev && Date.now() - prev < 3 * 60 * 1000) {
          res.status(409).json({
            ok: false,
            error: 'Duplicate broadcast prevented. Identical campaign was sent recently.',
          });
          return;
        }
        recentBroadcastKeys.set(scopedKey, Date.now());
      }

      const entry = ownership.entry;
      let plainToken = entry?.plainToken || '';
      if (!plainToken && encryptedToken) {
        try {
          plainToken = decryptToken(encryptedToken);
        } catch {
          res.status(400).json({
            ok: false,
            error:
              'Bot token could not be decrypted on server. Please reconnect this bot in Bot Management.',
          });
          return;
        }
      }
      const resolvedPlatform = entry?.bot.platform || platform;

      if (!plainToken || !resolvedPlatform) {
        res.status(400).json({ ok: false, error: 'Bot is not connected in server vault.' });
        return;
      }
      if (entry && entry.bot.status !== 'connected') {
        res.status(400).json({ ok: false, error: 'Selected bot is disconnected.' });
        return;
      }
      if (entry?.bot.permissions?.allowBroadcast === false) {
        res.status(403).json({ ok: false, error: 'Broadcast permission is disabled for this bot.' });
        return;
      }

      const uniqueRecipients = Array.from(
        new Map(recipients.map((r) => [r.platformUserId, r])).values()
      );

      const ownerUid = req.user!.uid;
      const authHeader = req.headers.authorization;
      const controller = runtimeVault.registerBroadcastController(broadcastId, ownerUid);
      const delayMs = Math.min(Math.max(Number(rateLimitMs || 150), 80), 5000);
      const resolvedTag: BroadcastMessagingTag =
        messagingTag &&
        ['CONFIRMED_EVENT_UPDATE', 'POST_PURCHASE_UPDATE', 'ACCOUNT_UPDATE'].includes(messagingTag)
          ? messagingTag
          : 'RESPONSE';

      const runQueue = async () => {
        let successCount = 0;
        let failedCount = 0;
        const deliveryReport: BroadcastDeliveryReportItem[] = [];

        for (const recipient of uniqueRecipients) {
          if (controller.cancelled) break;

          let sendRes: { ok: boolean; platformMessageId?: string; error?: string };

          if (resolvedPlatform === 'facebook') {
            if (resolvedTag === 'RESPONSE') {
              const win = checkFacebook24HourWindow(recipient.lastIncomingAt);
              if (!win.within24h) {
                sendRes = {
                  ok: false,
                  error:
                    'Outside Meta 24-hour standard messaging window (customer must message within 24h or select a Meta-approved non-promotional tag).',
                };
              } else {
                sendRes = await sendFacebookMessage(
                  entry?.bot.botPlatformId || '',
                  plainToken,
                  recipient.platformUserId,
                  {
                    messageType,
                    text,
                    mediaUrl,
                    messagingTag: 'RESPONSE',
                  }
                );
              }
            } else {
              sendRes = await sendFacebookMessage(
                entry?.bot.botPlatformId || '',
                plainToken,
                recipient.platformUserId,
                {
                  messageType,
                  text,
                  mediaUrl,
                  messagingTag: resolvedTag,
                }
              );
            }
          } else if (resolvedPlatform === 'telegram') {
            sendRes = await sendTelegramMessage(plainToken, recipient.platformUserId, {
              messageType,
              text,
              mediaUrl,
              fileName,
              localFilePath,
              fileBase64,
            });
          } else {
            sendRes = await sendViberMessage(plainToken, recipient.platformUserId, {
              messageType,
              text,
              mediaUrl,
              fileName,
              fileSize,
              senderName: entry?.bot.name || botName || 'FOREVER BOT',
            });
          }

          if (sendRes.ok) {
            successCount++;
          } else {
            failedCount++;
          }

          deliveryReport.push({
            customerId: recipient.customerId,
            displayName: recipient.displayName || recipient.platformUserId,
            status: sendRes.ok ? 'sent' : 'failed',
            ...(sendRes.error ? { error: maskSensitiveText(sendRes.error).slice(0, 280) } : {}),
          });

          const outMsgId = `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          const outTimestamp = new Date().toISOString();

          const outPayload = {
            ownerUid,
            botId,
            platform: resolvedPlatform,
            customerId: recipient.customerId,
            platformUserId: recipient.platformUserId,
            messageId: outMsgId,
            platformMessageId: sendRes.platformMessageId || '',
            senderType: 'broadcast' as const,
            messageType,
            text: text || '',
            mediaUrl: mediaUrl || '',
            fileName: fileName || '',
            status: sendRes.ok ? ('sent' as const) : ('failed' as const),
            errorMessage: sendRes.error || '',
            timestampIso: outTimestamp,
          };

          if (IS_SERVERLESS || !hasActiveWsClient(ownerUid)) {
            const saved = await persistOutgoingMessageToFirestore({ ...outPayload, authHeader });
            if (!saved) {
              runtimeVault.queuePendingEvent({ type: 'outgoing_message', payload: outPayload });
            }
            await updateBroadcastProgressInFirestore({
              broadcastId,
              successCount,
              failedCount,
              status: 'running',
              deliveryReport,
              authHeader,
            });
          } else {
            const outEvt = runtimeVault.queuePendingEvent({
              type: 'outgoing_message',
              payload: outPayload,
            });

            broadcastToClients(ownerUid, {
              type: 'broadcast:progress',
              syncEventId: outEvt.id,
              data: {
                broadcastId,
                totalTargets: uniqueRecipients.length,
                successCount,
                failedCount,
                status: 'running',
                deliveryReport: deliveryReport.slice(0, 100),
                messagePayload: outEvt.payload,
              },
            });
          }

          await new Promise((r) => setTimeout(r, delayMs));
        }

        const finalStatus = controller.cancelled
          ? 'cancelled'
          : successCount === 0 && failedCount > 0
          ? 'failed'
          : 'completed';
        const completedAt = new Date().toISOString();

        runtimeVault.cleanupBroadcast(broadcastId);
        if (IS_SERVERLESS || !hasActiveWsClient(ownerUid)) {
          await updateBroadcastProgressInFirestore({
            broadcastId,
            successCount,
            failedCount,
            status: finalStatus,
            completedAt,
            deliveryReport,
            authHeader,
          });
        } else {
          broadcastToClients(ownerUid, {
            type: 'broadcast:progress',
            data: {
              broadcastId,
              totalTargets: uniqueRecipients.length,
              successCount,
              failedCount,
              status: finalStatus,
              completedAt,
              deliveryReport: deliveryReport.slice(0, 100),
            },
          });
        }
        return { successCount, failedCount, finalStatus, deliveryReport: deliveryReport.slice(0, 100) };
      };

      if (IS_SERVERLESS) {
        const result = await runQueue();
        res.json({ ok: true, queued: uniqueRecipients.length, ...result });
      } else {
        res.json({ ok: true, queued: uniqueRecipients.length });
        void runQueue();
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Broadcast launch failed',
      });
    }
  });

  app.post('/api/broadcasts/:broadcastId/cancel', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    const cancelled = runtimeVault.cancelBroadcast(
      String(req.params.broadcastId),
      req.user!.uid
    );
    res.json({ ok: true, cancelled });
  });

  // Test Flow Automation (Strict ownerUid only)
  app.post('/api/flows/test', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const { flow, sampleText, botId, platformUserId, liveSend } = req.body as {
        flow: FlowRecord;
        sampleText: string;
        botId?: string;
        platformUserId?: string;
        liveSend?: boolean;
      };

      if (liveSend) {
        const sub = await checkOwnerSubscription(
          req.user!.uid,
          req.user!.email,
          req.headers.authorization
        );
        if (!sub.active) {
          res.status(403).json({ ok: false, error: sub.reason });
          return;
        }
      }

      if (botId) {
        const ownership = await assertStrictBotOwner(botId, req);
        if (!ownership.allowed) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
      }

      const entry = botId
        ? await resolveBotEntry(botId, req.headers.authorization)
        : runtimeVault.getBotsByOwner(req.user!.uid)[0];

      const safeEntry = entry && entry.bot.ownerUid === req.user!.uid ? entry : undefined;

      const fallbackBot: BotRecord = safeEntry?.bot || {
        id: 'dry_run_bot',
        ownerUid: req.user!.uid,
        name: 'Test Bot',
        platform: flow.platform === 'viber' ? 'viber' : 'telegram',
        status: 'connected',
      };

      const result = await executeFlow(flow, {
        bot: fallbackBot,
        plainToken: safeEntry?.plainToken || '',
        platformUserId: platformUserId || 'dry_run_user',
        customerId: 'dry_run_customer',
        incomingText: sampleText || '',
        dryRun: !liveSend || !safeEntry?.plainToken || !platformUserId,
      });

      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Flow test failed',
      });
    }
  });

  // ========================
  // ADMIN CONTROL PLANE ROUTES (Zero Customer Privacy Leak)
  // ========================

  // Approve or Reject Payment Request (Upgrades User Plan ONLY upon Approve)
  app.post('/api/admin/payments/:paymentId/decision', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const paymentId = String(req.params.paymentId || '').trim();
      const { decision, adminNote } = (req.body || {}) as {
        decision?: 'approved' | 'rejected';
        adminNote?: string;
      };
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ ok: false, error: 'Decision must be approved or rejected.' });
        return;
      }

      const payment = await fetchPaymentRequestFromFirestore(paymentId, req.headers.authorization);
      if (!payment) {
        res.status(404).json({ ok: false, error: 'Payment request not found.' });
        return;
      }

      let upgradeUser:
        | {
            planName: string;
            planStartDate: string;
            expiresAt: string;
            isLifetime: boolean;
            maxBots: number;
            maxViberBots: number;
            maxTelegramBots: number;
            maxFacebookPages: number;
          }
        | undefined;

      if (decision === 'approved') {
        const pricing =
          (await fetchPricingConfigFromFirestore(req.headers.authorization)) || DEFAULT_PRICING_CONFIG;
        const matchedPlan = pricing.plans.find(
          (p) =>
            p.id === payment.subscriptionLevelId ||
            p.name.toLowerCase() === payment.subscriptionLevel.toLowerCase()
        );
        const durationDays =
          typeof matchedPlan?.durationDays === 'number'
            ? matchedPlan.durationDays
            : Number(payment.durationDays || 30);
        const isLifetime = durationDays >= 3650 || matchedPlan?.id === 'lifetime';
        const now = new Date();
        const planStartDate = now.toISOString();
        const expiresAt = isLifetime
          ? 'lifetime'
          : new Date(now.getTime() + Math.max(1, durationDays) * 86_400_000).toISOString();
        const maxViberBots =
          typeof matchedPlan?.maxViberBots === 'number'
            ? matchedPlan.maxViberBots
            : Number(payment.maxViberBots ?? 3);
        const maxTelegramBots =
          typeof matchedPlan?.maxTelegramBots === 'number'
            ? matchedPlan.maxTelegramBots
            : Number(payment.maxTelegramBots ?? 3);
        const maxFacebookPages =
          typeof matchedPlan?.maxFacebookPages === 'number'
            ? matchedPlan.maxFacebookPages
            : Number(payment.maxFacebookPages ?? Math.max(2, maxViberBots));
        const maxBots = Math.max(
          maxViberBots + maxTelegramBots + maxFacebookPages,
          typeof matchedPlan?.maxBots === 'number'
            ? matchedPlan.maxBots
            : maxViberBots + maxTelegramBots + maxFacebookPages
        );

        upgradeUser = {
          planName: matchedPlan?.name || payment.subscriptionLevel,
          planStartDate,
          expiresAt,
          isLifetime,
          maxBots,
          maxViberBots,
          maxTelegramBots,
          maxFacebookPages,
        };
      }

      const ok = await decidePaymentRequestInFirestore({
        payment,
        decision,
        adminNote: String(adminNote || '').slice(0, 500),
        reviewedByEmail: req.user!.email || req.user!.uid,
        upgradeUser,
        authHeader: req.headers.authorization,
      });

      if (!ok) {
        res.status(500).json({ ok: false, error: 'Failed to update payment & subscription in database.' });
        return;
      }

      if (decision === 'approved' && upgradeUser) {
        const existingProfile =
          runtimeVault.getUserProfile(payment.uid) ||
          (await fetchUserProfileFromFirestore(payment.uid, req.headers.authorization));
        if (existingProfile) {
          runtimeVault.setUserProfile({
            ...existingProfile,
            ...upgradeUser,
            lastPaymentStatus: 'approved',
          });
        }
      }

      emitAdminAudit(req, {
        action: decision === 'approved' ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
        targetType: 'payment',
        targetId: paymentId,
        summary: `${decision.toUpperCase()} payment ${payment.amount} (${payment.bankType}, Tx: ${payment.transactionId}) for ${payment.userEmail} -> ${payment.subscriptionLevel}`,
      });

      res.json({ ok: true, decision, upgradeUser });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Payment decision failed',
      });
    }
  });

  // Admin Bot Inventory (Strictly Technical Metadata Only — Zero Customer Data or Plain Tokens)
  app.get('/api/admin/bots', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const remoteBots = await fetchAllBotsTechnicalFromFirestore(req.headers.authorization);
      const vaultBots = runtimeVault.getAllBots();
      const map = new Map(remoteBots.map((b) => [b.id, b]));
      for (const vb of vaultBots) {
        if (!map.has(vb.bot.id)) {
          map.set(vb.bot.id, {
            id: vb.bot.id,
            ownerUid: vb.bot.ownerUid,
            name: vb.bot.name,
            platform: vb.bot.platform,
            status: vb.bot.status,
            botUsername: vb.bot.botUsername || '',
            botPlatformId: vb.bot.botPlatformId || '',
            tokenMasked: vb.bot.tokenMasked || '••••••',
            webhookStatus: vb.bot.webhookStatus || 'unset',
            syncMode: vb.bot.syncMode || 'polling',
            healthStatus: vb.bot.healthStatus || (vb.bot.status === 'connected' ? 'connected' : 'disconnected'),
            lastCheckedAt: vb.bot.lastCheckedAt || vb.bot.lastSyncAt || '',
            healthErrorDetails: vb.bot.healthErrorDetails || vb.bot.lastError || '',
          });
        }
      }
      res.json({ ok: true, bots: Array.from(map.values()) });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to fetch technical bot list',
      });
    }
  });

  // Admin Single Bot Technical Health Check
  app.post('/api/admin/bots/:botId/health-check', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const botId = String(req.params.botId || '').trim();
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      const vaultEntry = await resolveBotEntry(botId, req.headers.authorization);
      const bot = fsBot || vaultEntry?.bot;

      if (!bot) {
        res.status(404).json({ ok: false, error: 'Bot not found.' });
        return;
      }

      let plainToken = vaultEntry?.plainToken || '';
      if (!plainToken && bot.encryptedToken) {
        try {
          plainToken = decryptToken(bot.encryptedToken);
          runtimeVault.setBot(bot, plainToken);
        } catch {
          plainToken = '';
        }
      }

      const baseUrl = resolvePublicBaseUrl(req);
      const report = await runBotTechnicalHealthCheck(bot, plainToken, baseUrl);

      await updateBotHealthInFirestore(
        bot.id,
        {
          healthStatus: report.healthStatus,
          lastCheckedAt: report.lastCheckedAt,
          healthErrorDetails: report.errorDetails,
          webhookStatus:
            report.healthStatus === 'webhook_error'
              ? 'error'
              : report.healthStatus === 'connected' && bot.syncMode === 'webhook'
              ? 'active'
              : undefined,
        },
        req.headers.authorization
      );

      if (vaultEntry) {
        vaultEntry.bot.healthStatus = report.healthStatus;
        vaultEntry.bot.lastCheckedAt = report.lastCheckedAt;
        vaultEntry.bot.healthErrorDetails = report.errorDetails;
        runtimeVault.setBot(vaultEntry.bot, vaultEntry.plainToken);
      }

      emitAdminAudit(req, {
        action: 'BOT_HEALTH_CHECK',
        targetType: 'bot_health',
        targetId: bot.id,
        summary: `Checked ${bot.platform} bot "${bot.name}": ${report.healthStatus}`,
      });

      res.json({ ok: true, report });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Health check failed',
      });
    }
  });

  // Admin Bulk Bot Technical Health Check
  app.post('/api/admin/bots/health-check-all', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const bots = await fetchAllBotsTechnicalFromFirestore(req.headers.authorization);
      const baseUrl = resolvePublicBaseUrl(req);
      const reports = [];
      for (const techBot of bots.slice(0, 50)) {
        const fsBot = await fetchBotFromFirestore(techBot.id, req.headers.authorization);
        const vaultEntry = await resolveBotEntry(techBot.id, req.headers.authorization);
        const fullBot = fsBot || vaultEntry?.bot;
        if (!fullBot) continue;

        let plainToken = vaultEntry?.plainToken || '';
        if (!plainToken && fullBot.encryptedToken) {
          try {
            plainToken = decryptToken(fullBot.encryptedToken);
          } catch {
            plainToken = '';
          }
        }
        const report = await runBotTechnicalHealthCheck(fullBot, plainToken, baseUrl);
        await updateBotHealthInFirestore(
          fullBot.id,
          {
            healthStatus: report.healthStatus,
            lastCheckedAt: report.lastCheckedAt,
            healthErrorDetails: report.errorDetails,
          },
          req.headers.authorization
        );
        reports.push(report);
      }

      emitAdminAudit(req, {
        action: 'BOT_HEALTH_CHECK_ALL',
        targetType: 'bot_health',
        summary: `Ran technical health check across ${reports.length} bots`,
      });

      res.json({ ok: true, reports });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Bulk health check failed',
      });
    }
  });

  // Admin Security Center Telemetry (Events, Active Sessions, Audit Logs)
  app.get('/api/admin/security', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const [fsEvents, fsSessions, fsAudits] = await Promise.all([
        fetchSecurityEventsFromFirestore(req.headers.authorization),
        fetchUserSessionsFromFirestore(req.headers.authorization),
        fetchAdminAuditLogsFromFirestore(req.headers.authorization),
      ]);

      const mergedEventsMap = new Map<string, SecurityEventRecord>();
      for (const e of fsEvents) mergedEventsMap.set(e.id, e);
      for (const e of runtimeVault.getSecurityEvents()) mergedEventsMap.set(e.id, e);

      const mergedSessionsMap = new Map(fsSessions.map((s) => [s.id, s]));
      for (const s of runtimeVault.getAllSessions()) {
        const prev = mergedSessionsMap.get(s.id);
        mergedSessionsMap.set(s.id, {
          ...prev,
          ...s,
          isRevoked: Boolean(prev?.isRevoked || s.isRevoked),
        });
      }

      const mergedAuditsMap = new Map<string, AdminAuditLogRecord>();
      for (const a of fsAudits) mergedAuditsMap.set(a.id, a);
      for (const a of runtimeVault.getAdminAuditLogs()) mergedAuditsMap.set(a.id, a);

      res.json({
        ok: true,
        securityEvents: Array.from(mergedEventsMap.values()).sort((a, b) =>
          b.createdAtIso.localeCompare(a.createdAtIso)
        ),
        sessions: Array.from(mergedSessionsMap.values()).sort((a, b) =>
          b.lastSeenAt.localeCompare(a.lastSeenAt)
        ),
        auditLogs: Array.from(mergedAuditsMap.values()).sort((a, b) =>
          b.createdAtIso.localeCompare(a.createdAtIso)
        ),
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to fetch security center data',
      });
    }
  });

  // Admin Terminate / Revoke User Session Immediately
  app.post('/api/admin/sessions/:sessionId/revoke', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const sessionId = String(req.params.sessionId || '').trim();
      const { targetUid } = (req.body || {}) as { targetUid?: string };
      if (!sessionId) {
        res.status(400).json({ ok: false, error: 'Invalid session ID.' });
        return;
      }

      const revokedBy = req.user!.email || req.user!.uid;
      const sess = runtimeVault.revokeSession(sessionId, revokedBy);
      const resolvedUid = targetUid || sess?.uid;
      if (resolvedUid) {
        runtimeVault.revokeAllUserSessions(resolvedUid, revokedBy);
      }
      sessionCheckCache.set(sessionId, { revoked: true, checkedAtMs: Date.now() });

      await revokeUserSessionInFirestore(sessionId, revokedBy, resolvedUid, req.headers.authorization);

      emitSecurityEvent(
        {
          type: 'session_revoked',
          severity: 'warning',
          uid: resolvedUid || '',
          email: sess?.email || '',
          route: `/api/admin/sessions/${sessionId}/revoke`,
          message: `Session ${sessionId} terminated by Administrator (${revokedBy})`,
        },
        req.headers.authorization
      );

      emitAdminAudit(req, {
        action: 'SESSION_REVOKED',
        targetType: 'security',
        targetId: sessionId,
        summary: `Terminated session ${sessionId} (${sess?.email || resolvedUid || 'user'})`,
      });

      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to revoke session',
      });
    }
  });

  // Admin Maintenance Mode Save & Publish (persists in Firestore + Vault)
  app.post('/api/admin/maintenance', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const body = (req.body || {}) as Partial<MaintenanceConfigRecord>;
      const nextConfig: MaintenanceConfigRecord = {
        ...DEFAULT_MAINTENANCE_CONFIG,
        ...body,
        id: 'maintenance',
        enabled: Boolean(body.enabled),
        updatedBy: req.user!.email || req.user!.uid,
        updatedAtIso: new Date().toISOString(),
      };

      const saved = await saveMaintenanceConfigToFirestore(nextConfig, req.headers.authorization);
      if (!saved) {
        res.status(500).json({ ok: false, error: 'Failed to save maintenance configuration to database.' });
        return;
      }

      runtimeVault.setMaintenanceConfig(nextConfig);
      lastMaintenanceFetchMs = Date.now();

      emitAdminAudit(req, {
        action: nextConfig.enabled ? 'MAINTENANCE_ENABLED' : 'MAINTENANCE_DISABLED',
        targetType: 'maintenance',
        targetId: 'maintenance',
        summary: `Published Maintenance Mode: ${nextConfig.enabled ? 'ON' : 'OFF'} — "${nextConfig.mainCaption}"`,
      });

      res.json({ ok: true, maintenance: nextConfig });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to save maintenance settings',
      });
    }
  });

  // Admin Audit Log Endpoint for Client-Direct Firestore Admin Actions
  app.post('/api/admin/audit', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { action, targetType, targetId, summary } = (req.body || {}) as {
      action?: string;
      targetType?: AdminAuditLogRecord['targetType'];
      targetId?: string;
      summary?: string;
    };
    if (!action || !summary) {
      res.status(400).json({ ok: false, error: 'Action and summary are required.' });
      return;
    }
    emitAdminAudit(req, {
      action,
      targetType: targetType || 'system',
      targetId,
      summary,
    });
    res.json({ ok: true });
  });

  // Admin Telegram Owner Notification Control & Monitoring (ZERO Customer Data — Technical Usage Only)
  app.get('/api/admin/telegram-notifications', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const [globalEnabled, fsUsers, fsBots] = await Promise.all([
        getEffectiveTelegramNotifyGlobalEnabled(req.headers.authorization, true),
        fetchAllUsersFromFirestore(req.headers.authorization),
        fetchAllBotsTechnicalFromFirestore(req.headers.authorization),
      ]);

      const userMap = new Map<string, UserProfileRecord>();
      for (const u of fsUsers) {
        if (u?.uid) {
          runtimeVault.setUserProfile(u);
          userMap.set(u.uid, u);
        }
      }

      const botsByOwner = new Map<string, AdminTechnicalBotView[]>();
      const seenBotIds = new Set<string>();
      for (const b of fsBots) {
        seenBotIds.add(b.id);
        const list = botsByOwner.get(b.ownerUid) || [];
        list.push(b);
        botsByOwner.set(b.ownerUid, list);
      }
      for (const vb of runtimeVault.getAllBots()) {
        if (seenBotIds.has(vb.bot.id)) continue;
        const list = botsByOwner.get(vb.bot.ownerUid) || [];
        list.push({
          id: vb.bot.id,
          ownerUid: vb.bot.ownerUid,
          name: vb.bot.name,
          platform: vb.bot.platform,
          status: vb.bot.status,
          botUsername: vb.bot.botUsername || '',
        });
        botsByOwner.set(vb.bot.ownerUid, list);
      }

      const configsByOwner = new Map<string, OwnerNotificationConfig>();
      for (const cfg of runtimeVault.getAllNotificationConfigs()) {
        configsByOwner.set(cfg.ownerUid, cfg);
      }

      const allUids = new Set<string>([
        ...userMap.keys(),
        ...configsByOwner.keys(),
        ...botsByOwner.keys(),
      ]);

      const users: AdminTelegramNotificationUserView[] = [];
      for (const uid of allUids) {
        const profile = userMap.get(uid) || runtimeVault.getUserProfile(uid);
        const cfg = configsByOwner.get(uid) || runtimeVault.getNotificationConfig(uid);
        const ownerBots = (botsByOwner.get(uid) || []).filter(
          (b) => b.platform === 'telegram'
        );
        const connectedTgBots = ownerBots.filter((b) => b.status === 'connected');
        const selectedBot =
          (cfg.telegramBotId && ownerBots.find((b) => b.id === cfg.telegramBotId)) ||
          connectedTgBots[0] ||
          ownerBots[0];

        const allowedByAdmin =
          typeof profile?.telegramNotifyAllowed === 'boolean'
            ? profile.telegramNotifyAllowed
            : runtimeVault.getUserTelegramNotifyAllowed(uid);
        const isLinked = Boolean(cfg.telegramChatId);
        const telegramEnabled = Boolean(cfg.telegramEnabled);
        const isUsing = Boolean(
          globalEnabled &&
            allowedByAdmin &&
            telegramEnabled &&
            isLinked &&
            connectedTgBots.length > 0
        );
        const telemetry = runtimeVault.getTelegramNotifyTelemetry(uid);

        users.push({
          uid,
          email: profile?.email || uid,
          displayName: profile?.displayName || '',
          planName: profile?.planName || '',
          allowedByAdmin,
          telegramEnabled,
          isUsing,
          isLinked,
          telegramChatId: cfg.telegramChatId || '',
          telegramUsername: cfg.telegramUsername || '',
          deliveryBotId: selectedBot?.id || cfg.telegramBotId || '',
          deliveryBotName: selectedBot?.name || telemetry.lastBotName || '',
          connectedTelegramBots: connectedTgBots.length,
          sentCount: telemetry.sentCount || 0,
          lastSentAt: telemetry.lastSentAt || '',
          lastError: telemetry.lastError || '',
          updatedAtIso: cfg.updatedAtIso || '',
        });
      }

      users.sort((a, b) => {
        if (a.isUsing !== b.isUsing) return a.isUsing ? -1 : 1;
        if (a.isLinked !== b.isLinked) return a.isLinked ? -1 : 1;
        return a.email.localeCompare(b.email);
      });

      const summary = {
        totalUsers: users.length,
        activelyUsing: users.filter((u) => u.isUsing).length,
        linkedCount: users.filter((u) => u.isLinked).length,
        allowedCount: users.filter((u) => u.allowedByAdmin).length,
        blockedCount: users.filter((u) => !u.allowedByAdmin).length,
      };

      res.json({
        ok: true,
        globalEnabled,
        summary,
        users,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Failed to load Telegram notification policy overview.',
      });
    }
  });

  app.post('/api/admin/telegram-notifications/global', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { enabled } = (req.body || {}) as { enabled?: boolean };
      if (typeof enabled !== 'boolean') {
        res.status(400).json({ ok: false, error: 'enabled boolean is required.' });
        return;
      }

      const actorEmail = req.user!.email || req.user!.uid;
      const saved = await saveNotificationPolicyToFirestore(
        enabled,
        actorEmail,
        req.headers.authorization
      );
      if (!saved) {
        res.status(500).json({
          ok: false,
          error: 'Failed to save global notification policy to Firestore.',
        });
        return;
      }

      runtimeVault.setTelegramOwnerNotifyGlobalEnabled(enabled);
      invalidateNotificationPolicyCache();

      emitAdminAudit(req, {
        action: enabled
          ? 'TG_OWNER_NOTIFY_GLOBAL_ENABLED'
          : 'TG_OWNER_NOTIFY_GLOBAL_DISABLED',
        targetType: 'notification_policy',
        targetId: 'notifications',
        summary: `Set global Telegram Owner Notifications to ${enabled ? 'ALLOWED (ON)' : 'PAUSED (OFF)'}`,
      });

      res.json({ ok: true, globalEnabled: enabled });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Failed to update global Telegram notification policy.',
      });
    }
  });

  app.post('/api/admin/telegram-notifications/users/:uid', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUid = String(req.params.uid || '').trim();
      const { allowed } = (req.body || {}) as { allowed?: boolean };
      if (!targetUid || !/^[a-zA-Z0-9_\-]{3,128}$/.test(targetUid)) {
        res.status(400).json({ ok: false, error: 'Invalid user ID.' });
        return;
      }
      if (typeof allowed !== 'boolean') {
        res.status(400).json({ ok: false, error: 'allowed boolean is required.' });
        return;
      }

      const saved = await updateUserTelegramNotifyAllowedInFirestore(
        targetUid,
        allowed,
        req.headers.authorization
      );
      if (!saved) {
        res.status(500).json({
          ok: false,
          error: 'Failed to update user Telegram notification permission in Firestore.',
        });
        return;
      }

      runtimeVault.setUserTelegramNotifyAllowed(targetUid, allowed);
      const profile = runtimeVault.getUserProfile(targetUid);

      emitAdminAudit(req, {
        action: allowed ? 'TG_OWNER_NOTIFY_USER_ALLOWED' : 'TG_OWNER_NOTIFY_USER_DISABLED',
        targetType: 'notification_policy',
        targetId: targetUid,
        summary: `${allowed ? 'Allowed' : 'Disabled'} Telegram Owner Notifications for ${profile?.email || targetUid}`,
      });

      res.json({ ok: true, uid: targetUid, allowed });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Failed to update user Telegram notification permission.',
      });
    }
  });

  // ========================
  // PUBLIC BOT WEBHOOKS (Signature / Secret Authenticated)
  // ========================

  app.post('/api/webhooks/telegram/:botId', async (req, res) => {
    const botId = String(req.params.botId || '').trim();
    const entry = await resolveBotEntry(botId);

    if (!entry || entry.bot.platform !== 'telegram' || entry.bot.status !== 'connected') {
      res.sendStatus(200);
      return;
    }

    // Verify X-Telegram-Bot-Api-Secret-Token if registered with Telegram setWebhook
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'] as string | undefined;
    if (entry.bot.syncMode === 'webhook' && !verifyTelegramSecretToken(botId, secretHeader)) {
      res.status(403).json({ ok: false, error: 'Invalid Telegram webhook secret token.' });
      return;
    }

    if (IS_SERVERLESS) {
      try {
        await processTelegramUpdate(entry.bot, entry.plainToken, req.body || {});
      } catch (err) {
        console.error('Telegram webhook error:', err);
      }
      res.sendStatus(200);
    } else {
      res.sendStatus(200);
      try {
        await processTelegramUpdate(entry.bot, entry.plainToken, req.body || {});
      } catch (err) {
        console.error('Telegram webhook error:', err);
      }
    }
  });

  app.post('/api/webhooks/viber/:botId', async (req, res) => {
    const botId = String(req.params.botId || '').trim();
    const entry = await resolveBotEntry(botId);
    const body = (req.body || {}) as Record<string, unknown>;

    // Viber sends a 'webhook' verification ping during set_webhook
    if (body.event === 'webhook') {
      const sig =
        (req.headers['x-viber-content-signature'] as string | undefined) ||
        (typeof req.query.sig === 'string' ? req.query.sig : undefined);
      if (sig && entry?.plainToken) {
        const rawBody =
          (req as express.Request & { rawBody?: string }).rawBody || JSON.stringify(body);
        if (!verifyViberSignature(rawBody, sig, entry.plainToken)) {
          res.status(403).json({ error: 'Invalid Viber signature' });
          return;
        }
      }
      res.status(200).json({ status: 0, status_message: 'ok' });
      return;
    }

    if (!entry || entry.bot.platform !== 'viber' || entry.bot.status !== 'connected') {
      res.status(200).json({ status: 0, status_message: 'ok' });
      return;
    }

    // Mandatory HMAC-SHA256 verification on all real Viber webhook events
    const sig =
      (req.headers['x-viber-content-signature'] as string | undefined) ||
      (typeof req.query.sig === 'string' ? req.query.sig : undefined);
    const rawBody =
      (req as express.Request & { rawBody?: string }).rawBody || JSON.stringify(body);
    if (!sig || !verifyViberSignature(rawBody, sig, entry.plainToken)) {
      res.status(403).json({ error: 'Missing or invalid Viber webhook signature' });
      return;
    }

    const handleViberBody = async () => {
      try {
        const event = String(body.event || '');
        if (event === 'message') {
          const sender = (body.sender || {}) as Record<string, unknown>;
          const message = (body.message || {}) as Record<string, unknown>;
          const senderId = String(sender.id || '');
          if (!senderId) return;

          runtimeVault.recordKnownViberSubscriber(
            entry.bot.ownerUid,
            entry.bot.id,
            senderId,
            String(sender.name || `Viber User ${senderId.slice(0, 6)}`),
            String(sender.avatar || '')
          );

          const vType = String(message.type || 'text');
          let messageType: MessageType = 'text';
          let text = String(message.text || '');
          let mediaUrl = '';
          let fileName = '';

          if (text) {
            const linked = runtimeVault.consumeNotificationLinkCode(text, 'viber');
            if (linked && (!linked.botId || linked.botId === entry.bot.id)) {
              const curCfg = runtimeVault.getNotificationConfig(linked.ownerUid);
              const existingSubs = Array.isArray(curCfg.viberSubscribers)
                ? curCfg.viberSubscribers
                : [];
              const dedupedSubs = [
                ...existingSubs.filter(
                  (s) => !(s.botId === entry.bot.id && s.subscriberId === senderId)
                ),
                {
                  botId: entry.bot.id,
                  subscriberId: senderId,
                  label: String(sender.name || `Owner Viber (${senderId.slice(0, 6)})`),
                  addedAtIso: new Date().toISOString(),
                },
              ];
              runtimeVault.setNotificationConfig(linked.ownerUid, {
                ...curCfg,
                viberEnabled: true,
                viberBotId: curCfg.viberBotId || entry.bot.id,
                viberUserId: curCfg.viberUserId || senderId,
                viberSubscribers: dedupedSubs,
              });
              await sendViberMessage(entry.plainToken, senderId, {
                messageType: 'text',
                text: `ForeverBot linked! Real-time customer notifications will now arrive on your Viber account (${String(sender.name || senderId)}).`,
                senderName: 'ForeverBot Alert',
              });
              return;
            }
          }

          if (vType === 'picture') {
            messageType = 'image';
            mediaUrl = String(message.media || '');
            if (!text) text = '[Photo]';
          } else if (vType === 'file') {
            messageType = 'file';
            mediaUrl = String(message.media || '');
            fileName = String(message.file_name || 'attachment');
            if (!text) text = `[File: ${fileName}]`;
          } else if (vType === 'video') {
            messageType = 'file';
            mediaUrl = String(message.media || '');
            fileName = 'video.mp4';
            if (!text) text = '[Video]';
          } else if (vType === 'sticker') {
            text = `[Sticker ${String(message.sticker_id || '')}]`.trim();
          } else if (vType === 'location') {
            const loc = (message.location || {}) as Record<string, unknown>;
            text = `[Location: ${loc.lat ?? ''}, ${loc.lon ?? ''}]`;
          } else if (vType === 'contact') {
            const c = (message.contact || {}) as Record<string, unknown>;
            text = `[Contact: ${c.name || ''} ${c.phone_number || ''}]`.trim();
          } else if (vType === 'url') {
            text = text || String(message.media || '[Link]');
          }

          if (!text) text = `[Viber ${vType}]`;

          await processIncomingMessagePipeline({
            bot: entry.bot,
            plainToken: entry.plainToken,
            platformUserId: senderId,
            platformName: String(sender.name || `Viber User ${senderId.slice(0, 6)}`),
            avatarUrl: String(sender.avatar || ''),
            platformMessageId: String(body.message_token || Date.now()),
            messageType,
            text,
            mediaUrl,
            fileName,
            timestampIso: new Date(
              typeof body.timestamp === 'number' ? body.timestamp : Date.now()
            ).toISOString(),
          });
        } else if (event === 'conversation_started' || event === 'subscribed') {
          const user = (body.user || {}) as Record<string, unknown>;
          const userId = String(user.id || '');
          if (!userId) return;
          runtimeVault.recordKnownViberSubscriber(
            entry.bot.ownerUid,
            entry.bot.id,
            userId,
            String(user.name || 'Viber Subscriber'),
            String(user.avatar || '')
          );
          await processIncomingMessagePipeline({
            bot: entry.bot,
            plainToken: entry.plainToken,
            platformUserId: userId,
            platformName: String(user.name || 'Viber Subscriber'),
            avatarUrl: String(user.avatar || ''),
            platformMessageId: `sub_${body.message_token || Date.now()}`,
            messageType: 'text',
            text: event === 'subscribed' ? '[Subscribed to bot]' : '[Started conversation]',
            timestampIso: new Date().toISOString(),
          });
        }
      } catch (err) {
        console.error('Viber webhook processing error:', err);
      }
    };

    if (IS_SERVERLESS) {
      await handleViberBody();
      res.status(200).json({ status: 0, status_message: 'ok' });
    } else {
      res.status(200).json({ status: 0, status_message: 'ok' });
      void handleViberBody();
    }
  });

  // ========================
  // FACEBOOK / META GRAPH API OAUTH, PAGES & MESSENGER PLATFORM WEBHOOKS
  // ========================

  async function buildFacebookStatusForOwner(
    uid: string,
    baseUrl: string,
    authHeader?: string
  ): Promise<FacebookConnectionStatus> {
    const metaCfg = getMetaAppConfig();
    const account = runtimeVault.getFacebookAccount(uid);
    const [fsBots, vaultBots] = await Promise.all([
      authHeader ? fetchUserBotsFromFirestore(uid, authHeader) : Promise.resolve([]),
      Promise.resolve(runtimeVault.getBotsByOwner(uid)),
    ]);

    const mergedFbBots = new Map<string, BotRecord>();
    for (const b of fsBots) {
      if (b.platform === 'facebook') mergedFbBots.set(b.botPlatformId || b.id, b);
    }
    for (const v of vaultBots) {
      if (v.bot.platform === 'facebook') mergedFbBots.set(v.bot.botPlatformId || v.bot.id, v.bot);
    }

    const pagesMap = new Map<string, FacebookPageCandidate>();
    if (account) {
      for (const p of account.pages) {
        const linkedBot = mergedFbBots.get(p.pageId);
        pagesMap.set(p.pageId, {
          pageId: p.pageId,
          name: p.name,
          category: p.category || '',
          avatarUrl: p.avatarUrl || '',
          tasks: p.tasks || [],
          hasMessagingPermission: p.hasMessagingPermission,
          isConnected: Boolean(linkedBot && linkedBot.status === 'connected'),
          botId: linkedBot?.id,
          botStatus: linkedBot?.status,
          webhookSubscribed: linkedBot?.webhookSubscribed ?? linkedBot?.webhookStatus === 'active',
          lastError: linkedBot?.lastError || '',
        });
      }
    }

    // Include any connected/previously synced Facebook Page bots not in current cached list
    for (const [pageKey, bot] of mergedFbBots.entries()) {
      const pid = bot.botPlatformId || pageKey;
      if (!pagesMap.has(pid)) {
        pagesMap.set(pid, {
          pageId: pid,
          name: bot.name,
          category: bot.pageCategory || '',
          avatarUrl: bot.avatarUrl || '',
          tasks: [],
          hasMessagingPermission: true,
          isConnected: bot.status === 'connected',
          botId: bot.id,
          botStatus: bot.status,
          webhookSubscribed: bot.webhookSubscribed ?? bot.webhookStatus === 'active',
          lastError: bot.lastError || '',
        });
      }
    }

    return {
      metaConfigured: metaCfg.configured,
      missingEnvVars: metaCfg.missingEnvVars,
      graphVersion: metaCfg.graphVersion,
      webhookUrl: `${baseUrl}/api/webhooks/facebook`,
      verifyToken: metaCfg.verifyToken,
      oauthRedirectUri: `${baseUrl}/api/facebook/oauth/callback`,
      accountConnected: Boolean(account),
      account: account
        ? {
            fbUserId: account.fbUserId,
            name: account.name,
            avatarUrl: account.avatarUrl || '',
            connectedAt: account.connectedAt,
            lastSyncedAt: account.lastSyncedAt,
            grantedScopes: account.grantedScopes,
            missingScopes: account.missingScopes,
          }
        : null,
      pages: Array.from(pagesMap.values()),
      requiredScopes: [...REQUIRED_META_SCOPES],
    };
  }

  app.get('/api/facebook/status', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const status = await buildFacebookStatusForOwner(
        req.user!.uid,
        baseUrl,
        req.headers.authorization
      );
      res.json({ ok: true, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to load Facebook integration status.',
      });
    }
  });

  app.get('/api/facebook/oauth/url', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    const metaCfg = getMetaAppConfig();
    if (!metaCfg.configured) {
      res.status(400).json({
        ok: false,
        code: 'META_NOT_CONFIGURED',
        missingEnvVars: metaCfg.missingEnvVars,
        error: `Meta App credentials (${metaCfg.missingEnvVars.join(', ')}) are not configured on the server yet.`,
      });
      return;
    }
    const baseUrl = resolvePublicBaseUrl(req);
    const redirectUri = `${baseUrl}/api/facebook/oauth/callback`;
    const state = signFacebookOAuthState({
      uid: req.user!.uid,
      origin: baseUrl,
      nonce: crypto.randomBytes(12).toString('hex'),
      exp: Date.now() + 10 * 60_000,
    });
    const built = buildFacebookOAuthUrl({ redirectUri, state });
    if (!built.ok) {
      res.status(400).json({ ok: false, error: built.error });
      return;
    }
    res.json({ ok: true, url: built.url, redirectUri });
  });

  const renderFacebookOAuthPopupHtml = (payload: {
    ok: boolean;
    error?: string;
    fbUserName?: string;
    pageCount?: number;
  }) => {
    const safeJson = JSON.stringify({ type: 'FB_OAUTH_RESULT', ...payload }).replace(/</g, '\\u003c');
    const title = payload.ok ? 'Facebook Account Connected' : 'Facebook Authorization Issue';
    const detail = payload.ok
      ? `Authorized ${payload.fbUserName || 'Facebook'} (${payload.pageCount ?? 0} Pages found). Returning to FOREVER BOT...`
      : payload.error || 'Facebook authorization did not complete.';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>
  body { background:#0B0608; color:#FAF7F2; font-family:system-ui,-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; }
  .card { max-width:420px; width:100%; border:1px solid rgba(212,175,55,.35); background:#140A0D; border-radius:16px; padding:24px; text-align:center; }
  h1 { font-size:18px; color:#FDE68A; margin:0 0 8px; }
  p { font-size:13px; color:#C7B7B2; line-height:1.5; margin:0 0 18px; word-break:break-word; }
  button { background:linear-gradient(90deg,#991B1B,#D97706); color:#fff; border:none; border-radius:10px; padding:10px 18px; font-size:13px; font-weight:600; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${detail.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
    <button type="button" onclick="window.close()">Close Window</button>
  </div>
  <script>
    (function() {
      var data = ${safeJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, '*');
        }
      } catch (e) {}
      if (data.ok) {
        setTimeout(function() { try { window.close(); } catch (e) {} }, 900);
      }
    })();
  </script>
</body>
</html>`;
  };

  app.get(['/api/facebook/oauth/callback', '/api/facebook/oauth/callback/'], async (req, res) => {
    try {
      const oauthError = String(req.query.error_description || req.query.error || '').trim();
      if (oauthError) {
        res.status(200).send(renderFacebookOAuthPopupHtml({ ok: false, error: oauthError }));
        return;
      }

      const code = String(req.query.code || '').trim();
      const stateRaw = String(req.query.state || '').trim();
      const state = verifyFacebookOAuthState(stateRaw);
      if (!state) {
        res.status(400).send(
          renderFacebookOAuthPopupHtml({
            ok: false,
            error: 'Invalid or expired OAuth state parameter. Please click Connect with Facebook again.',
          })
        );
        return;
      }
      if (!code) {
        res.status(400).send(
          renderFacebookOAuthPopupHtml({
            ok: false,
            error: 'Missing authorization code returned by Facebook.',
          })
        );
        return;
      }

      const redirectUri = `${state.origin.replace(/\/+$/, '')}/api/facebook/oauth/callback`;
      const tokenRes = await exchangeFacebookCodeForLongLivedToken({ code, redirectUri });
      if (!tokenRes.ok) {
        res.status(400).send(renderFacebookOAuthPopupHtml({ ok: false, error: tokenRes.error }));
        return;
      }

      const profileRes = await fetchFacebookUserAndPages(tokenRes.accessToken);
      if (!profileRes.ok || !profileRes.fbUserId) {
        res.status(400).send(
          renderFacebookOAuthPopupHtml({
            ok: false,
            error: profileRes.error || 'Failed to read authorized Facebook Pages.',
          })
        );
        return;
      }

      const nowIso = new Date().toISOString();
      const rawPages = profileRes.pages || [];
      runtimeVault.setFacebookAccount(state.uid, {
        ownerUid: state.uid,
        fbUserId: profileRes.fbUserId,
        name: profileRes.name || 'Facebook Account',
        avatarUrl: profileRes.avatarUrl || '',
        encryptedUserToken: encryptToken(tokenRes.accessToken),
        connectedAt: runtimeVault.getFacebookAccount(state.uid)?.connectedAt || nowIso,
        lastSyncedAt: nowIso,
        grantedScopes: profileRes.grantedScopes || [],
        missingScopes: profileRes.missingScopes || [],
        pages: rawPages.map((p) => ({
          pageId: p.id,
          name: p.name,
          category: p.category || '',
          avatarUrl: p.pictureUrl || '',
          encryptedPageToken: encryptToken(p.accessToken),
          tasks: p.tasks || [],
          hasMessagingPermission:
            (profileRes.grantedScopes || []).includes('pages_messaging') &&
            (p.tasks.length === 0 || p.tasks.includes('MESSAGING') || p.tasks.includes('MANAGE')),
        })),
      });

      // Automatically sync refreshed Page tokens onto already-connected Page bots
      const pageById = new Map(rawPages.map((p) => [p.id, p]));
      for (const entry of runtimeVault.getBotsByOwner(state.uid)) {
        if (entry.bot.platform !== 'facebook') continue;
        const pid = entry.bot.botPlatformId || '';
        const fresh = pageById.get(pid);
        if (fresh) {
          entry.bot.name = fresh.name;
          entry.bot.avatarUrl = fresh.pictureUrl || entry.bot.avatarUrl || '';
          entry.bot.pageCategory = fresh.category || entry.bot.pageCategory || '';
          entry.bot.encryptedToken = encryptToken(fresh.accessToken);
          entry.bot.tokenMasked = maskToken(fresh.accessToken);
          entry.bot.grantedScopes = profileRes.grantedScopes || [];
          entry.bot.lastSyncAt = nowIso;
          entry.bot.lastError = '';
          runtimeVault.setBot(entry.bot, fresh.accessToken);
        } else if (entry.bot.status === 'connected') {
          entry.bot.status = 'error';
          entry.bot.healthStatus = 'permission_error';
          entry.bot.lastError = 'Page permission was removed in Meta OAuth consent.';
          runtimeVault.setBot(entry.bot, entry.plainToken);
        }
      }

      res.status(200).send(
        renderFacebookOAuthPopupHtml({
          ok: true,
          fbUserName: profileRes.name,
          pageCount: rawPages.length,
        })
      );
    } catch (error) {
      res.status(500).send(
        renderFacebookOAuthPopupHtml({
          ok: false,
          error: error instanceof Error ? error.message : 'Unexpected OAuth callback error.',
        })
      );
    }
  });

  app.post('/api/facebook/pages/sync', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const account = runtimeVault.getFacebookAccount(req.user!.uid);
      if (!account?.encryptedUserToken) {
        res.status(400).json({
          ok: false,
          error: 'No authorized Facebook account linked. Click Connect with Facebook first.',
        });
        return;
      }

      const userToken = decryptToken(account.encryptedUserToken);
      const profileRes = await fetchFacebookUserAndPages(userToken);
      if (!profileRes.ok) {
        res.status(400).json({ ok: false, error: profileRes.error });
        return;
      }

      const nowIso = new Date().toISOString();
      const rawPages = profileRes.pages || [];
      runtimeVault.setFacebookAccount(req.user!.uid, {
        ...account,
        name: profileRes.name || account.name,
        avatarUrl: profileRes.avatarUrl || account.avatarUrl,
        lastSyncedAt: nowIso,
        grantedScopes: profileRes.grantedScopes || [],
        missingScopes: profileRes.missingScopes || [],
        pages: rawPages.map((p) => ({
          pageId: p.id,
          name: p.name,
          category: p.category || '',
          avatarUrl: p.pictureUrl || '',
          encryptedPageToken: encryptToken(p.accessToken),
          tasks: p.tasks || [],
          hasMessagingPermission:
            (profileRes.grantedScopes || []).includes('pages_messaging') &&
            (p.tasks.length === 0 || p.tasks.includes('MESSAGING') || p.tasks.includes('MANAGE')),
        })),
      });

      const pageById = new Map(rawPages.map((p) => [p.id, p]));
      const updatedBots: BotRecord[] = [];
      for (const entry of runtimeVault.getBotsByOwner(req.user!.uid)) {
        if (entry.bot.platform !== 'facebook') continue;
        const fresh = pageById.get(entry.bot.botPlatformId || '');
        if (fresh) {
          entry.bot.name = fresh.name;
          entry.bot.avatarUrl = fresh.pictureUrl || entry.bot.avatarUrl || '';
          entry.bot.pageCategory = fresh.category || entry.bot.pageCategory || '';
          entry.bot.encryptedToken = encryptToken(fresh.accessToken);
          entry.bot.tokenMasked = maskToken(fresh.accessToken);
          entry.bot.grantedScopes = profileRes.grantedScopes || [];
          entry.bot.lastSyncAt = nowIso;
          entry.bot.lastError = '';
          runtimeVault.setBot(entry.bot, fresh.accessToken);
          updatedBots.push(entry.bot);
        } else if (entry.bot.status === 'connected') {
          entry.bot.status = 'error';
          entry.bot.healthStatus = 'permission_error';
          entry.bot.lastError = 'Page permission removed in Facebook account settings.';
          runtimeVault.setBot(entry.bot, entry.plainToken);
          updatedBots.push(entry.bot);
        }
      }

      const status = await buildFacebookStatusForOwner(
        req.user!.uid,
        resolvePublicBaseUrl(req),
        req.headers.authorization
      );
      res.json({ ok: true, status, updatedBots });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to sync Facebook Pages.',
      });
    }
  });

  app.post('/api/facebook/pages/connect', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const { pageId } = (req.body || {}) as { pageId?: string };
      const cleanPageId = String(pageId || '').trim();
      if (!/^\d{5,64}$/.test(cleanPageId)) {
        res.status(400).json({ ok: false, error: 'Valid numeric Facebook Page ID is required.' });
        return;
      }

      const account = runtimeVault.getFacebookAccount(req.user!.uid);
      const vaultPage = account?.pages.find((p) => p.pageId === cleanPageId);
      if (!vaultPage) {
        res.status(404).json({
          ok: false,
          error: 'Selected Page not found in authorized Facebook account. Please sync or re-authorize.',
        });
        return;
      }

      const botId = `fb_${req.user!.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)}_${cleanPageId}`;
      const isAdminCaller = await isCallerAdmin(req.user!, req.headers.authorization);

      const [fsBots, vaultBots] = await Promise.all([
        fetchUserBotsFromFirestore(req.user!.uid, req.headers.authorization),
        Promise.resolve(runtimeVault.getBotsByOwner(req.user!.uid)),
      ]);
      const mergedBotsMap = new Map<string, BotRecord>();
      for (const b of fsBots) mergedBotsMap.set(b.id, b);
      for (const v of vaultBots) mergedBotsMap.set(v.bot.id, v.bot);

      const existingBot = mergedBotsMap.get(botId);

      if (!isAdminCaller && !existingBot) {
        const sub = await checkOwnerSubscription(
          req.user!.uid,
          req.user!.email,
          req.headers.authorization
        );
        const fbCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === 'facebook'
        ).length;
        if (fbCount >= sub.maxFacebookPages) {
          res.status(403).json({
            ok: false,
            error: `သင့် Plan (${sub.planName}) တွင် Facebook Page အများဆုံး ${sub.maxFacebookPages} ခုသာ ချိတ်ဆက်ခွင့်ပြုထားပါသည်။`,
          });
          return;
        }
      }

      const plainPageToken = decryptToken(vaultPage.encryptedPageToken);
      const subRes = await subscribeFacebookPageWebhook(cleanPageId, plainPageToken);
      const nowIso = new Date().toISOString();
      const baseUrl = resolvePublicBaseUrl(req);
      const targetWebhookUrl = `${baseUrl}/api/webhooks/facebook`;

      const botRecord: BotRecord = {
        id: botId,
        ownerUid: req.user!.uid,
        name: vaultPage.name,
        platform: 'facebook',
        status: 'connected',
        encryptedToken: vaultPage.encryptedPageToken,
        tokenMasked: maskToken(plainPageToken),
        botUsername: vaultPage.category || 'Facebook Page',
        botPlatformId: cleanPageId,
        avatarUrl: vaultPage.avatarUrl || '',
        pageCategory: vaultPage.category || '',
        oauthConnectedAt: account?.connectedAt || nowIso,
        grantedScopes: account?.grantedScopes || [],
        webhookUrl: targetWebhookUrl,
        webhookStatus: subRes.ok ? 'active' : 'error',
        webhookSubscribed: subRes.ok,
        syncMode: 'webhook',
        lastSyncAt: nowIso,
        lastError: subRes.ok ? '' : subRes.error || 'Failed to subscribe Messenger webhook',
        healthStatus: subRes.ok ? 'connected' : 'webhook_error',
        lastCheckedAt: nowIso,
        healthErrorDetails: subRes.ok
          ? 'Facebook Page connected and subscribed to Messenger webhooks.'
          : subRes.error || 'Webhook subscription pending Meta App verification.',
        permissions: existingBot?.permissions || {
          allowBroadcast: true,
          allowFlows: false,
          allowMedia: true,
          autoCreateCustomer: true,
        },
      };

      runtimeVault.setBot(botRecord, plainPageToken);

      res.json({
        ok: true,
        bot: botRecord,
        webhookSubscribed: subRes.ok,
        warning: subRes.ok ? undefined : subRes.error,
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to connect Facebook Page.',
      });
    }
  });

  app.post('/api/facebook/pages/:botId/disconnect', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const botId = String(req.params.botId || '').trim();
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: You do not own this Page connection.' });
        return;
      }
      const entry = ownership.entry;
      if (!entry || entry.bot.platform !== 'facebook') {
        res.status(404).json({ ok: false, error: 'Facebook Page bot not found in vault.' });
        return;
      }

      if (entry.bot.botPlatformId && entry.plainToken) {
        await unsubscribeFacebookPageWebhook(entry.bot.botPlatformId, entry.plainToken);
      }

      const nowIso = new Date().toISOString();
      const updatedBot: BotRecord = {
        ...entry.bot,
        status: 'disconnected',
        webhookStatus: 'unset',
        webhookSubscribed: false,
        healthStatus: 'disconnected',
        lastCheckedAt: nowIso,
        healthErrorDetails: 'Facebook Page disconnected by owner.',
        lastError: '',
      };
      runtimeVault.setBot(updatedBot, entry.plainToken);
      res.json({ ok: true, bot: updatedBot });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to disconnect Facebook Page.',
      });
    }
  });

  app.post('/api/facebook/pages/:botId/reconnect', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    try {
      const botId = String(req.params.botId || '').trim();
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: 'Forbidden: You do not own this Page connection.' });
        return;
      }
      const entry = ownership.entry;
      if (!entry || entry.bot.platform !== 'facebook') {
        res.status(404).json({ ok: false, error: 'Facebook Page bot not found in vault.' });
        return;
      }

      // Use refreshed Page token from linked Facebook account if available
      const account = runtimeVault.getFacebookAccount(req.user!.uid);
      const freshPage = account?.pages.find((p) => p.pageId === entry.bot.botPlatformId);
      const plainToken = freshPage
        ? decryptToken(freshPage.encryptedPageToken)
        : entry.plainToken;
      const encryptedTok = freshPage ? freshPage.encryptedPageToken : encryptToken(plainToken);

      const pageId = entry.bot.botPlatformId || '';
      const subRes = await subscribeFacebookPageWebhook(pageId, plainToken);
      const nowIso = new Date().toISOString();
      const baseUrl = resolvePublicBaseUrl(req);

      const updatedBot: BotRecord = {
        ...entry.bot,
        name: freshPage?.name || entry.bot.name,
        avatarUrl: freshPage?.avatarUrl || entry.bot.avatarUrl || '',
        encryptedToken: encryptedTok,
        tokenMasked: maskToken(plainToken),
        status: 'connected',
        webhookUrl: `${baseUrl}/api/webhooks/facebook`,
        webhookStatus: subRes.ok ? 'active' : 'error',
        webhookSubscribed: subRes.ok,
        healthStatus: subRes.ok ? 'connected' : 'webhook_error',
        lastSyncAt: nowIso,
        lastCheckedAt: nowIso,
        lastError: subRes.ok ? '' : subRes.error || '',
        healthErrorDetails: subRes.ok
          ? 'Facebook Page reconnected and Messenger webhook active.'
          : subRes.error || 'Webhook subscription failed.',
      };
      runtimeVault.setBot(updatedBot, plainToken);
      res.json({ ok: true, bot: updatedBot, webhookSubscribed: subRes.ok, warning: subRes.error });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Failed to reconnect Facebook Page.',
      });
    }
  });

  app.post('/api/facebook/disconnect-account', requireAuth, enforceNotUnderMaintenance, async (req: AuthRequest, res) => {
    runtimeVault.deleteFacebookAccount(req.user!.uid);
    res.json({ ok: true });
  });

  // Meta Messenger Platform Webhook Verification (GET) & Real Event Ingestion (POST)
  app.get(['/api/webhooks/facebook', '/api/webhooks/facebook/'], (req, res) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const expected = getMetaAppConfig().verifyToken;

    if (mode === 'subscribe' && token) {
      try {
        const a = Buffer.from(expected, 'utf8');
        const b = Buffer.from(token, 'utf8');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          res.status(200).send(challenge);
          return;
        }
      } catch {
        // fall through to 403
      }
    }
    res.status(403).json({ ok: false, error: 'Meta webhook verify_token mismatch.' });
  });

  app.post(['/api/webhooks/facebook', '/api/webhooks/facebook/'], async (req, res) => {
    const metaCfg = getMetaAppConfig();
    const rawBody =
      (req as express.Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
    const sigHeader = req.headers['x-hub-signature-256'] as string | undefined;

    if (!metaCfg.appSecret) {
      res.status(503).json({
        ok: false,
        error: 'Meta Webhook disabled: META_APP_SECRET is not configured on the server.',
      });
      return;
    }

    if (!verifyMetaWebhookSignature(rawBody, sigHeader, metaCfg.appSecret)) {
      emitSecurityEvent({
        type: 'unauthorized_access',
        severity: 'warning',
        ipAddress: getClientIp(req),
        route: '/api/webhooks/facebook',
        message: 'Rejected Facebook webhook request with invalid X-Hub-Signature-256',
      });
      res.status(403).json({ ok: false, error: 'Invalid X-Hub-Signature-256.' });
      return;
    }

    const body = (req.body || {}) as {
      object?: string;
      entry?: Array<{
        id?: string;
        time?: number;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          timestamp?: number;
          message?: {
            mid?: string;
            text?: string;
            is_echo?: boolean;
            attachments?: Array<{
              type?: string;
              payload?: { url?: string; title?: string; sticker_id?: number };
            }>;
            sticker_id?: number;
          };
          postback?: {
            mid?: string;
            title?: string;
            payload?: string;
          };
          optin?: {
            ref?: string;
            user_ref?: string;
          };
        }>;
      }>;
    };

    const handleFacebookPayload = async () => {
      if (body.object !== 'page' || !Array.isArray(body.entry)) return;

      for (const pageEntry of body.entry) {
        const pageId = String(pageEntry.id || '').trim();
        if (!pageId || !Array.isArray(pageEntry.messaging)) continue;

        const matchingBots = runtimeVault
          .getAllBots()
          .filter(
            (b) =>
              b.bot.platform === 'facebook' &&
              b.bot.botPlatformId === pageId &&
              b.bot.status === 'connected'
          );

        if (matchingBots.length === 0) continue;

        for (const event of pageEntry.messaging) {
          if (event.message?.is_echo) continue;
          const psid = String(event.sender?.id || '').trim();
          if (!psid || psid === pageId) continue;

          let messageType: MessageType = 'text';
          let text = '';
          let mediaUrl = '';
          let fileName = '';
          let platformMessageId = '';

          if (event.message) {
            platformMessageId = String(event.message.mid || `fb_${Date.now()}`);
            text = String(event.message.text || '');
            const firstAtt = event.message.attachments?.[0];
            if (firstAtt) {
              const attType = String(firstAtt.type || '');
              const url = String(firstAtt.payload?.url || '');
              if (attType === 'image') {
                messageType = 'image';
                mediaUrl = url;
                if (!text) text = '[Photo]';
              } else if (attType === 'audio') {
                messageType = 'audio';
                mediaUrl = url;
                fileName = 'voice-message.mp4';
                if (!text) text = '[Audio Message]';
              } else if (attType === 'video' || attType === 'file') {
                messageType = 'file';
                mediaUrl = url;
                fileName = attType === 'video' ? 'video.mp4' : 'attachment';
                if (!text) text = attType === 'video' ? '[Video]' : '[File Attachment]';
              } else if (attType === 'fallback') {
                text = text || String(firstAtt.payload?.title || '[Shared Link]');
              }
            } else if (event.message.sticker_id) {
              text = `[Sticker ${event.message.sticker_id}]`;
            }
            if (!text) text = '[Facebook Messenger Message]';
          } else if (event.postback) {
            platformMessageId = String(event.postback.mid || `fb_pb_${event.timestamp || Date.now()}`);
            text = String(event.postback.title || event.postback.payload || '[Button Postback]');
          } else if (event.optin) {
            platformMessageId = `fb_optin_${event.timestamp || Date.now()}`;
            text = event.optin.ref ? `[Opt-in: ${event.optin.ref}]` : '[Customer Opted In]';
          } else {
            continue;
          }

          const timestampIso = new Date(
            typeof event.timestamp === 'number' ? event.timestamp : Date.now()
          ).toISOString();

          for (const botEntry of matchingBots) {
            const profile = await fetchFacebookPsidProfile(psid, botEntry.plainToken);
            await processIncomingMessagePipeline({
              bot: botEntry.bot,
              plainToken: botEntry.plainToken,
              platformUserId: psid,
              platformName: profile.name,
              avatarUrl: profile.avatarUrl,
              platformMessageId,
              messageType,
              text,
              mediaUrl,
              fileName,
              timestampIso,
            });
          }
        }
      }
    };

    if (IS_SERVERLESS) {
      try {
        await handleFacebookPayload();
      } catch (err) {
        console.error('Facebook webhook error:', err);
      }
      res.status(200).send('EVENT_RECEIVED');
    } else {
      res.status(200).send('EVENT_RECEIVED');
      void handleFacebookPayload().catch((err) => {
        console.error('Facebook webhook background error:', err);
      });
    }
  });

  // Ensure unknown /api/* paths always return JSON 404 instead of falling through to SPA index.html
  app.use('/api', (req, res) => {
    res.status(404).json({
      ok: false,
      code: 'API_ROUTE_NOT_FOUND',
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Express JSON error middleware so unhandled route or body-parser errors always return JSON
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message = err instanceof Error ? err.message : 'Internal server error';
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      if (!res.headersSent) {
        res.status(status).json({ ok: false, error: message });
      }
    }
  );

  return { app, processTelegramUpdate };
}
