import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  AdminAuditLogRecord,
  BotRecord,
  CustomerRecord,
  ErrorLogRecord,
  FcmDeviceRecord,
  FlowRecord,
  KnownViberSubscriberRecord,
  MaintenanceConfigRecord,
  MessageRecord,
  OwnerNotificationConfig,
  Platform,
  SecurityEventRecord,
  UserProfileRecord,
  UserSessionRecord,
} from '../types.ts';
import { getServerFirebaseConfig } from './firebaseConfig.ts';

const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'forever-bot-data')
  : path.resolve(process.cwd(), '.data');
const VAULT_FILE = path.join(DATA_DIR, 'runtime-vault.json');

function getFallbackStaticSecret(): string {
  const firebaseConfig = getServerFirebaseConfig();
  return `${firebaseConfig.apiKey}:${firebaseConfig.projectId}:forever-bot-vault-v1`;
}

export function getEncryptionSecret(): string {
  return process.env.TOKEN_ENCRYPTION_SECRET || getFallbackStaticSecret();
}

function getKeyForSecret(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

function getCandidateEncryptionSecrets(): string[] {
  const candidates = [
    getEncryptionSecret(),
    process.env.GEMINI_API_KEY || '',
    getFallbackStaticSecret(),
  ].filter((s) => Boolean(s && s.trim()));
  return Array.from(new Set(candidates));
}

export function encryptToken(plainToken: string): string {
  const iv = crypto.randomBytes(12);
  const key = getKeyForSecret(getEncryptionSecret());
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(encryptedPayload: string): string {
  const parts = encryptedPayload.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted token payload');
  }
  const [ivHex, authTagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');

  let lastErr: unknown;
  for (const secret of getCandidateEncryptionSecrets()) {
    try {
      const key = getKeyForSecret(secret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString('utf8');
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unable to decrypt token payload');
}

export function maskToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}

export interface ServerBotEntry {
  bot: BotRecord;
  plainToken: string;
  lastTelegramUpdateId?: number;
  updatedAtMs?: number;
}

export interface PendingSyncEvent {
  id: string;
  type: 'incoming_message' | 'outgoing_message' | 'customer_upsert' | 'error_log' | 'flow_executed';
  payload: Record<string, unknown>;
  createdAtIso: string;
}

export interface ServerFacebookPageVault {
  pageId: string;
  name: string;
  category?: string;
  avatarUrl?: string;
  encryptedPageToken: string;
  tasks: string[];
  hasMessagingPermission: boolean;
}

export interface ServerFacebookAccountEntry {
  ownerUid: string;
  fbUserId: string;
  name: string;
  avatarUrl?: string;
  encryptedUserToken: string;
  connectedAt: string;
  lastSyncedAt: string;
  grantedScopes: string[];
  missingScopes: string[];
  pages: ServerFacebookPageVault[];
}

export interface StoredFcmDeviceEntry {
  record: FcmDeviceRecord;
  encryptedToken: string;
}

export interface NotificationLinkCodeEntry {
  code: string;
  ownerUid: string;
  channel: 'telegram' | 'viber';
  botId?: string;
  expiresAtMs: number;
}

export interface TelegramNotifyTelemetry {
  sentCount: number;
  lastSentAt?: string;
  lastError?: string;
  lastBotName?: string;
}

interface PersistedVault {
  bots: Record<string, ServerBotEntry>;
  flows: Record<string, FlowRecord>;
  userProfiles?: Record<string, UserProfileRecord>;
  fbAccounts?: Record<string, ServerFacebookAccountEntry>;
  pendingEvents: PendingSyncEvent[];
  recentMessageIds: string[];
  maintenanceConfig?: MaintenanceConfigRecord | null;
  revokedSessionIds?: string[];
  userSessionCutoffs?: Record<string, number>;
  activeSessions?: Record<string, UserSessionRecord>;
  securityEvents?: SecurityEventRecord[];
  adminAuditLogs?: AdminAuditLogRecord[];
  notificationConfigs?: Record<string, OwnerNotificationConfig>;
  fcmDevices?: Record<string, StoredFcmDeviceEntry>;
  knownViberSubscribers?: Record<string, KnownViberSubscriberRecord[]>;
  ownerBaseUrls?: Record<string, string>;
  notifiedMessageKeys?: string[];
  telegramOwnerNotifyGlobalEnabled?: boolean;
  userTelegramNotifyOverrides?: Record<string, boolean>;
  telegramNotifyStats?: Record<string, TelegramNotifyTelemetry>;
}

class RuntimeVault {
  private bots = new Map<string, ServerBotEntry>();
  private flows = new Map<string, FlowRecord>();
  private userProfiles = new Map<string, UserProfileRecord>();
  private fbAccounts = new Map<string, ServerFacebookAccountEntry>();
  private pendingEvents: PendingSyncEvent[] = [];
  private recentMessageIds = new Set<string>();
  private activeBroadcastControllers = new Map<string, { ownerUid: string; cancelled: boolean }>();
  private pollLocks = new Map<string, number>();

  private maintenanceConfig: MaintenanceConfigRecord | null = null;
  private maintenanceLastFetchedMs = 0;
  private revokedSessionIds = new Set<string>();
  private userSessionCutoffs = new Map<string, number>();
  private activeSessions = new Map<string, UserSessionRecord>();
  private securityEvents: SecurityEventRecord[] = [];
  private adminAuditLogs: AdminAuditLogRecord[] = [];
  private notificationConfigs = new Map<string, OwnerNotificationConfig>();
  private fcmDevices = new Map<string, StoredFcmDeviceEntry>();
  private knownViberSubscribers = new Map<string, KnownViberSubscriberRecord[]>();
  private ownerBaseUrls = new Map<string, string>();
  private notifiedMessageKeys = new Set<string>();
  private notificationLinkCodes = new Map<string, NotificationLinkCodeEntry>();
  private telegramOwnerNotifyGlobalEnabled = true;
  private userTelegramNotifyOverrides = new Map<string, boolean>();
  private telegramNotifyStats = new Map<string, TelegramNotifyTelemetry>();

  constructor() {
    this.loadFromDisk();
  }

  private ensureDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(VAULT_FILE)) {
        const raw = fs.readFileSync(VAULT_FILE, 'utf8');
        const parsed = JSON.parse(raw) as PersistedVault;
        if (parsed.bots) {
          for (const [k, v] of Object.entries(parsed.bots)) {
            this.bots.set(k, v);
          }
        }
        if (parsed.flows) {
          for (const [k, v] of Object.entries(parsed.flows)) {
            this.flows.set(k, v);
          }
        }
        if (parsed.userProfiles) {
          for (const [k, v] of Object.entries(parsed.userProfiles)) {
            this.userProfiles.set(k, v);
          }
        }
        if (parsed.fbAccounts) {
          for (const [k, v] of Object.entries(parsed.fbAccounts)) {
            this.fbAccounts.set(k, v);
          }
        }
        if (Array.isArray(parsed.pendingEvents)) {
          this.pendingEvents = parsed.pendingEvents;
        }
        if (Array.isArray(parsed.recentMessageIds)) {
          for (const id of parsed.recentMessageIds.slice(-1500)) {
            this.recentMessageIds.add(id);
          }
        }
        if (parsed.maintenanceConfig) {
          this.maintenanceConfig = parsed.maintenanceConfig;
        }
        if (Array.isArray(parsed.revokedSessionIds)) {
          for (const sid of parsed.revokedSessionIds.slice(-1000)) {
            this.revokedSessionIds.add(sid);
          }
        }
        if (parsed.userSessionCutoffs) {
          for (const [uid, ms] of Object.entries(parsed.userSessionCutoffs)) {
            this.userSessionCutoffs.set(uid, Number(ms));
          }
        }
        if (parsed.activeSessions) {
          for (const [sid, s] of Object.entries(parsed.activeSessions)) {
            this.activeSessions.set(sid, s);
          }
        }
        if (Array.isArray(parsed.securityEvents)) {
          this.securityEvents = parsed.securityEvents.slice(-500);
        }
        if (Array.isArray(parsed.adminAuditLogs)) {
          this.adminAuditLogs = parsed.adminAuditLogs.slice(-500);
        }
        if (parsed.notificationConfigs) {
          for (const [uid, cfg] of Object.entries(parsed.notificationConfigs)) {
            this.notificationConfigs.set(uid, cfg);
          }
        }
        if (parsed.fcmDevices) {
          for (const [did, dev] of Object.entries(parsed.fcmDevices)) {
            this.fcmDevices.set(did, dev);
          }
        }
        if (parsed.knownViberSubscribers) {
          for (const [uid, list] of Object.entries(parsed.knownViberSubscribers)) {
            this.knownViberSubscribers.set(uid, Array.isArray(list) ? list : []);
          }
        }
        if (parsed.ownerBaseUrls) {
          for (const [uid, url] of Object.entries(parsed.ownerBaseUrls)) {
            this.ownerBaseUrls.set(uid, url);
          }
        }
        if (Array.isArray(parsed.notifiedMessageKeys)) {
          for (const k of parsed.notifiedMessageKeys.slice(-2000)) {
            this.notifiedMessageKeys.add(k);
          }
        }
        if (typeof parsed.telegramOwnerNotifyGlobalEnabled === 'boolean') {
          this.telegramOwnerNotifyGlobalEnabled = parsed.telegramOwnerNotifyGlobalEnabled;
        }
        if (parsed.userTelegramNotifyOverrides) {
          for (const [uid, allowed] of Object.entries(parsed.userTelegramNotifyOverrides)) {
            this.userTelegramNotifyOverrides.set(uid, allowed !== false);
          }
        }
        if (parsed.telegramNotifyStats) {
          for (const [uid, stat] of Object.entries(parsed.telegramNotifyStats)) {
            if (stat && typeof stat === 'object') {
              this.telegramNotifyStats.set(uid, {
                sentCount: Number(stat.sentCount) || 0,
                lastSentAt: stat.lastSentAt || undefined,
                lastError: stat.lastError || undefined,
                lastBotName: stat.lastBotName || undefined,
              });
            }
          }
        }
      }
    } catch (err) {
      console.error('Failed to load runtime vault from disk:', err);
    }
  }

  private saveToDisk() {
    try {
      this.ensureDir();
      const data: PersistedVault = {
        bots: Object.fromEntries(this.bots.entries()),
        flows: Object.fromEntries(this.flows.entries()),
        userProfiles: Object.fromEntries(this.userProfiles.entries()),
        fbAccounts: Object.fromEntries(this.fbAccounts.entries()),
        pendingEvents: this.pendingEvents.slice(-500),
        recentMessageIds: Array.from(this.recentMessageIds).slice(-1500),
        maintenanceConfig: this.maintenanceConfig,
        revokedSessionIds: Array.from(this.revokedSessionIds).slice(-1000),
        userSessionCutoffs: Object.fromEntries(this.userSessionCutoffs.entries()),
        activeSessions: Object.fromEntries(this.activeSessions.entries()),
        securityEvents: this.securityEvents.slice(-500),
        adminAuditLogs: this.adminAuditLogs.slice(-500),
        notificationConfigs: Object.fromEntries(this.notificationConfigs.entries()),
        fcmDevices: Object.fromEntries(this.fcmDevices.entries()),
        knownViberSubscribers: Object.fromEntries(this.knownViberSubscribers.entries()),
        ownerBaseUrls: Object.fromEntries(this.ownerBaseUrls.entries()),
        notifiedMessageKeys: Array.from(this.notifiedMessageKeys).slice(-2000),
        telegramOwnerNotifyGlobalEnabled: this.telegramOwnerNotifyGlobalEnabled,
        userTelegramNotifyOverrides: Object.fromEntries(this.userTelegramNotifyOverrides.entries()),
        telegramNotifyStats: Object.fromEntries(this.telegramNotifyStats.entries()),
      };
      fs.writeFileSync(VAULT_FILE, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to persist runtime vault to disk:', err);
    }
  }

  acquirePollLock(botId: string, ttlMs = 15000): boolean {
    const now = Date.now();
    const existing = this.pollLocks.get(botId);
    if (existing && now - existing < ttlMs) {
      return false;
    }
    this.pollLocks.set(botId, now);
    return true;
  }

  releasePollLock(botId: string) {
    this.pollLocks.delete(botId);
  }

  setMaintenanceConfig(cfg: MaintenanceConfigRecord) {
    this.maintenanceConfig = cfg;
    this.maintenanceLastFetchedMs = Date.now();
    this.saveToDisk();
  }

  getMaintenanceConfig(): { config: MaintenanceConfigRecord | null; lastFetchedMs: number } {
    return {
      config: this.maintenanceConfig,
      lastFetchedMs: this.maintenanceLastFetchedMs,
    };
  }

  markMaintenanceFetched() {
    this.maintenanceLastFetchedMs = Date.now();
  }

  setUserProfile(profile: UserProfileRecord) {
    if (!profile?.uid) return;
    const prev = this.userProfiles.get(profile.uid);
    const merged: UserProfileRecord = {
      ...prev,
      ...profile,
      telegramNotifyAllowed:
        typeof profile.telegramNotifyAllowed === 'boolean'
          ? profile.telegramNotifyAllowed
          : prev?.telegramNotifyAllowed ?? this.userTelegramNotifyOverrides.get(profile.uid),
    };
    this.userProfiles.set(profile.uid, merged);
    if (typeof merged.telegramNotifyAllowed === 'boolean') {
      this.userTelegramNotifyOverrides.set(profile.uid, merged.telegramNotifyAllowed);
    }
    if (profile.sessionRevokedAfter) {
      const ms = Date.parse(profile.sessionRevokedAfter);
      if (Number.isFinite(ms)) {
        this.userSessionCutoffs.set(profile.uid, ms);
      }
    }
    this.saveToDisk();
  }

  getUserProfile(uid: string): UserProfileRecord | undefined {
    return this.userProfiles.get(uid);
  }

  upsertSession(session: UserSessionRecord) {
    if (!session?.id) return;
    const prev = this.activeSessions.get(session.id);
    const merged: UserSessionRecord = {
      ...prev,
      ...session,
      isRevoked: Boolean(prev?.isRevoked || session.isRevoked || this.revokedSessionIds.has(session.id)),
    };
    this.activeSessions.set(session.id, merged);
    if (this.activeSessions.size > 500) {
      const oldestKey = this.activeSessions.keys().next().value;
      if (oldestKey) this.activeSessions.delete(oldestKey);
    }
    this.saveToDisk();
  }

  revokeSession(sessionId: string, revokedBy: string): UserSessionRecord | undefined {
    this.revokedSessionIds.add(sessionId);
    const existing = this.activeSessions.get(sessionId);
    const nowIso = new Date().toISOString();
    if (existing) {
      existing.isRevoked = true;
      existing.revokedAt = nowIso;
      existing.revokedBy = revokedBy;
      this.activeSessions.set(sessionId, existing);
    }
    this.saveToDisk();
    return existing;
  }

  revokeAllUserSessions(uid: string, revokedBy: string) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    this.userSessionCutoffs.set(uid, nowMs);
    for (const [sid, sess] of this.activeSessions.entries()) {
      if (sess.uid === uid) {
        this.revokedSessionIds.add(sid);
        sess.isRevoked = true;
        sess.revokedAt = nowIso;
        sess.revokedBy = revokedBy;
        this.activeSessions.set(sid, sess);
      }
    }
    this.saveToDisk();
  }

  isSessionRevoked(uid: string, sessionId?: string, tokenIatSec?: number): boolean {
    if (sessionId && this.revokedSessionIds.has(sessionId)) {
      return true;
    }
    const cutoffMs = this.userSessionCutoffs.get(uid);
    if (cutoffMs && typeof tokenIatSec === 'number') {
      if (tokenIatSec * 1000 < cutoffMs) {
        return true;
      }
    }
    if (sessionId) {
      const s = this.activeSessions.get(sessionId);
      if (s?.isRevoked) return true;
    }
    return false;
  }

  getAllSessions(): UserSessionRecord[] {
    return Array.from(this.activeSessions.values()).sort((a, b) =>
      b.lastSeenAt.localeCompare(a.lastSeenAt)
    );
  }

  recordSecurityEvent(evt: SecurityEventRecord) {
    this.securityEvents.unshift(evt);
    if (this.securityEvents.length > 500) {
      this.securityEvents = this.securityEvents.slice(0, 500);
    }
    this.saveToDisk();
  }

  getSecurityEvents(): SecurityEventRecord[] {
    return this.securityEvents.slice(0, 300);
  }

  recordAdminAuditLog(log: AdminAuditLogRecord) {
    this.adminAuditLogs.unshift(log);
    if (this.adminAuditLogs.length > 500) {
      this.adminAuditLogs = this.adminAuditLogs.slice(0, 500);
    }
    this.saveToDisk();
  }

  getAdminAuditLogs(): AdminAuditLogRecord[] {
    return this.adminAuditLogs.slice(0, 300);
  }

  setBot(bot: BotRecord, plainToken: string) {
    const existing = this.bots.get(bot.id);
    this.bots.set(bot.id, {
      bot,
      plainToken,
      lastTelegramUpdateId: existing?.lastTelegramUpdateId,
      updatedAtMs: Date.now(),
    });
    this.saveToDisk();
  }

  getBot(botId: string): ServerBotEntry | undefined {
    return this.bots.get(botId);
  }

  getAllBots(): ServerBotEntry[] {
    return Array.from(this.bots.values());
  }

  getBotsByOwner(ownerUid: string): ServerBotEntry[] {
    return Array.from(this.bots.values()).filter((e) => e.bot.ownerUid === ownerUid);
  }

  deleteBot(botId: string) {
    this.bots.delete(botId);
    this.saveToDisk();
  }

  reconcileOwnerBots(ownerUid: string, activeBotIds: string[], graceMs = 15000): number {
    const activeSet = new Set(activeBotIds);
    const now = Date.now();
    let removed = 0;
    for (const [id, entry] of this.bots.entries()) {
      if (entry.bot.ownerUid !== ownerUid) continue;
      if (activeSet.has(id)) continue;
      if (entry.updatedAtMs && now - entry.updatedAtMs < graceMs) continue;
      this.bots.delete(id);
      removed += 1;
    }
    if (removed > 0) {
      this.saveToDisk();
    }
    return removed;
  }

  setFacebookAccount(ownerUid: string, entry: ServerFacebookAccountEntry) {
    this.fbAccounts.set(ownerUid, entry);
    this.saveToDisk();
  }

  getFacebookAccount(ownerUid: string): ServerFacebookAccountEntry | undefined {
    return this.fbAccounts.get(ownerUid);
  }

  deleteFacebookAccount(ownerUid: string) {
    this.fbAccounts.delete(ownerUid);
    this.saveToDisk();
  }

  setTelegramOffset(botId: string, offset: number) {
    const entry = this.bots.get(botId);
    if (entry) {
      entry.lastTelegramUpdateId = offset;
      this.saveToDisk();
    }
  }

  /**
   * Strict tenant-isolated flow sync: only replaces flows belonging strictly to ownerUid.
   */
  syncFlowsForOwner(ownerUid: string, flows: FlowRecord[]) {
    for (const [id, existing] of this.flows.entries()) {
      if (existing.ownerUid === ownerUid) {
        this.flows.delete(id);
      }
    }
    for (const f of flows) {
      if (!f?.id) continue;
      if (f.ownerUid && f.ownerUid !== ownerUid) continue;
      this.flows.set(f.id, { ...f, ownerUid });
    }
    this.saveToDisk();
  }

  getFlowsForBot(botId: string, platform: Platform, ownerUid?: string): FlowRecord[] {
    return Array.from(this.flows.values()).filter(
      (f) =>
        f.isActive &&
        (!ownerUid || f.ownerUid === ownerUid) &&
        (f.botId === 'all' || f.botId === botId) &&
        (f.platform === 'all' || f.platform === platform)
    );
  }

  hasProcessedMessage(dedupeId: string): boolean {
    if (!dedupeId) return false;
    return this.recentMessageIds.has(dedupeId);
  }

  markMessageProcessed(dedupeId: string) {
    if (!dedupeId) return;
    this.recentMessageIds.add(dedupeId);
    if (this.recentMessageIds.size > 2000) {
      const first = this.recentMessageIds.values().next().value;
      if (first) this.recentMessageIds.delete(first);
    }
    this.saveToDisk();
  }

  queuePendingEvent(event: Omit<PendingSyncEvent, 'id' | 'createdAtIso'>): PendingSyncEvent {
    const full: PendingSyncEvent = {
      ...event,
      id: `evt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      createdAtIso: new Date().toISOString(),
    };
    this.pendingEvents.push(full);
    if (this.pendingEvents.length > 500) {
      this.pendingEvents = this.pendingEvents.slice(-500);
    }
    this.saveToDisk();
    return full;
  }

  /**
   * Strict Customer Data Privacy: only returns pending customer/message events belonging to ownerUid.
   * Never leaks one user's customer events to another user or Admin.
   */
  drainPendingEventsForOwner(ownerUid: string): PendingSyncEvent[] {
    const matching: PendingSyncEvent[] = [];
    const remaining: PendingSyncEvent[] = [];
    for (const evt of this.pendingEvents) {
      const evtOwner = String(evt.payload?.ownerUid || '');
      if (evtOwner === ownerUid) {
        matching.push(evt);
      } else {
        remaining.push(evt);
      }
    }
    if (matching.length > 0) {
      this.pendingEvents = remaining;
      this.saveToDisk();
    }
    return matching;
  }

  ackPendingEvent(eventId: string, ownerUid: string) {
    const before = this.pendingEvents.length;
    this.pendingEvents = this.pendingEvents.filter((e) => {
      if (e.id !== eventId) return true;
      return String(e.payload?.ownerUid || '') !== ownerUid;
    });
    if (this.pendingEvents.length !== before) {
      this.saveToDisk();
    }
  }

  registerBroadcastController(broadcastId: string, ownerUid: string): { ownerUid: string; cancelled: boolean } {
    const ctrl = { ownerUid, cancelled: false };
    this.activeBroadcastControllers.set(broadcastId, ctrl);
    return ctrl;
  }

  cancelBroadcast(broadcastId: string, callerUid: string): boolean {
    const ctrl = this.activeBroadcastControllers.get(broadcastId);
    if (!ctrl || ctrl.ownerUid !== callerUid) return false;
    ctrl.cancelled = true;
    return true;
  }

  cleanupBroadcast(broadcastId: string) {
    this.activeBroadcastControllers.delete(broadcastId);
  }

  getNotificationConfig(ownerUid: string): OwnerNotificationConfig {
    const existing = this.notificationConfigs.get(ownerUid);
    if (existing) return existing;
    return {
      ownerUid,
      telegramEnabled: false,
      telegramChatId: '',
      telegramBotId: '',
      telegramUsername: '',
      viberEnabled: false,
      viberBotId: '',
      viberUserId: '',
      viberSubscribers: [],
      fcmPushEnabled: false,
    };
  }

  setNotificationConfig(ownerUid: string, config: OwnerNotificationConfig): OwnerNotificationConfig {
    const clean: OwnerNotificationConfig = {
      ownerUid,
      telegramEnabled: Boolean(config.telegramEnabled),
      telegramChatId: String(config.telegramChatId || '').trim().slice(0, 64),
      telegramBotId: String(config.telegramBotId || '').trim().slice(0, 128),
      telegramUsername: String(config.telegramUsername || '').trim().slice(0, 128),
      viberEnabled: Boolean(config.viberEnabled),
      viberBotId: String(config.viberBotId || '').trim().slice(0, 128),
      viberUserId: String(config.viberUserId || '').trim().slice(0, 128),
      viberSubscribers: Array.isArray(config.viberSubscribers)
        ? config.viberSubscribers
            .filter((s) => s && s.botId && s.subscriberId)
            .slice(0, 30)
            .map((s) => ({
              botId: String(s.botId).slice(0, 128),
              subscriberId: String(s.subscriberId).slice(0, 128),
              label: String(s.label || '').slice(0, 120),
              addedAtIso: s.addedAtIso || new Date().toISOString(),
            }))
        : [],
      fcmPushEnabled: Boolean(config.fcmPushEnabled),
      updatedAtIso: new Date().toISOString(),
    };
    this.notificationConfigs.set(ownerUid, clean);
    this.saveToDisk();
    return clean;
  }

  setOwnerBaseUrl(ownerUid: string, baseUrl: string) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!clean.startsWith('http')) return;
    if (this.ownerBaseUrls.get(ownerUid) !== clean) {
      this.ownerBaseUrls.set(ownerUid, clean);
      this.saveToDisk();
    }
  }

  getOwnerBaseUrl(ownerUid: string): string {
    return this.ownerBaseUrls.get(ownerUid) || '';
  }

  upsertFcmDevice(params: {
    ownerUid: string;
    token: string;
    deviceLabel?: string;
    platform?: 'android' | 'web' | 'desktop';
    userAgent?: string;
  }): FcmDeviceRecord {
    const tokenClean = params.token.trim();
    const deviceId = `fcm_${crypto.createHash('sha256').update(`${params.ownerUid}:${tokenClean}`).digest('hex').slice(0, 20)}`;
    const nowIso = new Date().toISOString();
    const existing = this.fcmDevices.get(deviceId);
    const record: FcmDeviceRecord = {
      id: deviceId,
      ownerUid: params.ownerUid,
      tokenMasked: maskToken(tokenClean),
      deviceLabel: String(params.deviceLabel || existing?.record.deviceLabel || 'Device').slice(0, 80),
      platform: params.platform || existing?.record.platform || 'android',
      userAgent: String(params.userAgent || existing?.record.userAgent || '').slice(0, 260),
      createdAtIso: existing?.record.createdAtIso || nowIso,
      lastActiveAt: nowIso,
    };
    this.fcmDevices.set(deviceId, {
      record,
      encryptedToken: encryptToken(tokenClean),
    });
    this.saveToDisk();
    return record;
  }

  getFcmDevicesForOwner(ownerUid: string): Array<{ record: FcmDeviceRecord; plainToken: string }> {
    const out: Array<{ record: FcmDeviceRecord; plainToken: string }> = [];
    for (const entry of this.fcmDevices.values()) {
      if (entry.record.ownerUid !== ownerUid) continue;
      try {
        out.push({
          record: entry.record,
          plainToken: decryptToken(entry.encryptedToken),
        });
      } catch {
        // Skip undecryptable legacy token
      }
    }
    return out.sort((a, b) => b.record.lastActiveAt.localeCompare(a.record.lastActiveAt));
  }

  removeFcmDevice(deviceId: string, ownerUid: string): boolean {
    const existing = this.fcmDevices.get(deviceId);
    if (!existing || existing.record.ownerUid !== ownerUid) return false;
    this.fcmDevices.delete(deviceId);
    this.saveToDisk();
    return true;
  }

  removeFcmTokens(ownerUid: string, tokensToRemove: string[]) {
    if (tokensToRemove.length === 0) return;
    const set = new Set(tokensToRemove);
    let changed = false;
    for (const [did, entry] of this.fcmDevices.entries()) {
      if (entry.record.ownerUid !== ownerUid) continue;
      try {
        const plain = decryptToken(entry.encryptedToken);
        if (set.has(plain)) {
          this.fcmDevices.delete(did);
          changed = true;
        }
      } catch {
        this.fcmDevices.delete(did);
        changed = true;
      }
    }
    if (changed) this.saveToDisk();
  }

  createNotificationLinkCode(
    ownerUid: string,
    channel: 'telegram' | 'viber',
    botId?: string
  ): NotificationLinkCodeEntry {
    const now = Date.now();
    for (const [k, v] of this.notificationLinkCodes.entries()) {
      if (v.expiresAtMs <= now) this.notificationLinkCodes.delete(k);
    }
    const code = `link_${crypto.randomBytes(5).toString('hex')}`;
    const entry: NotificationLinkCodeEntry = {
      code,
      ownerUid,
      channel,
      botId,
      expiresAtMs: now + 15 * 60_000,
    };
    this.notificationLinkCodes.set(code, entry);
    return entry;
  }

  consumeNotificationLinkCode(
    rawText: string,
    channel: 'telegram' | 'viber'
  ): NotificationLinkCodeEntry | null {
    const m = String(rawText || '').match(/(link_[a-f0-9]{10})/i);
    if (!m) return null;
    const code = m[1].toLowerCase();
    const entry = this.notificationLinkCodes.get(code);
    if (!entry) return null;
    if (entry.channel !== channel || entry.expiresAtMs <= Date.now()) {
      if (entry.expiresAtMs <= Date.now()) this.notificationLinkCodes.delete(code);
      return null;
    }
    this.notificationLinkCodes.delete(code);
    return entry;
  }

  recordKnownViberSubscriber(
    ownerUid: string,
    botId: string,
    subscriberId: string,
    name: string,
    avatarUrl?: string
  ) {
    if (!ownerUid || !botId || !subscriberId) return;
    const existing = this.knownViberSubscribers.get(ownerUid) || [];
    const filtered = existing.filter(
      (s) => !(s.botId === botId && s.subscriberId === subscriberId)
    );
    filtered.unshift({
      botId,
      subscriberId,
      name: String(name || subscriberId).slice(0, 120),
      avatarUrl: String(avatarUrl || '').slice(0, 512),
      lastSeenAt: new Date().toISOString(),
    });
    this.knownViberSubscribers.set(ownerUid, filtered.slice(0, 60));
    this.saveToDisk();
  }

  getKnownViberSubscribers(ownerUid: string): KnownViberSubscriberRecord[] {
    return this.knownViberSubscribers.get(ownerUid) || [];
  }

  hasNotifiedMessage(key: string): boolean {
    if (!key) return false;
    return this.notifiedMessageKeys.has(key);
  }

  markNotifiedMessage(key: string) {
    if (!key) return;
    this.notifiedMessageKeys.add(key);
    if (this.notifiedMessageKeys.size > 2000) {
      const first = this.notifiedMessageKeys.values().next().value;
      if (first) this.notifiedMessageKeys.delete(first);
    }
    this.saveToDisk();
  }

  isTelegramOwnerNotifyGlobalEnabled(): boolean {
    return this.telegramOwnerNotifyGlobalEnabled !== false;
  }

  setTelegramOwnerNotifyGlobalEnabled(enabled: boolean) {
    this.telegramOwnerNotifyGlobalEnabled = Boolean(enabled);
    this.saveToDisk();
  }

  getUserTelegramNotifyAllowed(uid: string): boolean {
    const profile = this.userProfiles.get(uid);
    if (typeof profile?.telegramNotifyAllowed === 'boolean') {
      return profile.telegramNotifyAllowed;
    }
    if (this.userTelegramNotifyOverrides.has(uid)) {
      return this.userTelegramNotifyOverrides.get(uid) !== false;
    }
    return true;
  }

  setUserTelegramNotifyAllowed(uid: string, allowed: boolean) {
    const clean = Boolean(allowed);
    this.userTelegramNotifyOverrides.set(uid, clean);
    const existing = this.userProfiles.get(uid);
    if (existing) {
      this.userProfiles.set(uid, { ...existing, telegramNotifyAllowed: clean });
    }
    this.saveToDisk();
  }

  getAllNotificationConfigs(): OwnerNotificationConfig[] {
    return Array.from(this.notificationConfigs.values());
  }

  recordTelegramNotifyAttempt(
    ownerUid: string,
    result: { ok: boolean; error?: string; botName?: string }
  ) {
    if (!ownerUid) return;
    const prev = this.telegramNotifyStats.get(ownerUid) || { sentCount: 0 };
    const nowIso = new Date().toISOString();
    const next: TelegramNotifyTelemetry = {
      sentCount: result.ok ? (prev.sentCount || 0) + 1 : prev.sentCount || 0,
      lastSentAt: result.ok ? nowIso : prev.lastSentAt,
      lastError: result.ok ? '' : String(result.error || 'Delivery failed').slice(0, 260),
      lastBotName: result.botName ? String(result.botName).slice(0, 120) : prev.lastBotName,
    };
    this.telegramNotifyStats.set(ownerUid, next);
    this.saveToDisk();
  }

  getTelegramNotifyTelemetry(ownerUid: string): TelegramNotifyTelemetry {
    return this.telegramNotifyStats.get(ownerUid) || { sentCount: 0 };
  }
}

export const runtimeVault = new RuntimeVault();

export function makeSafeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
}

export function buildCustomerId(botId: string, platformUserId: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${botId}:${platformUserId}`)
    .digest('hex')
    .slice(0, 16);
  const prefix = makeSafeId(botId).slice(0, 24);
  return `${prefix}_${hash}`;
}

export type { CustomerRecord, MessageRecord, ErrorLogRecord };
