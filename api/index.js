var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/server/firebaseConfig.ts
import fs from "fs";
import path from "path";
function getServerFirebaseConfig() {
  if (cachedConfig) return cachedConfig;
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json")
  ];
  if (typeof __dirname !== "undefined") {
    candidates.push(path.resolve(__dirname, "../firebase-applet-config.json"));
    candidates.push(path.resolve(__dirname, "../../firebase-applet-config.json"));
  }
  for (const target of candidates) {
    try {
      if (target && fs.existsSync(target)) {
        const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
        if (parsed.projectId && parsed.apiKey && parsed.firestoreDatabaseId) {
          cachedConfig = {
            projectId: parsed.projectId,
            apiKey: parsed.apiKey,
            firestoreDatabaseId: parsed.firestoreDatabaseId
          };
          return cachedConfig;
        }
      }
    } catch {
    }
  }
  cachedConfig = {
    projectId: process.env.FIREBASE_PROJECT_ID || "gen-lang-client-0250089335",
    apiKey: process.env.FIREBASE_API_KEY || "AIzaSyBVrzTVQdcHbB2G8L39DXbbtb64yfJXhfU",
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || "ai-studio-f3284ad1-8615-42fc-ac93-13ef74c6f3a7"
  };
  return cachedConfig;
}
var cachedConfig;
var init_firebaseConfig = __esm({
  "src/server/firebaseConfig.ts"() {
    cachedConfig = null;
  }
});

// src/server/firebaseAuthMiddleware.ts
var firebaseAuthMiddleware_exports = {};
__export(firebaseAuthMiddleware_exports, {
  createRequireAuth: () => createRequireAuth,
  verifyFirebaseJwtWithGoogleCerts: () => verifyFirebaseJwtWithGoogleCerts
});
import crypto from "crypto";
async function fetchGooglePublicCerts(forceRefresh = false) {
  if (!forceRefresh && certCache && Date.now() < certCache.expiresAtMs) {
    return certCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(5e3)
  });
  if (!res.ok) {
    if (certCache) return certCache.certs;
    throw new Error(`Unable to fetch Google public keys (HTTP ${res.status})`);
  }
  const certs = await res.json();
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 21600) : 3600;
  certCache = {
    certs,
    expiresAtMs: Date.now() + maxAgeSec * 1e3
  };
  return certs;
}
async function verifyFirebaseJwtWithGoogleCerts(token) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Firebase ID token.");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid token encoding.");
  }
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported token signature algorithm.");
  }
  let certs = await fetchGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error("Unknown signing key ID.");
  }
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureBuf = Buffer.from(signatureB64, "base64url");
  const isValidSig = verifier.verify(pem, signatureBuf);
  if (!isValidSig) {
    throw new Error("Invalid token cryptographic signature.");
  }
  const { projectId } = getServerFirebaseConfig();
  const nowSec = Math.floor(Date.now() / 1e3);
  if (payload.aud !== projectId) {
    throw new Error("Token audience mismatch.");
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Token issuer mismatch.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) {
    throw new Error("Session token has expired. Please sign in again.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Token issued-at timestamp is invalid.");
  }
  const uid = payload.sub || payload.user_id || "";
  if (!uid || uid.length > 128) {
    throw new Error("Invalid user subject claim.");
  }
  if (payload.email_verified !== true) {
    throw new Error("Verified Google email is required.");
  }
  return {
    uid,
    email: payload.email,
    iat: payload.iat,
    authTime: payload.auth_time
  };
}
function createRequireAuth(verifyToken, options = {}) {
  const effectiveVerifier = verifyToken ?? verifyFirebaseJwtWithGoogleCerts;
  return async (req, res, next) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
    if (!token) {
      options.onAuthFailure?.(req, "Missing sign-in token");
      res.status(401).json({ ok: false, error: "Unauthorized: Missing sign-in token." });
      return;
    }
    try {
      const identity = await effectiveVerifier(token);
      const rawSessionId = String(req.headers["x-session-id"] || "").trim().slice(0, 128);
      const sessionId = /^[a-zA-Z0-9_\-]{6,128}$/.test(rawSessionId) ? rawSessionId : void 0;
      if (options.isSessionRevoked) {
        const revoked = await options.isSessionRevoked(identity.uid, sessionId, identity.iat);
        if (revoked) {
          options.onAuthFailure?.(req, `Revoked session blocked (${identity.email || identity.uid})`);
          res.status(401).json({
            ok: false,
            code: "SESSION_REVOKED",
            error: "Your session has been terminated by an Administrator. Please sign in again."
          });
          return;
        }
      }
      req.user = identity;
      req.sessionId = sessionId;
      next();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unauthorized: Invalid token.";
      options.onAuthFailure?.(req, reason);
      res.status(401).json({
        ok: false,
        error: reason
      });
    }
  };
}
var GOOGLE_CERTS_URL, certCache;
var init_firebaseAuthMiddleware = __esm({
  "src/server/firebaseAuthMiddleware.ts"() {
    init_firebaseConfig();
    GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
    certCache = null;
  }
});

// src/server/createApp.ts
init_firebaseAuthMiddleware();
import express from "express";
import fs6 from "fs";
import os3 from "os";
import path5 from "path";
import crypto6 from "crypto";
import multer from "multer";

// src/server/cryptoVault.ts
init_firebaseConfig();
import crypto2 from "crypto";
import fs2 from "fs";
import os from "os";
import path2 from "path";
var IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
var DATA_DIR = IS_SERVERLESS ? path2.join(os.tmpdir(), "forever-bot-data") : path2.resolve(process.cwd(), ".data");
var VAULT_FILE = path2.join(DATA_DIR, "runtime-vault.json");
function getFallbackStaticSecret() {
  const firebaseConfig2 = getServerFirebaseConfig();
  return `${firebaseConfig2.apiKey}:${firebaseConfig2.projectId}:forever-bot-vault-v1`;
}
function getEncryptionSecret() {
  return process.env.TOKEN_ENCRYPTION_SECRET || getFallbackStaticSecret();
}
function getKeyForSecret(secret) {
  return crypto2.createHash("sha256").update(secret).digest();
}
function getCandidateEncryptionSecrets() {
  const candidates = [
    getEncryptionSecret(),
    process.env.GEMINI_API_KEY || "",
    getFallbackStaticSecret()
  ].filter((s) => Boolean(s && s.trim()));
  return Array.from(new Set(candidates));
}
function encryptToken(plainToken) {
  const iv = crypto2.randomBytes(12);
  const key = getKeyForSecret(getEncryptionSecret());
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainToken, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}
function decryptToken(encryptedPayload) {
  const parts = encryptedPayload.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted token payload");
  }
  const [ivHex, authTagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const encrypted = Buffer.from(dataHex, "hex");
  let lastErr;
  for (const secret of getCandidateEncryptionSecrets()) {
    try {
      const key = getKeyForSecret(secret);
      const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString("utf8");
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Unable to decrypt token payload");
}
function maskToken(token) {
  const trimmed = token.trim();
  if (trimmed.length <= 8) return "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${trimmed.slice(0, 4)}\u2022\u2022\u2022\u2022\u2022\u2022${trimmed.slice(-4)}`;
}
var RuntimeVault = class {
  constructor() {
    this.bots = /* @__PURE__ */ new Map();
    this.flows = /* @__PURE__ */ new Map();
    this.userProfiles = /* @__PURE__ */ new Map();
    this.fbAccounts = /* @__PURE__ */ new Map();
    this.pendingEvents = [];
    this.recentMessageIds = /* @__PURE__ */ new Set();
    this.activeBroadcastControllers = /* @__PURE__ */ new Map();
    this.pollLocks = /* @__PURE__ */ new Map();
    this.maintenanceConfig = null;
    this.maintenanceLastFetchedMs = 0;
    this.revokedSessionIds = /* @__PURE__ */ new Set();
    this.userSessionCutoffs = /* @__PURE__ */ new Map();
    this.activeSessions = /* @__PURE__ */ new Map();
    this.securityEvents = [];
    this.adminAuditLogs = [];
    this.notificationConfigs = /* @__PURE__ */ new Map();
    this.fcmDevices = /* @__PURE__ */ new Map();
    this.knownViberSubscribers = /* @__PURE__ */ new Map();
    this.ownerBaseUrls = /* @__PURE__ */ new Map();
    this.notifiedMessageKeys = /* @__PURE__ */ new Set();
    this.notificationLinkCodes = /* @__PURE__ */ new Map();
    this.telegramOwnerNotifyGlobalEnabled = true;
    this.userTelegramNotifyOverrides = /* @__PURE__ */ new Map();
    this.telegramNotifyStats = /* @__PURE__ */ new Map();
    this.loadFromDisk();
  }
  ensureDir() {
    if (!fs2.existsSync(DATA_DIR)) {
      fs2.mkdirSync(DATA_DIR, { recursive: true });
    }
  }
  loadFromDisk() {
    try {
      if (fs2.existsSync(VAULT_FILE)) {
        const raw = fs2.readFileSync(VAULT_FILE, "utf8");
        const parsed = JSON.parse(raw);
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
          for (const sid of parsed.revokedSessionIds.slice(-1e3)) {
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
          for (const k of parsed.notifiedMessageKeys.slice(-2e3)) {
            this.notifiedMessageKeys.add(k);
          }
        }
        if (typeof parsed.telegramOwnerNotifyGlobalEnabled === "boolean") {
          this.telegramOwnerNotifyGlobalEnabled = parsed.telegramOwnerNotifyGlobalEnabled;
        }
        if (parsed.userTelegramNotifyOverrides) {
          for (const [uid, allowed] of Object.entries(parsed.userTelegramNotifyOverrides)) {
            this.userTelegramNotifyOverrides.set(uid, allowed !== false);
          }
        }
        if (parsed.telegramNotifyStats) {
          for (const [uid, stat] of Object.entries(parsed.telegramNotifyStats)) {
            if (stat && typeof stat === "object") {
              this.telegramNotifyStats.set(uid, {
                sentCount: Number(stat.sentCount) || 0,
                lastSentAt: stat.lastSentAt || void 0,
                lastError: stat.lastError || void 0,
                lastBotName: stat.lastBotName || void 0
              });
            }
          }
        }
      }
    } catch (err) {
      console.error("Failed to load runtime vault from disk:", err);
    }
  }
  saveToDisk() {
    try {
      this.ensureDir();
      const data = {
        bots: Object.fromEntries(this.bots.entries()),
        flows: Object.fromEntries(this.flows.entries()),
        userProfiles: Object.fromEntries(this.userProfiles.entries()),
        fbAccounts: Object.fromEntries(this.fbAccounts.entries()),
        pendingEvents: this.pendingEvents.slice(-500),
        recentMessageIds: Array.from(this.recentMessageIds).slice(-1500),
        maintenanceConfig: this.maintenanceConfig,
        revokedSessionIds: Array.from(this.revokedSessionIds).slice(-1e3),
        userSessionCutoffs: Object.fromEntries(this.userSessionCutoffs.entries()),
        activeSessions: Object.fromEntries(this.activeSessions.entries()),
        securityEvents: this.securityEvents.slice(-500),
        adminAuditLogs: this.adminAuditLogs.slice(-500),
        notificationConfigs: Object.fromEntries(this.notificationConfigs.entries()),
        fcmDevices: Object.fromEntries(this.fcmDevices.entries()),
        knownViberSubscribers: Object.fromEntries(this.knownViberSubscribers.entries()),
        ownerBaseUrls: Object.fromEntries(this.ownerBaseUrls.entries()),
        notifiedMessageKeys: Array.from(this.notifiedMessageKeys).slice(-2e3),
        telegramOwnerNotifyGlobalEnabled: this.telegramOwnerNotifyGlobalEnabled,
        userTelegramNotifyOverrides: Object.fromEntries(this.userTelegramNotifyOverrides.entries()),
        telegramNotifyStats: Object.fromEntries(this.telegramNotifyStats.entries())
      };
      fs2.writeFileSync(VAULT_FILE, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
      console.error("Failed to persist runtime vault to disk:", err);
    }
  }
  acquirePollLock(botId, ttlMs = 15e3) {
    const now = Date.now();
    const existing = this.pollLocks.get(botId);
    if (existing && now - existing < ttlMs) {
      return false;
    }
    this.pollLocks.set(botId, now);
    return true;
  }
  releasePollLock(botId) {
    this.pollLocks.delete(botId);
  }
  setMaintenanceConfig(cfg) {
    this.maintenanceConfig = cfg;
    this.maintenanceLastFetchedMs = Date.now();
    this.saveToDisk();
  }
  getMaintenanceConfig() {
    return {
      config: this.maintenanceConfig,
      lastFetchedMs: this.maintenanceLastFetchedMs
    };
  }
  markMaintenanceFetched() {
    this.maintenanceLastFetchedMs = Date.now();
  }
  setUserProfile(profile) {
    if (!profile?.uid) return;
    const prev = this.userProfiles.get(profile.uid);
    const merged = {
      ...prev,
      ...profile,
      telegramNotifyAllowed: typeof profile.telegramNotifyAllowed === "boolean" ? profile.telegramNotifyAllowed : prev?.telegramNotifyAllowed ?? this.userTelegramNotifyOverrides.get(profile.uid)
    };
    this.userProfiles.set(profile.uid, merged);
    if (typeof merged.telegramNotifyAllowed === "boolean") {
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
  getUserProfile(uid) {
    return this.userProfiles.get(uid);
  }
  upsertSession(session) {
    if (!session?.id) return;
    const prev = this.activeSessions.get(session.id);
    const merged = {
      ...prev,
      ...session,
      isRevoked: Boolean(prev?.isRevoked || session.isRevoked || this.revokedSessionIds.has(session.id))
    };
    this.activeSessions.set(session.id, merged);
    if (this.activeSessions.size > 500) {
      const oldestKey = this.activeSessions.keys().next().value;
      if (oldestKey) this.activeSessions.delete(oldestKey);
    }
    this.saveToDisk();
  }
  revokeSession(sessionId, revokedBy) {
    this.revokedSessionIds.add(sessionId);
    const existing = this.activeSessions.get(sessionId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (existing) {
      existing.isRevoked = true;
      existing.revokedAt = nowIso;
      existing.revokedBy = revokedBy;
      this.activeSessions.set(sessionId, existing);
    }
    this.saveToDisk();
    return existing;
  }
  revokeAllUserSessions(uid, revokedBy) {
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
  isSessionRevoked(uid, sessionId, tokenIatSec) {
    if (sessionId && this.revokedSessionIds.has(sessionId)) {
      return true;
    }
    const cutoffMs = this.userSessionCutoffs.get(uid);
    if (cutoffMs && typeof tokenIatSec === "number") {
      if (tokenIatSec * 1e3 < cutoffMs) {
        return true;
      }
    }
    if (sessionId) {
      const s = this.activeSessions.get(sessionId);
      if (s?.isRevoked) return true;
    }
    return false;
  }
  getAllSessions() {
    return Array.from(this.activeSessions.values()).sort(
      (a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)
    );
  }
  recordSecurityEvent(evt) {
    this.securityEvents.unshift(evt);
    if (this.securityEvents.length > 500) {
      this.securityEvents = this.securityEvents.slice(0, 500);
    }
    this.saveToDisk();
  }
  getSecurityEvents() {
    return this.securityEvents.slice(0, 300);
  }
  recordAdminAuditLog(log) {
    this.adminAuditLogs.unshift(log);
    if (this.adminAuditLogs.length > 500) {
      this.adminAuditLogs = this.adminAuditLogs.slice(0, 500);
    }
    this.saveToDisk();
  }
  getAdminAuditLogs() {
    return this.adminAuditLogs.slice(0, 300);
  }
  setBot(bot, plainToken) {
    const existing = this.bots.get(bot.id);
    this.bots.set(bot.id, {
      bot,
      plainToken,
      lastTelegramUpdateId: existing?.lastTelegramUpdateId,
      updatedAtMs: Date.now()
    });
    this.saveToDisk();
  }
  getBot(botId) {
    return this.bots.get(botId);
  }
  getAllBots() {
    return Array.from(this.bots.values());
  }
  getBotsByOwner(ownerUid) {
    return Array.from(this.bots.values()).filter((e) => e.bot.ownerUid === ownerUid);
  }
  deleteBot(botId) {
    this.bots.delete(botId);
    this.saveToDisk();
  }
  reconcileOwnerBots(ownerUid, activeBotIds, graceMs = 15e3) {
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
  setFacebookAccount(ownerUid, entry) {
    this.fbAccounts.set(ownerUid, entry);
    this.saveToDisk();
  }
  getFacebookAccount(ownerUid) {
    return this.fbAccounts.get(ownerUid);
  }
  deleteFacebookAccount(ownerUid) {
    this.fbAccounts.delete(ownerUid);
    this.saveToDisk();
  }
  setTelegramOffset(botId, offset) {
    const entry = this.bots.get(botId);
    if (entry) {
      entry.lastTelegramUpdateId = offset;
      this.saveToDisk();
    }
  }
  /**
   * Strict tenant-isolated flow sync: only replaces flows belonging strictly to ownerUid.
   */
  syncFlowsForOwner(ownerUid, flows) {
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
  getFlowsForBot(botId, platform, ownerUid) {
    return Array.from(this.flows.values()).filter(
      (f) => f.isActive && (!ownerUid || f.ownerUid === ownerUid) && (f.botId === "all" || f.botId === botId) && (f.platform === "all" || f.platform === platform)
    );
  }
  hasProcessedMessage(dedupeId) {
    if (!dedupeId) return false;
    return this.recentMessageIds.has(dedupeId);
  }
  markMessageProcessed(dedupeId) {
    if (!dedupeId) return;
    this.recentMessageIds.add(dedupeId);
    if (this.recentMessageIds.size > 2e3) {
      const first = this.recentMessageIds.values().next().value;
      if (first) this.recentMessageIds.delete(first);
    }
    this.saveToDisk();
  }
  queuePendingEvent(event) {
    const full = {
      ...event,
      id: `evt_${Date.now()}_${crypto2.randomBytes(4).toString("hex")}`,
      createdAtIso: (/* @__PURE__ */ new Date()).toISOString()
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
  drainPendingEventsForOwner(ownerUid) {
    const matching = [];
    const remaining = [];
    for (const evt of this.pendingEvents) {
      const evtOwner = String(evt.payload?.ownerUid || "");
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
  ackPendingEvent(eventId, ownerUid) {
    const before = this.pendingEvents.length;
    this.pendingEvents = this.pendingEvents.filter((e) => {
      if (e.id !== eventId) return true;
      return String(e.payload?.ownerUid || "") !== ownerUid;
    });
    if (this.pendingEvents.length !== before) {
      this.saveToDisk();
    }
  }
  registerBroadcastController(broadcastId, ownerUid) {
    const ctrl = { ownerUid, cancelled: false };
    this.activeBroadcastControllers.set(broadcastId, ctrl);
    return ctrl;
  }
  cancelBroadcast(broadcastId, callerUid) {
    const ctrl = this.activeBroadcastControllers.get(broadcastId);
    if (!ctrl || ctrl.ownerUid !== callerUid) return false;
    ctrl.cancelled = true;
    return true;
  }
  cleanupBroadcast(broadcastId) {
    this.activeBroadcastControllers.delete(broadcastId);
  }
  getNotificationConfig(ownerUid) {
    const existing = this.notificationConfigs.get(ownerUid);
    if (existing) return existing;
    return {
      ownerUid,
      telegramEnabled: false,
      telegramChatId: "",
      telegramBotId: "",
      telegramUsername: "",
      viberEnabled: false,
      viberBotId: "",
      viberUserId: "",
      viberSubscribers: [],
      fcmPushEnabled: false
    };
  }
  setNotificationConfig(ownerUid, config) {
    const clean = {
      ownerUid,
      telegramEnabled: Boolean(config.telegramEnabled),
      telegramChatId: String(config.telegramChatId || "").trim().slice(0, 64),
      telegramBotId: String(config.telegramBotId || "").trim().slice(0, 128),
      telegramUsername: String(config.telegramUsername || "").trim().slice(0, 128),
      viberEnabled: Boolean(config.viberEnabled),
      viberBotId: String(config.viberBotId || "").trim().slice(0, 128),
      viberUserId: String(config.viberUserId || "").trim().slice(0, 128),
      viberSubscribers: Array.isArray(config.viberSubscribers) ? config.viberSubscribers.filter((s) => s && s.botId && s.subscriberId).slice(0, 30).map((s) => ({
        botId: String(s.botId).slice(0, 128),
        subscriberId: String(s.subscriberId).slice(0, 128),
        label: String(s.label || "").slice(0, 120),
        addedAtIso: s.addedAtIso || (/* @__PURE__ */ new Date()).toISOString()
      })) : [],
      fcmPushEnabled: Boolean(config.fcmPushEnabled),
      updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.notificationConfigs.set(ownerUid, clean);
    this.saveToDisk();
    return clean;
  }
  setOwnerBaseUrl(ownerUid, baseUrl) {
    const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!clean.startsWith("http")) return;
    if (this.ownerBaseUrls.get(ownerUid) !== clean) {
      this.ownerBaseUrls.set(ownerUid, clean);
      this.saveToDisk();
    }
  }
  getOwnerBaseUrl(ownerUid) {
    return this.ownerBaseUrls.get(ownerUid) || "";
  }
  upsertFcmDevice(params) {
    const tokenClean = params.token.trim();
    const deviceId = `fcm_${crypto2.createHash("sha256").update(`${params.ownerUid}:${tokenClean}`).digest("hex").slice(0, 20)}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const existing = this.fcmDevices.get(deviceId);
    const record = {
      id: deviceId,
      ownerUid: params.ownerUid,
      tokenMasked: maskToken(tokenClean),
      deviceLabel: String(params.deviceLabel || existing?.record.deviceLabel || "Device").slice(0, 80),
      platform: params.platform || existing?.record.platform || "android",
      userAgent: String(params.userAgent || existing?.record.userAgent || "").slice(0, 260),
      createdAtIso: existing?.record.createdAtIso || nowIso,
      lastActiveAt: nowIso
    };
    this.fcmDevices.set(deviceId, {
      record,
      encryptedToken: encryptToken(tokenClean)
    });
    this.saveToDisk();
    return record;
  }
  getFcmDevicesForOwner(ownerUid) {
    const out = [];
    for (const entry of this.fcmDevices.values()) {
      if (entry.record.ownerUid !== ownerUid) continue;
      try {
        out.push({
          record: entry.record,
          plainToken: decryptToken(entry.encryptedToken)
        });
      } catch {
      }
    }
    return out.sort((a, b) => b.record.lastActiveAt.localeCompare(a.record.lastActiveAt));
  }
  removeFcmDevice(deviceId, ownerUid) {
    const existing = this.fcmDevices.get(deviceId);
    if (!existing || existing.record.ownerUid !== ownerUid) return false;
    this.fcmDevices.delete(deviceId);
    this.saveToDisk();
    return true;
  }
  removeFcmTokens(ownerUid, tokensToRemove) {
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
  createNotificationLinkCode(ownerUid, channel, botId) {
    const now = Date.now();
    for (const [k, v] of this.notificationLinkCodes.entries()) {
      if (v.expiresAtMs <= now) this.notificationLinkCodes.delete(k);
    }
    const code = `link_${crypto2.randomBytes(5).toString("hex")}`;
    const entry = {
      code,
      ownerUid,
      channel,
      botId,
      expiresAtMs: now + 15 * 6e4
    };
    this.notificationLinkCodes.set(code, entry);
    return entry;
  }
  consumeNotificationLinkCode(rawText, channel) {
    const m = String(rawText || "").match(/(link_[a-f0-9]{10})/i);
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
  recordKnownViberSubscriber(ownerUid, botId, subscriberId, name, avatarUrl) {
    if (!ownerUid || !botId || !subscriberId) return;
    const existing = this.knownViberSubscribers.get(ownerUid) || [];
    const filtered = existing.filter(
      (s) => !(s.botId === botId && s.subscriberId === subscriberId)
    );
    filtered.unshift({
      botId,
      subscriberId,
      name: String(name || subscriberId).slice(0, 120),
      avatarUrl: String(avatarUrl || "").slice(0, 512),
      lastSeenAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.knownViberSubscribers.set(ownerUid, filtered.slice(0, 60));
    this.saveToDisk();
  }
  getKnownViberSubscribers(ownerUid) {
    return this.knownViberSubscribers.get(ownerUid) || [];
  }
  hasNotifiedMessage(key) {
    if (!key) return false;
    return this.notifiedMessageKeys.has(key);
  }
  markNotifiedMessage(key) {
    if (!key) return;
    this.notifiedMessageKeys.add(key);
    if (this.notifiedMessageKeys.size > 2e3) {
      const first = this.notifiedMessageKeys.values().next().value;
      if (first) this.notifiedMessageKeys.delete(first);
    }
    this.saveToDisk();
  }
  isTelegramOwnerNotifyGlobalEnabled() {
    return this.telegramOwnerNotifyGlobalEnabled !== false;
  }
  setTelegramOwnerNotifyGlobalEnabled(enabled) {
    this.telegramOwnerNotifyGlobalEnabled = Boolean(enabled);
    this.saveToDisk();
  }
  getUserTelegramNotifyAllowed(uid) {
    const profile = this.userProfiles.get(uid);
    if (typeof profile?.telegramNotifyAllowed === "boolean") {
      return profile.telegramNotifyAllowed;
    }
    if (this.userTelegramNotifyOverrides.has(uid)) {
      return this.userTelegramNotifyOverrides.get(uid) !== false;
    }
    return true;
  }
  setUserTelegramNotifyAllowed(uid, allowed) {
    const clean = Boolean(allowed);
    this.userTelegramNotifyOverrides.set(uid, clean);
    const existing = this.userProfiles.get(uid);
    if (existing) {
      this.userProfiles.set(uid, { ...existing, telegramNotifyAllowed: clean });
    }
    this.saveToDisk();
  }
  getAllNotificationConfigs() {
    return Array.from(this.notificationConfigs.values());
  }
  recordTelegramNotifyAttempt(ownerUid, result) {
    if (!ownerUid) return;
    const prev = this.telegramNotifyStats.get(ownerUid) || { sentCount: 0 };
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const next = {
      sentCount: result.ok ? (prev.sentCount || 0) + 1 : prev.sentCount || 0,
      lastSentAt: result.ok ? nowIso : prev.lastSentAt,
      lastError: result.ok ? "" : String(result.error || "Delivery failed").slice(0, 260),
      lastBotName: result.botName ? String(result.botName).slice(0, 120) : prev.lastBotName
    };
    this.telegramNotifyStats.set(ownerUid, next);
    this.saveToDisk();
  }
  getTelegramNotifyTelemetry(ownerUid) {
    return this.telegramNotifyStats.get(ownerUid) || { sentCount: 0 };
  }
};
var runtimeVault = new RuntimeVault();
function makeSafeId(raw) {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 120);
}
function buildCustomerId(botId, platformUserId) {
  const hash = crypto2.createHash("sha1").update(`${botId}:${platformUserId}`).digest("hex").slice(0, 16);
  const prefix = makeSafeId(botId).slice(0, 24);
  return `${prefix}_${hash}`;
}

// src/server/botApis.ts
import crypto4 from "crypto";
import fs3 from "fs";
import path3 from "path";
import net from "net";

// src/server/facebookApi.ts
import crypto3 from "crypto";
var REQUIRED_META_SCOPES = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement"
];
function getMetaAppConfig() {
  const appId = (process.env.META_APP_ID || "").trim();
  const appSecret = (process.env.META_APP_SECRET || "").trim();
  const rawVersion = (process.env.META_GRAPH_VERSION || "v21.0").trim();
  const graphVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : "v21.0";
  const customVerifyToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || "").trim();
  const verifyToken = customVerifyToken || `fb_${crypto3.createHmac("sha256", getEncryptionSecret()).update("forever-bot-meta-webhook-v1").digest("hex").slice(0, 32)}`;
  const missingEnvVars = [];
  if (!appId) missingEnvVars.push("META_APP_ID");
  if (!appSecret) missingEnvVars.push("META_APP_SECRET");
  return {
    configured: Boolean(appId && appSecret),
    appId,
    appSecret,
    graphVersion,
    verifyToken,
    missingEnvVars
  };
}
function getGraphBase() {
  return `https://graph.facebook.com/${getMetaAppConfig().graphVersion}`;
}
function signFacebookOAuthState(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto3.createHmac("sha256", getEncryptionSecret()).update(`fb-oauth-state:${encoded}`).digest("base64url");
  return `${encoded}.${sig}`;
}
function verifyFacebookOAuthState(stateToken) {
  if (!stateToken || !stateToken.includes(".")) return null;
  const parts = stateToken.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto3.createHmac("sha256", getEncryptionSecret()).update(`fb-oauth-state:${encoded}`).digest("base64url");
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto3.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );
    if (!decoded?.uid || !decoded?.exp || Date.now() > decoded.exp) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
function buildFacebookOAuthUrl(params) {
  const cfg = getMetaAppConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      error: `Missing Meta App credentials: ${cfg.missingEnvVars.join(", ")}`
    };
  }
  const url = new URL(`https://www.facebook.com/${cfg.graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", cfg.appId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("scope", REQUIRED_META_SCOPES.join(","));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("auth_type", "rerequest");
  return { ok: true, url: url.toString() };
}
async function exchangeFacebookCodeForLongLivedToken(params) {
  const cfg = getMetaAppConfig();
  if (!cfg.configured) {
    return { ok: false, error: `Missing Meta credentials (${cfg.missingEnvVars.join(", ")})` };
  }
  try {
    const tokenUrl = new URL(`${getGraphBase()}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", cfg.appId);
    tokenUrl.searchParams.set("redirect_uri", params.redirectUri);
    tokenUrl.searchParams.set("client_secret", cfg.appSecret);
    tokenUrl.searchParams.set("code", params.code);
    const shortRes = await fetch(tokenUrl.toString(), { signal: AbortSignal.timeout(12e3) });
    const shortJson = await shortRes.json();
    if (!shortRes.ok || !shortJson.access_token) {
      return {
        ok: false,
        error: shortJson.error?.message || "Facebook failed to exchange authorization code."
      };
    }
    try {
      const longUrl = new URL(`${getGraphBase()}/oauth/access_token`);
      longUrl.searchParams.set("grant_type", "fb_exchange_token");
      longUrl.searchParams.set("client_id", cfg.appId);
      longUrl.searchParams.set("client_secret", cfg.appSecret);
      longUrl.searchParams.set("fb_exchange_token", shortJson.access_token);
      const longRes = await fetch(longUrl.toString(), { signal: AbortSignal.timeout(12e3) });
      const longJson = await longRes.json();
      if (longRes.ok && longJson.access_token) {
        return { ok: true, accessToken: longJson.access_token };
      }
    } catch {
    }
    return { ok: true, accessToken: shortJson.access_token };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to connect to Meta Graph OAuth API."
    };
  }
}
async function fetchFacebookUserAndPages(userAccessToken) {
  if (!userAccessToken) {
    return { ok: false, error: "Missing Facebook user access token." };
  }
  const base = getGraphBase();
  try {
    const [meRes, permRes] = await Promise.all([
      fetch(
        `${base}/me?fields=id,name,picture.type(normal){url}&access_token=${encodeURIComponent(
          userAccessToken
        )}`,
        { signal: AbortSignal.timeout(1e4) }
      ),
      fetch(
        `${base}/me/permissions?access_token=${encodeURIComponent(userAccessToken)}`,
        { signal: AbortSignal.timeout(1e4) }
      )
    ]);
    const meJson = await meRes.json();
    if (!meRes.ok || !meJson.id) {
      return {
        ok: false,
        error: meJson.error?.message || "Facebook user token rejected or expired."
      };
    }
    const grantedScopes = [];
    try {
      const permJson = await permRes.json();
      for (const item of permJson.data || []) {
        if (item.status === "granted" && item.permission) {
          grantedScopes.push(item.permission);
        }
      }
    } catch {
    }
    const missingScopes = REQUIRED_META_SCOPES.filter((s) => !grantedScopes.includes(s));
    const pages = [];
    let nextUrl = `${base}/me/accounts?fields=id,name,category,picture{url},access_token,tasks&limit=50&access_token=${encodeURIComponent(
      userAccessToken
    )}`;
    let pageIterations = 0;
    while (nextUrl && pageIterations < 10) {
      pageIterations++;
      const pagesRes = await fetch(nextUrl, { signal: AbortSignal.timeout(12e3) });
      const pagesJson = await pagesRes.json();
      if (!pagesRes.ok) {
        return {
          ok: false,
          error: pagesJson.error?.message || "Failed to fetch Facebook Pages (/me/accounts)."
        };
      }
      for (const row of pagesJson.data || []) {
        if (!row.id || !row.name || !row.access_token) continue;
        pages.push({
          id: String(row.id),
          name: String(row.name),
          category: row.category || "",
          pictureUrl: row.picture?.data?.url || "",
          accessToken: String(row.access_token),
          tasks: Array.isArray(row.tasks) ? row.tasks : []
        });
      }
      nextUrl = pagesJson.paging?.next || null;
    }
    return {
      ok: true,
      fbUserId: String(meJson.id),
      name: meJson.name || "Facebook Account",
      avatarUrl: meJson.picture?.data?.url || "",
      grantedScopes,
      missingScopes,
      pages
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error calling Meta Graph API."
    };
  }
}
async function subscribeFacebookPageWebhook(pageId, pageAccessToken) {
  try {
    const url = new URL(`${getGraphBase()}/${encodeURIComponent(pageId)}/subscribed_apps`);
    url.searchParams.set("subscribed_fields", "messages,messaging_postbacks,messaging_optins");
    url.searchParams.set("access_token", pageAccessToken);
    const res = await fetch(url.toString(), {
      method: "POST",
      signal: AbortSignal.timeout(1e4)
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      return {
        ok: false,
        error: json.error?.message || "Meta declined webhook subscription on this Page."
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to subscribe Facebook Page webhook."
    };
  }
}
async function unsubscribeFacebookPageWebhook(pageId, pageAccessToken) {
  try {
    const url = new URL(`${getGraphBase()}/${encodeURIComponent(pageId)}/subscribed_apps`);
    url.searchParams.set("access_token", pageAccessToken);
    const res = await fetch(url.toString(), {
      method: "DELETE",
      signal: AbortSignal.timeout(1e4)
    });
    const json = await res.json();
    if (!res.ok && json.error) {
      return { ok: false, error: json.error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to unsubscribe Page webhook."
    };
  }
}
async function verifyFacebookPageTokenAndSubscription(pageId, pageAccessToken) {
  const base = getGraphBase();
  try {
    const [pageRes, subRes] = await Promise.all([
      fetch(
        `${base}/${encodeURIComponent(pageId)}?fields=id,name,picture{url}&access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        { signal: AbortSignal.timeout(1e4) }
      ),
      fetch(
        `${base}/${encodeURIComponent(pageId)}/subscribed_apps?access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        { signal: AbortSignal.timeout(1e4) }
      )
    ]);
    const pageJson = await pageRes.json();
    if (!pageRes.ok || !pageJson.id) {
      return {
        ok: false,
        error: pageJson.error?.message || "Facebook Page Access Token is invalid or expired."
      };
    }
    let subscribed = false;
    try {
      const cfg = getMetaAppConfig();
      const subJson = await subRes.json();
      const rows = subJson.data || [];
      subscribed = cfg.appId ? rows.some(
        (r) => String(r.id) === cfg.appId && (r.subscribed_fields || []).includes("messages")
      ) : rows.some((r) => (r.subscribed_fields || []).includes("messages"));
    } catch {
      subscribed = false;
    }
    return {
      ok: true,
      pageName: pageJson.name || "Facebook Page",
      avatarUrl: pageJson.picture?.data?.url || "",
      subscribed
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach Meta Graph API."
    };
  }
}
async function fetchFacebookPsidProfile(psid, pageAccessToken) {
  try {
    const res = await fetch(
      `${getGraphBase()}/${encodeURIComponent(
        psid
      )}?fields=first_name,last_name,name,profile_pic&access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      { signal: AbortSignal.timeout(6e3) }
    );
    const json = await res.json();
    if (!res.ok) {
      return { name: `Messenger User ${psid.slice(-6)}`, avatarUrl: "" };
    }
    const fullName = json.name || [json.first_name, json.last_name].filter(Boolean).join(" ").trim() || `Messenger User ${psid.slice(-6)}`;
    return {
      name: fullName,
      avatarUrl: json.profile_pic || ""
    };
  } catch {
    return { name: `Messenger User ${psid.slice(-6)}`, avatarUrl: "" };
  }
}
async function sendFacebookMessage(pageId, pageAccessToken, recipientPsid, payload) {
  try {
    const tag = payload.messagingTag && payload.messagingTag !== "RESPONSE" ? payload.messagingTag : void 0;
    const messagingType = tag ? "MESSAGE_TAG" : "RESPONSE";
    let messageObj;
    if (payload.messageType === "text") {
      if (!payload.text?.trim()) {
        return { ok: false, error: "Message text is required." };
      }
      messageObj = { text: payload.text.trim() };
    } else {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return {
          ok: false,
          error: "Publicly accessible HTTPS media URL is required for Messenger attachment."
        };
      }
      const fbAttachType = payload.messageType === "image" ? "image" : payload.messageType === "audio" ? "audio" : "file";
      messageObj = {
        attachment: {
          type: fbAttachType,
          payload: {
            url: payload.mediaUrl,
            is_reusable: true
          }
        }
      };
    }
    const body = {
      recipient: { id: recipientPsid },
      messaging_type: messagingType,
      message: messageObj,
      ...tag ? { tag } : {}
    };
    const res = await fetch(
      `${getGraphBase()}/${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15e3)
      }
    );
    const json = await res.json();
    if (!res.ok || json.error) {
      const codePrefix = json.error?.code ? `[Meta #${json.error.code}] ` : "";
      return {
        ok: false,
        error: `${codePrefix}${json.error?.message || `Messenger API returned HTTP ${res.status}`}`
      };
    }
    if (payload.messageType !== "text" && payload.text?.trim()) {
      await fetch(
        `${getGraphBase()}/${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: { id: recipientPsid },
            messaging_type: messagingType,
            message: { text: payload.text.trim() },
            ...tag ? { tag } : {}
          }),
          signal: AbortSignal.timeout(1e4)
        }
      ).catch(() => {
      });
    }
    return {
      ok: true,
      platformMessageId: json.message_id || void 0
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to send Facebook Messenger message."
    };
  }
}
function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const providedHex = signatureHeader.slice(7).trim();
  const expectedHex = crypto3.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  try {
    const a = Buffer.from(expectedHex, "hex");
    const b = Buffer.from(providedHex, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto3.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
function checkFacebook24HourWindow(lastIncomingAt) {
  if (!lastIncomingAt) {
    return { within24h: false };
  }
  const ts = Date.parse(lastIncomingAt);
  if (!Number.isFinite(ts)) {
    return { within24h: false };
  }
  const elapsedMs = Date.now() - ts;
  const twentyFourHoursMs = 24 * 60 * 60 * 1e3;
  return {
    within24h: elapsedMs >= -6e4 && elapsedMs <= twentyFourHoursMs,
    hoursElapsed: Math.max(0, Math.round(elapsedMs / (60 * 60 * 1e3) * 10) / 10),
    expiresAtIso: new Date(ts + twentyFourHoursMs).toISOString()
  };
}
async function runFacebookPageTechnicalHealthCheck(bot, plainToken) {
  if (bot.status === "disconnected") {
    return {
      healthStatus: "disconnected",
      errorDetails: "Facebook Page is currently disconnected by owner.",
      webhookSubscribed: false
    };
  }
  const pageId = bot.botPlatformId || "";
  if (!pageId || !plainToken) {
    return {
      healthStatus: "invalid_token",
      errorDetails: "Missing Facebook Page ID or encrypted Page Access Token.",
      webhookSubscribed: false
    };
  }
  const res = await verifyFacebookPageTokenAndSubscription(pageId, plainToken);
  if (!res.ok) {
    const lower = (res.error || "").toLowerCase();
    const healthStatus = lower.includes("permission") || lower.includes("200") || lower.includes("10)") ? "permission_error" : lower.includes("oauth") || lower.includes("token") || lower.includes("190") ? "invalid_token" : "api_error";
    return {
      healthStatus,
      errorDetails: res.error || "Facebook Graph API check failed.",
      webhookSubscribed: false
    };
  }
  if (!res.subscribed) {
    return {
      healthStatus: "webhook_error",
      errorDetails: "Page token is valid, but Meta Messenger webhook subscription (messages) is not active on this Page.",
      webhookSubscribed: false
    };
  }
  return {
    healthStatus: "connected",
    errorDetails: `Facebook Page "${res.pageName || bot.name}" and Messenger Webhook subscription verified healthy.`,
    webhookSubscribed: true
  };
}

// src/server/botApis.ts
function maskSensitiveText(input) {
  return String(input || "").replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, "***REDACTED_TG_TOKEN***").replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer ***REDACTED***").replace(/\bEAA[A-Za-z0-9]{25,}\b/g, "***REDACTED_META_TOKEN***").replace(/\b[0-9a-f]{12,}-[0-9a-f]{12,}-[0-9a-f]{12,}\b/gi, "***REDACTED_VIBER_TOKEN***");
}
var TELEGRAM_API_BASE = "https://api.telegram.org";
var VIBER_API_BASE = "https://chatapi.viber.com/pa";
function deriveTelegramSecretToken(botId) {
  return crypto4.createHmac("sha256", getEncryptionSecret()).update(`tg-wh:${botId}`).digest("base64url").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
}
function verifyTelegramSecretToken(botId, headerToken) {
  if (!headerToken) return false;
  const expected = deriveTelegramSecretToken(botId);
  try {
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(headerToken.trim(), "utf8");
    if (a.length !== b.length) return false;
    return crypto4.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
function isSafeMediaUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/uploads/") || trimmed.startsWith("/api/uploads/")) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    const ipType = net.isIP(host);
    if (ipType === 4) {
      const octets = host.split(".").map(Number);
      const [a, b] = octets;
      if (a === 10 || a === 127 || a === 0 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168) {
        return false;
      }
    } else if (ipType === 6) {
      if (host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
async function diagnoseWebhookReachability(baseUrl) {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (!clean.startsWith("https://")) {
    return {
      reachable: false,
      blockedByAuthProxy: false,
      statusCode: 0,
      reason: "Webhook URL \u101E\u100A\u103A Public HTTPS Domain \u1016\u103C\u1005\u103A\u101B\u1014\u103A\u101C\u102D\u102F\u1021\u1015\u103A\u1015\u102B\u101E\u100A\u103A (localhost / http \u1019\u101B\u1015\u102B)\u104B Telegram \u1021\u1010\u103D\u1000\u103A Polling Mode \u1000\u102D\u102F\u101E\u102F\u1036\u1038\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u101E\u100A\u103A\u104B"
    };
  }
  try {
    const parsed = new URL(clean);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return {
        reachable: false,
        blockedByAuthProxy: false,
        statusCode: 0,
        reason: "Localhost URL \u1000\u102D\u102F Viber/Telegram Webhook \u1021\u1016\u103C\u1005\u103A \u101E\u102F\u1036\u1038\u104D\u1019\u101B\u1015\u102B\u104B"
      };
    }
    const res = await fetch(`${clean}/api/health`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(4500)
    });
    if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308 || res.status === 401 || res.status === 403) {
      return {
        reachable: false,
        blockedByAuthProxy: true,
        statusCode: res.status,
        reason: "\u101C\u1000\u103A\u101B\u103E\u102D Preview URL (ais-dev) \u101E\u100A\u103A Login Proxy (HTTP " + res.status + ") \u1016\u103C\u1004\u1037\u103A \u1015\u102D\u1010\u103A\u1011\u102C\u1038\u101E\u1031\u102C\u1000\u103C\u1031\u102C\u1004\u1037\u103A Viber \u1014\u103E\u1004\u1037\u103A Telegram Server \u1019\u103B\u102C\u1038\u1019\u103E Webhook \u1005\u102C\u1019\u1015\u102D\u102F\u1037\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u104B Telegram \u1000\u102D\u102F Polling Mode \u1016\u103C\u1004\u1037\u103A \u1001\u103B\u102D\u1010\u103A\u1015\u102B \u101E\u102D\u102F\u1037\u1019\u101F\u102F\u1010\u103A Public HTTPS / Share URL \u1000\u102D\u102F Channel Settings \u1010\u103D\u1004\u103A \u1011\u100A\u1037\u103A\u1015\u102B\u104B"
      };
    }
    if (!res.ok) {
      return {
        reachable: false,
        blockedByAuthProxy: false,
        statusCode: res.status,
        reason: `Public API health check returned HTTP ${res.status}.`
      };
    }
    return {
      reachable: true,
      blockedByAuthProxy: false,
      statusCode: res.status
    };
  } catch (error) {
    return {
      reachable: false,
      blockedByAuthProxy: false,
      statusCode: 0,
      reason: error instanceof Error ? error.message : "Unable to reach webhook host."
    };
  }
}
async function testTelegramBot(token) {
  try {
    const [meRes, whRes] = await Promise.all([
      fetch(`${TELEGRAM_API_BASE}/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8e3)
      }),
      fetch(`${TELEGRAM_API_BASE}/bot${token}/getWebhookInfo`, {
        signal: AbortSignal.timeout(8e3)
      })
    ]);
    const meJson = await meRes.json();
    if (!meJson.ok || !meJson.result) {
      return {
        ok: false,
        error: meJson.description || "Telegram API rejected the bot token."
      };
    }
    let webhookUrl = "";
    let pendingUpdateCount = 0;
    let lastTelegramWebhookError = "";
    try {
      const whJson = await whRes.json();
      if (whJson.ok && whJson.result) {
        webhookUrl = whJson.result.url || "";
        pendingUpdateCount = whJson.result.pending_update_count || 0;
        lastTelegramWebhookError = whJson.result.last_error_message || "";
      }
    } catch {
    }
    return {
      ok: true,
      platformId: String(meJson.result.id),
      username: meJson.result.username ? `@${meJson.result.username}` : "",
      displayName: meJson.result.first_name || meJson.result.username || "Telegram Bot",
      webhookUrl,
      pendingUpdateCount,
      lastTelegramWebhookError
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to reach Telegram API."
    };
  }
}
async function setTelegramWebhook(token, webhookUrl, secretToken) {
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        ...secretToken ? { secret_token: secretToken } : {},
        allowed_updates: ["message", "edited_message", "callback_query"]
      }),
      signal: AbortSignal.timeout(8e3)
    });
    const json = await res.json();
    if (!json.ok) {
      return { ok: false, error: json.description || "Failed to set Telegram webhook." };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Network error setting Telegram webhook."
    };
  }
}
async function deleteTelegramWebhook(token) {
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/deleteWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(8e3)
    });
    const json = await res.json();
    if (!json.ok) {
      return { ok: false, error: json.description || "Failed to clear Telegram webhook." };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Network error clearing Telegram webhook."
    };
  }
}
async function fetchTelegramUpdates(token, offset) {
  const params = new URLSearchParams({
    limit: "50",
    timeout: "0",
    allowed_updates: JSON.stringify(["message", "edited_message", "callback_query"])
  });
  if (offset !== void 0) {
    params.set("offset", String(offset));
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/getUpdates?${params.toString()}`, {
    signal: AbortSignal.timeout(1e4)
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(json.description || "Telegram getUpdates failed");
  }
  return json.result || [];
}
async function getTelegramFileStreamUrl(token, fileId) {
  const res = await fetch(
    `${TELEGRAM_API_BASE}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(8e3) }
  );
  const json = await res.json();
  if (!json.ok || !json.result?.file_path) return null;
  return `${TELEGRAM_API_BASE}/file/bot${token}/${json.result.file_path}`;
}
async function sendTelegramMessage(token, chatId, payload) {
  try {
    const { messageType, text, mediaUrl, fileName, localFilePath, fileBase64 } = payload;
    if (messageType === "text") {
      const res2 = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: text || ""
        }),
        signal: AbortSignal.timeout(1e4)
      });
      const json2 = await res2.json();
      if (!json2.ok) {
        return { ok: false, error: json2.description || "Telegram sendMessage failed." };
      }
      return {
        ok: true,
        platformMessageId: json2.result ? String(json2.result.message_id) : void 0
      };
    }
    const endpoint = messageType === "image" ? "sendPhoto" : messageType === "audio" ? "sendAudio" : "sendDocument";
    const fieldName = messageType === "image" ? "photo" : messageType === "audio" ? "audio" : "document";
    if (localFilePath && fs3.existsSync(localFilePath) || fileBase64) {
      const fileBuffer = localFilePath && fs3.existsSync(localFilePath) ? fs3.readFileSync(localFilePath) : Buffer.from(fileBase64, "base64");
      const blob = new Blob([fileBuffer]);
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append(fieldName, blob, fileName || (localFilePath ? path3.basename(localFilePath) : "attachment"));
      if (text) form.append("caption", text);
      const res2 = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${endpoint}`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(2e4)
      });
      const json2 = await res2.json();
      if (!json2.ok) {
        return { ok: false, error: json2.description || `Telegram ${endpoint} failed.` };
      }
      return {
        ok: true,
        platformMessageId: json2.result ? String(json2.result.message_id) : void 0
      };
    }
    if (!mediaUrl || !isSafeMediaUrl(mediaUrl)) {
      return { ok: false, error: "Valid public HTTPS media URL or uploaded file is required." };
    }
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        [fieldName]: mediaUrl,
        ...text ? { caption: text } : {}
      }),
      signal: AbortSignal.timeout(15e3)
    });
    const json = await res.json();
    if (!json.ok) {
      return { ok: false, error: json.description || `Telegram ${endpoint} failed.` };
    }
    return {
      ok: true,
      platformMessageId: json.result ? String(json.result.message_id) : void 0
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Telegram send failed."
    };
  }
}
async function testViberBot(token) {
  try {
    const res = await fetch(`${VIBER_API_BASE}/get_account_info`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Auth-Token": token
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(8e3)
    });
    const json = await res.json();
    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber API error (status ${json.status})`
      };
    }
    return {
      ok: true,
      platformId: json.id || "",
      username: json.uri ? `@${json.uri}` : json.name || "",
      displayName: json.name || "Viber Bot",
      subscribersCount: json.subscribers_count ?? 0,
      webhookUrl: json.webhook || ""
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to reach Viber Bot API."
    };
  }
}
async function setViberWebhook(token, webhookUrl) {
  try {
    const res = await fetch(`${VIBER_API_BASE}/set_webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Auth-Token": token
      },
      body: JSON.stringify({
        url: webhookUrl,
        event_types: [
          "delivered",
          "seen",
          "failed",
          "subscribed",
          "unsubscribed",
          "conversation_started"
        ],
        send_name: true,
        send_photo: true
      }),
      signal: AbortSignal.timeout(1e4)
    });
    const json = await res.json();
    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber set_webhook failed (status ${json.status})`
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Network error setting Viber webhook."
    };
  }
}
async function removeViberWebhook(token) {
  return setViberWebhook(token, "");
}
async function sendViberMessage(token, receiverId, payload) {
  try {
    const sender = { name: (payload.senderName || "FOREVER BOT").slice(0, 28) };
    let body;
    if (payload.messageType === "text") {
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: "text",
        text: payload.text || ""
      };
    } else if (payload.messageType === "image") {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return { ok: false, error: "Publicly accessible HTTPS image URL is required for Viber." };
      }
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: "picture",
        text: payload.text || "",
        media: payload.mediaUrl
      };
    } else {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return { ok: false, error: "Publicly accessible HTTPS media URL is required for Viber." };
      }
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: "file",
        media: payload.mediaUrl,
        size: payload.fileSize || 102400,
        file_name: payload.fileName || (payload.messageType === "audio" ? "audio.mp3" : "attachment")
      };
    }
    const res = await fetch(`${VIBER_API_BASE}/send_message`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Auth-Token": token
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1e4)
    });
    const json = await res.json();
    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber send_message failed (status ${json.status})`
      };
    }
    return {
      ok: true,
      platformMessageId: json.message_token ? String(json.message_token) : void 0
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Viber send_message failed."
    };
  }
}
function verifyViberSignature(rawBody, signatureHeader, token) {
  if (!signatureHeader) return false;
  const expected = crypto4.createHmac("sha256", token).update(rawBody).digest("hex");
  try {
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signatureHeader.trim(), "utf8");
    if (a.length !== b.length) return false;
    return crypto4.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
function classifyTechnicalError(rawError) {
  const lower = rawError.toLowerCase();
  if (lower.includes("unauthorized") || lower.includes("notfound") || lower.includes("invalid") || lower.includes("token") || lower.includes("401") || lower.includes("bad auth")) {
    return "invalid_token";
  }
  if (lower.includes("forbidden") || lower.includes("permission") || lower.includes("403") || lower.includes("rights")) {
    return "permission_error";
  }
  if (lower.includes("webhook") || lower.includes("ssl") || lower.includes("certificate") || lower.includes("302")) {
    return "webhook_error";
  }
  return "api_error";
}
async function runBotTechnicalHealthCheck(bot, plainToken, baseUrl) {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (bot.status === "disconnected") {
    return {
      botId: bot.id,
      healthStatus: "disconnected",
      lastCheckedAt: checkedAt,
      errorDetails: "Bot is currently switched off / disconnected by owner."
    };
  }
  if (!plainToken || plainToken.trim().length < 10) {
    return {
      botId: bot.id,
      healthStatus: "invalid_token",
      lastCheckedAt: checkedAt,
      errorDetails: "Encrypted API token missing or malformed."
    };
  }
  if (bot.platform === "facebook") {
    const fbRes = await runFacebookPageTechnicalHealthCheck(bot, plainToken);
    return {
      botId: bot.id,
      healthStatus: fbRes.healthStatus,
      lastCheckedAt: checkedAt,
      errorDetails: maskSensitiveText(fbRes.errorDetails),
      webhookUrl: bot.webhookUrl || ""
    };
  }
  if (bot.platform === "telegram") {
    const res = await testTelegramBot(plainToken);
    if (!res.ok) {
      const errText = maskSensitiveText(res.error || "Telegram API check failed.");
      return {
        botId: bot.id,
        healthStatus: classifyTechnicalError(errText),
        lastCheckedAt: checkedAt,
        errorDetails: errText
      };
    }
    if (bot.syncMode === "webhook" && (!res.webhookUrl || res.lastTelegramWebhookError)) {
      const detail = res.lastTelegramWebhookError ? maskSensitiveText(res.lastTelegramWebhookError) : "Webhook mode is selected, but no active webhook URL is registered on Telegram.";
      return {
        botId: bot.id,
        healthStatus: "webhook_error",
        lastCheckedAt: checkedAt,
        errorDetails: detail,
        webhookUrl: res.webhookUrl || "",
        pendingUpdateCount: res.pendingUpdateCount || 0
      };
    }
    return {
      botId: bot.id,
      healthStatus: "connected",
      lastCheckedAt: checkedAt,
      errorDetails: bot.syncMode === "polling" ? "Telegram Bot API verified (Live Polling mode healthy)." : "Telegram Bot API and webhook verified healthy.",
      webhookUrl: res.webhookUrl || "",
      pendingUpdateCount: res.pendingUpdateCount || 0
    };
  }
  const vRes = await testViberBot(plainToken);
  if (!vRes.ok) {
    const errText = maskSensitiveText(vRes.error || "Viber API check failed.");
    return {
      botId: bot.id,
      healthStatus: classifyTechnicalError(errText),
      lastCheckedAt: checkedAt,
      errorDetails: errText
    };
  }
  if (!vRes.webhookUrl) {
    return {
      botId: bot.id,
      healthStatus: "webhook_error",
      lastCheckedAt: checkedAt,
      errorDetails: "Viber API token is valid, but no webhook URL is currently registered.",
      webhookUrl: ""
    };
  }
  if (baseUrl && vRes.webhookUrl.startsWith(baseUrl)) {
    const reach = await diagnoseWebhookReachability(baseUrl);
    if (!reach.reachable) {
      return {
        botId: bot.id,
        healthStatus: "webhook_error",
        lastCheckedAt: checkedAt,
        errorDetails: maskSensitiveText(reach.reason || "Webhook host unreachable from public internet."),
        webhookUrl: vRes.webhookUrl
      };
    }
  }
  return {
    botId: bot.id,
    healthStatus: "connected",
    lastCheckedAt: checkedAt,
    errorDetails: "Viber Bot API and webhook connection verified healthy.",
    webhookUrl: vRes.webhookUrl
  };
}

// src/server/flowEngine.ts
var MAX_FLOW_STEPS = 25;
function matchesKeyword(text, keyword, mode) {
  const haystack = text.trim().toLowerCase();
  const needle = keyword.trim().toLowerCase();
  if (!needle) return true;
  if (mode === "exact") return haystack === needle;
  if (mode === "starts_with") return haystack.startsWith(needle);
  return haystack.includes(needle);
}
function evaluateCondition(node, ctx) {
  const fieldVal = node.config.conditionField === "platform" ? ctx.bot.platform : ctx.incomingText;
  const target = (node.config.conditionValue || "").toLowerCase();
  const actual = (fieldVal || "").toLowerCase();
  const op = node.config.conditionOperator || "contains";
  if (op === "equals") return actual === target;
  if (op === "not_equals") return actual !== target;
  return actual.includes(target);
}
async function executeFlow(flow, ctx) {
  const steps = [];
  if (!flow.nodes || flow.nodes.length === 0) {
    return { executed: false, steps };
  }
  const keywordNodes = flow.nodes.filter((n) => n.type === "keyword_trigger");
  let entryNode;
  if (keywordNodes.length > 0) {
    entryNode = keywordNodes.find(
      (n) => matchesKeyword(
        ctx.incomingText,
        n.config.keyword || "",
        n.config.matchMode || "contains"
      )
    );
    if (!entryNode) {
      return { executed: false, steps };
    }
  } else {
    entryNode = flow.nodes.find((n) => n.type === "start") || flow.nodes[0];
  }
  const visited = /* @__PURE__ */ new Set();
  let current = entryNode;
  let stepCount = 0;
  while (current && stepCount < MAX_FLOW_STEPS) {
    if (visited.has(current.id)) {
      steps.push({
        nodeId: current.id,
        nodeType: current.type,
        label: current.label,
        status: "skipped",
        detail: "Cycle prevented by loop guard"
      });
      break;
    }
    visited.add(current.id);
    stepCount++;
    let branchChoice = "default";
    if (current.type === "start") {
      steps.push({ nodeId: current.id, nodeType: current.type, label: current.label, status: "executed" });
    } else if (current.type === "keyword_trigger") {
      const matched = matchesKeyword(
        ctx.incomingText,
        current.config.keyword || "",
        current.config.matchMode || "contains"
      );
      if (!matched) {
        steps.push({
          nodeId: current.id,
          nodeType: current.type,
          label: current.label,
          status: "skipped",
          detail: "Keyword did not match"
        });
        break;
      }
      steps.push({
        nodeId: current.id,
        nodeType: current.type,
        label: current.label,
        status: "executed",
        detail: `Matched "${current.config.keyword || "*"}"`
      });
    } else if (current.type === "delay") {
      const sec = Math.min(Math.max(Number(current.config.delaySeconds || 1), 0), 15);
      if (!ctx.dryRun && sec > 0) {
        await new Promise((r) => setTimeout(r, sec * 1e3));
      }
      steps.push({
        nodeId: current.id,
        nodeType: current.type,
        label: current.label,
        status: "executed",
        detail: ctx.dryRun ? `Simulated ${sec}s delay` : `Waited ${sec}s`
      });
    } else if (current.type === "condition") {
      const result = evaluateCondition(current, ctx);
      branchChoice = result ? "true" : "false";
      steps.push({
        nodeId: current.id,
        nodeType: current.type,
        label: current.label,
        status: "executed",
        detail: `Evaluated -> ${branchChoice.toUpperCase()}`
      });
    } else if (current.type === "customer_reply") {
      steps.push({
        nodeId: current.id,
        nodeType: current.type,
        label: current.label,
        status: "executed",
        detail: `Captured customer input: "${ctx.incomingText.slice(0, 40)}"`
      });
    } else if (current.type === "send_message" || current.type === "send_image" || current.type === "send_audio") {
      const messageType = current.type === "send_image" ? "image" : current.type === "send_audio" ? "audio" : "text";
      const text = current.config.text || "";
      const mediaUrl = current.config.mediaUrl || "";
      if (ctx.dryRun) {
        steps.push({
          nodeId: current.id,
          nodeType: current.type,
          label: current.label,
          status: "executed",
          detail: `Dry run (${messageType}): ${text || mediaUrl}`
        });
      } else {
        const res = ctx.bot.platform === "telegram" ? await sendTelegramMessage(ctx.plainToken, ctx.platformUserId, {
          messageType,
          text,
          mediaUrl
        }) : ctx.bot.platform === "facebook" ? await sendFacebookMessage(ctx.bot.botPlatformId || "", ctx.plainToken, ctx.platformUserId, {
          messageType,
          text,
          mediaUrl
        }) : await sendViberMessage(ctx.plainToken, ctx.platformUserId, {
          messageType,
          text,
          mediaUrl,
          senderName: ctx.bot.name
        });
        ctx.onOutgoingMessage?.({
          messageType,
          text,
          mediaUrl,
          platformMessageId: res.platformMessageId,
          status: res.ok ? "sent" : "failed",
          errorMessage: res.error
        });
        steps.push({
          nodeId: current.id,
          nodeType: current.type,
          label: current.label,
          status: res.ok ? "executed" : "failed",
          detail: res.ok ? `Sent ${messageType} reply` : res.error
        });
      }
    } else if (current.type === "end") {
      steps.push({ nodeId: current.id, nodeType: current.type, label: current.label, status: "executed" });
      break;
    }
    const outgoingEdges = flow.edges.filter((e) => e.sourceId === current?.id);
    const chosenEdge = outgoingEdges.find((e) => (e.branch || "default") === branchChoice) || outgoingEdges[0];
    if (!chosenEdge) break;
    current = flow.nodes.find((n) => n.id === chosenEdge.targetId);
  }
  return { executed: steps.length > 0, steps };
}

// src/server/emailAuthRoutes.ts
init_firebaseConfig();
import crypto5 from "crypto";
import fs4 from "fs";
import os2 from "os";
import path4 from "path";
import nodemailer from "nodemailer";
var OTP_TTL_MS = 10 * 60 * 1e3;
var RESEND_COOLDOWN_MS = 60 * 1e3;
var MAX_OTP_ATTEMPTS = 5;
var IS_SERVERLESS2 = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
var OTP_STORE_PATH = IS_SERVERLESS2 ? path4.join(os2.tmpdir(), "foreverbot-email-otp.json") : path4.resolve(process.cwd(), ".data", "email-otp-store.json");
var otpMemoryStore = /* @__PURE__ */ new Map();
var otpStoreLoaded = false;
function loadOtpStore() {
  if (otpStoreLoaded) return;
  otpStoreLoaded = true;
  try {
    if (!fs4.existsSync(OTP_STORE_PATH)) return;
    const raw = fs4.readFileSync(OTP_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const now = Date.now();
    for (const [k, rec] of Object.entries(parsed)) {
      if (rec && rec.expiresAtMs > now) {
        otpMemoryStore.set(k, rec);
      }
    }
  } catch {
  }
}
function saveOtpStore() {
  const now = Date.now();
  const obj = {};
  for (const [k, rec] of otpMemoryStore.entries()) {
    if (rec.expiresAtMs > now) {
      obj[k] = rec;
    } else {
      otpMemoryStore.delete(k);
    }
  }
  try {
    const dir = path4.dirname(OTP_STORE_PATH);
    if (!fs4.existsSync(dir)) {
      fs4.mkdirSync(dir, { recursive: true });
    }
    fs4.writeFileSync(OTP_STORE_PATH, JSON.stringify(obj, null, 2), { mode: 384 });
  } catch {
  }
}
function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase();
}
function isValidEmail(email) {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}
function hashOtpCode(salt, code) {
  return crypto5.createHash("sha256").update(`${salt}:${code}`).digest("hex");
}
function verifyOtpHash(rec, candidateCode) {
  const candidateHash = hashOtpCode(rec.salt, candidateCode);
  const a = Buffer.from(rec.codeHash, "hex");
  const b = Buffer.from(candidateHash, "hex");
  if (a.length !== b.length) return false;
  return crypto5.timingSafeEqual(a, b);
}
async function getAdminAuthInstance() {
  const [{ cert, getApp: getApp2, getApps, initializeApp }, { getAuth }] = await Promise.all([
    import("firebase-admin/app"),
    import("firebase-admin/auth")
  ]);
  if (!getApps().length) {
    const firebaseConfig2 = getServerFirebaseConfig();
    const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (saJson) {
      const parsed = JSON.parse(saJson);
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || firebaseConfig2.projectId
      });
    } else {
      initializeApp({ projectId: firebaseConfig2.projectId });
    }
  }
  return getAuth(getApp2());
}
function isAdminIamOrInitError(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return code === "auth/internal-error" || code === "app/invalid-credential" || msg.includes("permission") || msg.includes("credential") || msg.includes("insufficient") || msg.includes("forbidden") || msg.includes("access token");
}
async function lookupEmailAccount(email) {
  try {
    const adminAuth = await getAdminAuthInstance();
    const userRecord = await adminAuth.getUserByEmail(email);
    return {
      exists: true,
      uid: userRecord.uid,
      emailVerified: userRecord.emailVerified,
      providers: userRecord.providerData.map((p) => p.providerId),
      adminAvailable: true
    };
  } catch (err) {
    const code = String(err?.code || "");
    if (code === "auth/user-not-found") {
      return {
        exists: false,
        providers: [],
        adminAvailable: true
      };
    }
    if (!isAdminIamOrInitError(err)) {
      throw err;
    }
  }
  const { apiKey } = getServerFirebaseConfig();
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identifier: email,
        continueUri: "https://gen-lang-client-0250089335.web.app"
      })
    }
  );
  if (!res.ok) {
    return { exists: false, providers: [], adminAvailable: false };
  }
  const data = await res.json();
  return {
    exists: Boolean(data.registered),
    providers: Array.isArray(data.signinMethods) ? data.signinMethods : [],
    adminAvailable: false
  };
}
function stripEnvQuotes(raw) {
  return String(raw || "").trim().replace(/^["']|["']$/g, "").trim();
}
function getSmtpConfig() {
  const user = stripEnvQuotes(process.env.SMTP_USER);
  let pass = stripEnvQuotes(process.env.SMTP_PASS);
  const rawHost = stripEnvQuotes(process.env.SMTP_HOST);
  const isGmailUser = user.toLowerCase().endsWith("@gmail.com");
  const host = rawHost || (isGmailUser ? "smtp.gmail.com" : "");
  if (!host || !user || !pass) {
    return null;
  }
  if (host.toLowerCase() === "smtp.gmail.com") {
    pass = pass.replace(/\s+/g, "");
  }
  const rawPort = Number(stripEnvQuotes(process.env.SMTP_PORT) || (host === "smtp.gmail.com" ? 465 : 587));
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 587;
  const secureEnv = stripEnvQuotes(process.env.SMTP_SECURE).toLowerCase();
  const secure = secureEnv === "true" ? true : secureEnv === "false" ? false : port === 465;
  const from = stripEnvQuotes(process.env.SMTP_FROM) || `ForeverBot <${user}>`;
  return { host, port, secure, user, pass, from };
}
async function sendOtpEmail(toEmail, otpCode, purpose) {
  const smtp = getSmtpConfig();
  if (!smtp) {
    const err = new Error("SMTP email service is not configured on the server.");
    err.code = "SMTP_NOT_CONFIGURED";
    throw err;
  }
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass
    }
  });
  const actionTitle = purpose === "register" ? "Verify Your Email to Complete Registration" : "Verify Your ForeverBot Account Email";
  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #0B0608; color: #FAF7F2; border: 1px solid #D4AF37; border-radius: 16px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #991B1B, #B45309); padding: 20px 24px;">
        <h1 style="margin: 0; font-size: 18px; color: #FFFFFF; letter-spacing: 0.5px;">FOREVER BOT</h1>
        <p style="margin: 4px 0 0; font-size: 12px; color: #FDE68A;">${actionTitle}</p>
      </div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.6; color: #E5D5CF;">
          Use the 6-digit verification code below to verify your email address:
        </p>
        <div style="background: #140A0D; border: 1px solid rgba(212, 175, 55, 0.45); border-radius: 12px; padding: 18px; text-align: center; margin: 16px 0;">
          <span style="font-family: monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #FDE68A;">
            ${otpCode}
          </span>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #C7B7B2;">
          This verification code expires in <strong>10 minutes</strong>.
        </p>
        <p style="margin: 0; font-size: 12px; color: #9C8B86;">
          If you did not request this code, you can safely ignore this email.
        </p>
      </div>
    </div>
  `;
  const text = `FOREVER BOT - ${actionTitle}

Your verification code: ${otpCode}

This code expires in 10 minutes. If you did not request this, please ignore this email.`;
  await transporter.sendMail({
    from: smtp.from,
    to: toEmail,
    subject: `${otpCode} is your ForeverBot verification code`,
    text,
    html
  });
}
function issueOtpRecord(email, purpose) {
  loadOtpStore();
  const key = `${purpose}:${email}`;
  const now = Date.now();
  const existing = otpMemoryStore.get(key);
  if (existing && existing.resendAfterMs > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resendAfterMs - now) / 1e3));
    const err = new Error(
      `Please wait ${retryAfterSeconds} seconds before requesting another verification code.`
    );
    err.code = "RESEND_COOLDOWN";
    err.retryAfterSeconds = retryAfterSeconds;
    throw err;
  }
  const otpCode = crypto5.randomInt(1e5, 1e6).toString();
  const salt = crypto5.randomBytes(16).toString("hex");
  const record = {
    key,
    email,
    purpose,
    salt,
    codeHash: hashOtpCode(salt, otpCode),
    expiresAtMs: now + OTP_TTL_MS,
    resendAfterMs: now + RESEND_COOLDOWN_MS,
    attempts: 0,
    createdAtMs: now
  };
  otpMemoryStore.set(key, record);
  saveOtpStore();
  return { record, otpCode };
}
function validateAndConsumeOtp(email, purpose, rawCode, consumeImmediately = false) {
  loadOtpStore();
  const key = `${purpose}:${email}`;
  const rec = otpMemoryStore.get(key);
  const cleanCode = rawCode.replace(/\s+/g, "").trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_OTP_FORMAT",
      error: "Please enter a valid 6-digit verification code."
    };
  }
  if (!rec) {
    return {
      ok: false,
      status: 400,
      code: "OTP_NOT_FOUND",
      error: "No active verification code found. Please request a new code."
    };
  }
  if (Date.now() > rec.expiresAtMs) {
    otpMemoryStore.delete(key);
    saveOtpStore();
    return {
      ok: false,
      status: 410,
      code: "OTP_EXPIRED",
      error: "Verification code has expired. Please request a new code."
    };
  }
  if (rec.attempts >= MAX_OTP_ATTEMPTS) {
    otpMemoryStore.delete(key);
    saveOtpStore();
    return {
      ok: false,
      status: 429,
      code: "OTP_TOO_MANY_ATTEMPTS",
      error: "Too many invalid code attempts. Please request a new verification code."
    };
  }
  if (!verifyOtpHash(rec, cleanCode)) {
    rec.attempts += 1;
    saveOtpStore();
    return {
      ok: false,
      status: 400,
      code: "INVALID_OTP",
      error: `Incorrect verification code. ${Math.max(0, MAX_OTP_ATTEMPTS - rec.attempts)} attempt(s) remaining.`
    };
  }
  if (consumeImmediately) {
    otpMemoryStore.delete(key);
    saveOtpStore();
  }
  return { ok: true, key };
}
function mountEmailAuthRoutes(app, createRateLimiter2) {
  const authOtpLimiter = createRateLimiter2(20, 15 * 60 * 1e3);
  app.post("/api/auth/register/send-code", authOtpLimiter, async (req, res) => {
    try {
      const body = req.body || {};
      const email = normalizeEmail(body.email);
      const password = String(body.password || "");
      const confirmPassword = String(body.confirmPassword || "");
      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_EMAIL",
          error: "Please enter a valid email address."
        });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({
          ok: false,
          code: "WEAK_PASSWORD",
          error: "Password must be at least 6 characters long."
        });
        return;
      }
      if (password !== confirmPassword) {
        res.status(400).json({
          ok: false,
          code: "PASSWORD_MISMATCH",
          error: "Password and Confirm Password do not match."
        });
        return;
      }
      const account = await lookupEmailAccount(email);
      if (account.exists) {
        const hasGoogle = account.providers.includes("google.com");
        res.status(409).json({
          ok: false,
          code: hasGoogle ? "EMAIL_EXISTS_GOOGLE" : "EMAIL_ALREADY_EXISTS",
          providers: account.providers,
          error: hasGoogle ? 'An account with this email already uses Google Sign-In. Click "Continue with Google" to log in.' : "An account with this email already exists. Please sign in instead."
        });
        return;
      }
      if (!getSmtpConfig()) {
        res.status(503).json({
          ok: false,
          code: "SMTP_NOT_CONFIGURED",
          error: "Email delivery service (SMTP) is not configured on this server yet. Contact the administrator or continue with Google Sign-In."
        });
        return;
      }
      const { record, otpCode } = issueOtpRecord(email, "register");
      try {
        await sendOtpEmail(email, otpCode, "register");
      } catch (mailErr) {
        otpMemoryStore.delete(record.key);
        saveOtpStore();
        res.status(502).json({
          ok: false,
          code: "SMTP_SEND_FAILED",
          error: mailErr instanceof Error ? `Failed to send verification email: ${mailErr.message}` : "Failed to deliver verification email."
        });
        return;
      }
      res.json({
        ok: true,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1e3),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1e3)
      });
    } catch (error) {
      const errCode = String(error?.code || "");
      if (errCode === "RESEND_COOLDOWN") {
        res.status(429).json({
          ok: false,
          code: "RESEND_COOLDOWN",
          retryAfterSeconds: error.retryAfterSeconds || 60,
          error: error.message
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: "AUTH_SEND_CODE_ERROR",
        error: error instanceof Error ? error.message : "Unable to send verification code."
      });
    }
  });
  app.post("/api/auth/register/verify-code", authOtpLimiter, async (req, res) => {
    try {
      const body = req.body || {};
      const email = normalizeEmail(body.email);
      const code = String(body.code || "");
      const password = String(body.password || "");
      const displayName = String(body.displayName || "").trim().slice(0, 120);
      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_EMAIL",
          error: "Invalid email address."
        });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({
          ok: false,
          code: "WEAK_PASSWORD",
          error: "Password must be at least 6 characters long."
        });
        return;
      }
      const check = validateAndConsumeOtp(email, "register", code, false);
      if (check.ok === false) {
        res.status(check.status).json({
          ok: false,
          code: check.code,
          error: check.error
        });
        return;
      }
      try {
        const adminAuth = await getAdminAuthInstance();
        const created = await adminAuth.createUser({
          email,
          password,
          displayName: displayName || email.split("@")[0] || "User",
          emailVerified: true
        });
        otpMemoryStore.delete(check.key);
        saveOtpStore();
        let customToken = "";
        try {
          customToken = await adminAuth.createCustomToken(created.uid);
        } catch {
        }
        res.json({
          ok: true,
          uid: created.uid,
          email: created.email,
          customToken: customToken || void 0,
          needsPasswordSignIn: !customToken
        });
      } catch (adminErr) {
        const errCode = String(adminErr?.code || "");
        if (errCode === "auth/email-already-exists") {
          otpMemoryStore.delete(check.key);
          saveOtpStore();
          res.status(409).json({
            ok: false,
            code: "EMAIL_ALREADY_EXISTS",
            error: "An account with this email already exists. Please sign in instead."
          });
          return;
        }
        if (errCode === "auth/invalid-password") {
          res.status(400).json({
            ok: false,
            code: "WEAK_PASSWORD",
            error: "Password is invalid or too weak (minimum 6 characters)."
          });
          return;
        }
        if (isAdminIamOrInitError(adminErr)) {
          res.status(503).json({
            ok: false,
            code: "FIREBASE_ADMIN_IAM_REQUIRED",
            error: "Server Firebase Admin Auth permissions are not enabled yet (roles/firebaseauth.admin or FIREBASE_SERVICE_ACCOUNT_JSON required)."
          });
          return;
        }
        throw adminErr;
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        code: "REGISTER_VERIFY_FAILED",
        error: error instanceof Error ? error.message : "Unable to complete account registration."
      });
    }
  });
  app.post("/api/auth/verification/send-code", authOtpLimiter, async (req, res) => {
    try {
      const email = normalizeEmail(req.body?.email);
      if (!isValidEmail(email)) {
        res.status(400).json({
          ok: false,
          code: "INVALID_EMAIL",
          error: "Please enter a valid email address."
        });
        return;
      }
      const account = await lookupEmailAccount(email);
      if (!account.exists) {
        res.status(404).json({
          ok: false,
          code: "USER_NOT_FOUND",
          error: "No account found with this email address."
        });
        return;
      }
      if (account.emailVerified) {
        res.status(400).json({
          ok: false,
          code: "ALREADY_VERIFIED",
          error: "This email address is already verified. You can sign in now."
        });
        return;
      }
      if (!getSmtpConfig()) {
        res.status(503).json({
          ok: false,
          code: "SMTP_NOT_CONFIGURED",
          error: "Email delivery service (SMTP) is not configured on this server yet."
        });
        return;
      }
      const { record, otpCode } = issueOtpRecord(email, "verify_existing");
      try {
        await sendOtpEmail(email, otpCode, "verify_existing");
      } catch (mailErr) {
        otpMemoryStore.delete(record.key);
        saveOtpStore();
        res.status(502).json({
          ok: false,
          code: "SMTP_SEND_FAILED",
          error: mailErr instanceof Error ? `Failed to send verification email: ${mailErr.message}` : "Failed to deliver verification email."
        });
        return;
      }
      res.json({
        ok: true,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1e3),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1e3)
      });
    } catch (error) {
      const errCode = String(error?.code || "");
      if (errCode === "RESEND_COOLDOWN") {
        res.status(429).json({
          ok: false,
          code: "RESEND_COOLDOWN",
          retryAfterSeconds: error.retryAfterSeconds || 60,
          error: error.message
        });
        return;
      }
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Unable to send verification code."
      });
    }
  });
  app.post("/api/auth/verification/verify-code", authOtpLimiter, async (req, res) => {
    try {
      const body = req.body || {};
      const email = normalizeEmail(body.email);
      const code = String(body.code || "");
      if (!isValidEmail(email)) {
        res.status(400).json({ ok: false, code: "INVALID_EMAIL", error: "Invalid email address." });
        return;
      }
      const check = validateAndConsumeOtp(email, "verify_existing", code, false);
      if (check.ok === false) {
        res.status(check.status).json({
          ok: false,
          code: check.code,
          error: check.error
        });
        return;
      }
      try {
        const adminAuth = await getAdminAuthInstance();
        const userRecord = await adminAuth.getUserByEmail(email);
        await adminAuth.updateUser(userRecord.uid, { emailVerified: true });
        otpMemoryStore.delete(check.key);
        saveOtpStore();
        res.json({ ok: true });
      } catch (adminErr) {
        if (isAdminIamOrInitError(adminErr)) {
          res.status(503).json({
            ok: false,
            code: "FIREBASE_ADMIN_IAM_REQUIRED",
            error: "Server Firebase Admin Auth permissions are not enabled yet (roles/firebaseauth.admin or FIREBASE_SERVICE_ACCOUNT_JSON required)."
          });
          return;
        }
        throw adminErr;
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Verification failed."
      });
    }
  });
}

// src/server/pushNotifier.ts
import fs5 from "fs";
init_firebaseConfig();

// src/server/firestoreRest.ts
init_firebaseConfig();
var firebaseConfig = getServerFirebaseConfig();
var BASE_DOC_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
var REST_BASE = `https://firestore.googleapis.com/v1/${BASE_DOC_ROOT}`;
var API_KEY = firebaseConfig.apiKey;
function toFsValue(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== void 0) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function fromFsValue(val) {
  if (!val) return void 0;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return val.booleanValue;
  if ("nullValue" in val) return null;
  if ("timestampValue" in val) return val.timestampValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values || []).map((v) => fromFsValue(v));
  }
  if ("mapValue" in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return void 0;
}
function parseFsDoc(docJson) {
  const out = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out;
}
function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}
function buildHeaders(authHeader, jsonBody = true) {
  const headers = {};
  if (jsonBody) headers["Content-Type"] = "application/json";
  if (authHeader && authHeader.startsWith("Bearer ")) {
    headers.Authorization = authHeader;
  }
  return headers;
}
async function commitWrites(writes, authHeader) {
  try {
    const res = await fetch(`${REST_BASE}:commit?key=${encodeURIComponent(API_KEY)}`, {
      method: "POST",
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({ writes })
    });
    if (!res.ok) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
async function fetchAdminDocExists(uid, authHeader) {
  try {
    const safeId = uid.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return false;
    const res = await fetch(
      `${REST_BASE}/admins/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    return res.ok;
  } catch {
    return false;
  }
}
async function fetchUserProfileFromFirestore(uid, authHeader) {
  try {
    const safeId = uid.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/users/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function fetchBotFromFirestore(botId, authHeader) {
  try {
    const safeId = botId.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/bots/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function fetchUserBotsFromFirestore(ownerUid, authHeader) {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: "POST",
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "bots" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "ownerUid" },
              op: "EQUAL",
              value: { stringValue: ownerUid }
            }
          }
        }
      })
    });
    if (!res.ok) return [];
    const rows = await res.json();
    const out = [];
    for (const row of rows) {
      if (row.document?.fields) {
        out.push(parseFsDoc(row.document));
      }
    }
    return out;
  } catch {
    return [];
  }
}
async function fetchActiveFlowsFromFirestore(ownerUid, authHeader) {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: "POST",
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "flows" }],
          where: {
            compositeFilter: {
              op: "AND",
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: "ownerUid" },
                    op: "EQUAL",
                    value: { stringValue: ownerUid }
                  }
                },
                {
                  fieldFilter: {
                    field: { fieldPath: "isActive" },
                    op: "EQUAL",
                    value: { booleanValue: true }
                  }
                }
              ]
            }
          }
        }
      })
    });
    if (!res.ok) return [];
    const rows = await res.json();
    const flows = [];
    for (const row of rows) {
      if (row.document?.fields) {
        flows.push(parseFsDoc(row.document));
      }
    }
    return flows;
  } catch {
    return [];
  }
}
async function persistIncomingMessageToFirestore(params) {
  if (!params.authHeader) {
    return false;
  }
  try {
    const custRes = await fetch(
      `${REST_BASE}/customers/${encodeURIComponent(params.customerId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(params.authHeader, false) }
    );
    const customerExists = custRes.ok;
    let currentUnread = 0;
    if (customerExists) {
      const existingJson = await custRes.json();
      const parsed = parseFsDoc(existingJson);
      currentUnread = Number(parsed.unreadCount || 0);
    }
    const custPath = `${BASE_DOC_ROOT}/customers/${params.customerId}`;
    const msgPath = `${BASE_DOC_ROOT}/messages/${params.messageId}`;
    const customerWrite = customerExists ? {
      update: {
        name: custPath,
        fields: toFsFields({
          platformName: params.platformName.slice(0, 160),
          avatarUrl: params.avatarUrl.slice(0, 1024),
          username: params.username.slice(0, 128),
          isSubscribed: true,
          lastMessageText: params.text.slice(0, 1900),
          lastMessageAt: params.timestampIso.slice(0, 64),
          ...params.isCustomerInitiated !== false ? { lastIncomingAt: params.timestampIso.slice(0, 64) } : {},
          unreadCount: Math.min(currentUnread + 1, 1e5)
        })
      },
      updateMask: {
        fieldPaths: [
          "platformName",
          "avatarUrl",
          "username",
          "isSubscribed",
          "lastMessageText",
          "lastMessageAt",
          ...params.isCustomerInitiated !== false ? ["lastIncomingAt"] : [],
          "unreadCount",
          "updatedAt"
        ]
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    } : {
      update: {
        name: custPath,
        fields: toFsFields({
          id: params.customerId,
          ownerUid: params.ownerUid,
          botId: params.botId,
          platform: params.platform,
          platformUserId: params.platformUserId.slice(0, 256),
          platformName: params.platformName.slice(0, 160),
          displayName: params.platformName.slice(0, 160),
          avatarUrl: params.avatarUrl.slice(0, 1024),
          username: params.username.slice(0, 128),
          isSubscribed: true,
          lastMessageText: params.text.slice(0, 1900),
          lastMessageAt: params.timestampIso.slice(0, 64),
          ...params.isCustomerInitiated !== false ? { lastIncomingAt: params.timestampIso.slice(0, 64) } : {},
          unreadCount: 1,
          firstContactAt: params.timestampIso.slice(0, 64)
        })
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
        { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
      ]
    };
    const messageWrite = {
      update: {
        name: msgPath,
        fields: toFsFields({
          id: params.messageId,
          ownerUid: params.ownerUid,
          customerId: params.customerId,
          botId: params.botId,
          platform: params.platform,
          platformUserId: params.platformUserId.slice(0, 256),
          platformMessageId: params.platformMessageId.slice(0, 256),
          direction: "incoming",
          senderType: "customer",
          messageType: params.messageType,
          text: params.text.slice(0, 4e3),
          mediaUrl: params.mediaUrl.slice(0, 1024),
          fileName: params.fileName.slice(0, 256),
          status: "received",
          errorMessage: "",
          timestampIso: params.timestampIso.slice(0, 64)
        })
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
    };
    return await commitWrites([customerWrite, messageWrite], params.authHeader);
  } catch {
    return false;
  }
}
async function persistOutgoingMessageToFirestore(params) {
  if (!params.authHeader) return false;
  const msgPath = `${BASE_DOC_ROOT}/messages/${params.messageId}`;
  return commitWrites(
    [
      {
        update: {
          name: msgPath,
          fields: toFsFields({
            id: params.messageId,
            ownerUid: params.ownerUid,
            customerId: params.customerId,
            botId: params.botId,
            platform: params.platform,
            platformUserId: params.platformUserId.slice(0, 256),
            platformMessageId: params.platformMessageId.slice(0, 256),
            direction: "outgoing",
            senderType: params.senderType,
            messageType: params.messageType,
            text: params.text.slice(0, 4e3),
            mediaUrl: params.mediaUrl.slice(0, 1024),
            fileName: (params.fileName || "").slice(0, 256),
            status: params.status,
            errorMessage: params.errorMessage.slice(0, 1e3),
            timestampIso: params.timestampIso.slice(0, 64)
          })
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    params.authHeader
  );
}
async function persistFlowExecutedToFirestore(flowId, executedAt, authHeader) {
  if (!authHeader) return false;
  const flowPath = `${BASE_DOC_ROOT}/flows/${flowId}`;
  return commitWrites(
    [
      {
        update: {
          name: flowPath,
          fields: toFsFields({
            lastExecutedAt: executedAt.slice(0, 64)
          })
        },
        updateMask: {
          fieldPaths: ["executionCount", "lastExecutedAt", "updatedAt"]
        },
        updateTransforms: [
          { fieldPath: "executionCount", increment: { integerValue: "1" } },
          { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
        ]
      }
    ],
    authHeader
  );
}
async function updateBroadcastProgressInFirestore(params) {
  if (!params.authHeader) return false;
  const bcPath = `${BASE_DOC_ROOT}/broadcasts/${params.broadcastId}`;
  const fields = {
    successCount: params.successCount,
    failedCount: params.failedCount,
    status: params.status
  };
  const fieldPaths = ["successCount", "failedCount", "status", "updatedAt"];
  if (params.completedAt) {
    fields.completedAt = params.completedAt.slice(0, 64);
    fieldPaths.push("completedAt");
  }
  if (Array.isArray(params.deliveryReport)) {
    fields.deliveryReport = params.deliveryReport.slice(0, 100).map((item) => ({
      customerId: String(item.customerId || "").slice(0, 128),
      displayName: String(item.displayName || "").slice(0, 160),
      status: item.status === "sent" ? "sent" : "failed",
      error: String(item.error || "").slice(0, 300)
    }));
    fieldPaths.push("deliveryReport");
  }
  return commitWrites(
    [
      {
        update: {
          name: bcPath,
          fields: toFsFields(fields)
        },
        updateMask: { fieldPaths },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    params.authHeader
  );
}
async function persistErrorLogToFirestore(params) {
  if (!params.authHeader) return false;
  const logId = `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const logPath = `${BASE_DOC_ROOT}/error_logs/${logId}`;
  return commitWrites(
    [
      {
        update: {
          name: logPath,
          fields: toFsFields({
            id: logId,
            ownerUid: params.ownerUid,
            source: params.source,
            botId: (params.botId || "").slice(0, 128),
            severity: params.severity,
            message: params.message.slice(0, 500),
            details: (params.details || "").slice(0, 2e3)
          })
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    params.authHeader
  );
}
async function fetchMaintenanceConfigFromFirestore(authHeader) {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/maintenance?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function saveMaintenanceConfigToFirestore(config, authHeader) {
  if (!authHeader) return false;
  try {
    const docPath = `${BASE_DOC_ROOT}/platform_config/maintenance`;
    const existsRes = await fetch(
      `${REST_BASE}/platform_config/maintenance?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    const exists = existsRes.ok;
    const payload = {
      id: "maintenance",
      enabled: Boolean(config.enabled),
      mainCaption: (config.mainCaption || "System Maintenance in Progress").slice(0, 200),
      subtitle: (config.subtitle || "").slice(0, 300),
      description: (config.description || "").slice(0, 2e3),
      logoUrl: (config.logoUrl || "").slice(0, 1024),
      buttonText: (config.buttonText || "").slice(0, 80),
      buttonLink: (config.buttonLink || "").slice(0, 512),
      buttonColor: (config.buttonColor || "#D4AF37").slice(0, 32),
      buttonAction: config.buttonAction || "reload",
      backgroundColor: (config.backgroundColor || "#0B0608").slice(0, 32),
      backgroundImageUrl: (config.backgroundImageUrl || "").slice(0, 1024),
      textColor: (config.textColor || "#FDFBF7").slice(0, 32),
      viberContact: (config.viberContact || "").slice(0, 256),
      telegramContact: (config.telegramContact || "").slice(0, 256),
      startTime: (config.startTime || "").slice(0, 64),
      expectedEndTime: (config.expectedEndTime || "").slice(0, 64),
      updatedBy: (config.updatedBy || "").slice(0, 254),
      updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    const write = exists ? {
      update: { name: docPath, fields: toFsFields(payload) },
      updateMask: {
        fieldPaths: [
          "enabled",
          "mainCaption",
          "subtitle",
          "description",
          "logoUrl",
          "buttonText",
          "buttonLink",
          "buttonColor",
          "buttonAction",
          "backgroundColor",
          "backgroundImageUrl",
          "textColor",
          "viberContact",
          "telegramContact",
          "startTime",
          "expectedEndTime",
          "updatedBy",
          "updatedAtIso",
          "updatedAt"
        ]
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    } : {
      update: { name: docPath, fields: toFsFields(payload) },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    };
    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}
async function fetchPricingConfigFromFirestore(authHeader) {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/pricing?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function saveMediaAssetToFirestore(asset, authHeader) {
  if (!authHeader) return false;
  const docPath = `${BASE_DOC_ROOT}/media_assets/${asset.id}`;
  return commitWrites(
    [
      {
        update: {
          name: docPath,
          fields: toFsFields({
            id: asset.id,
            ownerUid: asset.ownerUid,
            mimeType: asset.mimeType,
            dataBase64: asset.dataBase64,
            fileName: (asset.fileName || "image").slice(0, 200),
            purpose: asset.purpose
          })
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    authHeader
  );
}
async function fetchMediaAssetFromFirestore(assetId, authHeader) {
  try {
    const safeId = assetId.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/media_assets/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function fetchUserSessionFromFirestore(sessionId, authHeader) {
  try {
    const safeId = sessionId.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/user_sessions/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function saveUserSessionToFirestore(session, authHeader) {
  if (!authHeader) return false;
  try {
    const safeId = session.id.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return false;
    const docPath = `${BASE_DOC_ROOT}/user_sessions/${safeId}`;
    const existing = await fetchUserSessionFromFirestore(safeId, authHeader);
    if (existing?.isRevoked) return false;
    const write = existing ? {
      update: {
        name: docPath,
        fields: toFsFields({
          lastSeenAt: session.lastSeenAt.slice(0, 64),
          displayName: (session.displayName || existing.displayName || "").slice(0, 120),
          userAgent: (session.userAgent || existing.userAgent || "").slice(0, 300)
        })
      },
      updateMask: { fieldPaths: ["lastSeenAt", "displayName", "userAgent", "updatedAt"] },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    } : {
      update: {
        name: docPath,
        fields: toFsFields({
          id: safeId,
          uid: session.uid,
          email: session.email.slice(0, 254),
          displayName: (session.displayName || "").slice(0, 120),
          ipAddress: (session.ipAddress || "").slice(0, 128),
          userAgent: (session.userAgent || "").slice(0, 300),
          isRevoked: false,
          lastSeenAt: session.lastSeenAt.slice(0, 64),
          createdAtIso: session.createdAtIso.slice(0, 64)
        })
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
        { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
      ]
    };
    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}
async function revokeUserSessionInFirestore(sessionId, revokedByEmail, targetUid, authHeader) {
  if (!authHeader) return false;
  const safeId = sessionId.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safeId) return false;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const writes = [
    {
      update: {
        name: `${BASE_DOC_ROOT}/user_sessions/${safeId}`,
        fields: toFsFields({
          isRevoked: true,
          revokedAt: nowIso,
          revokedBy: revokedByEmail.slice(0, 254)
        })
      },
      updateMask: { fieldPaths: ["isRevoked", "revokedAt", "revokedBy", "updatedAt"] },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    }
  ];
  if (targetUid) {
    const safeUid = targetUid.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (safeUid) {
      writes.push({
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            sessionRevokedAfter: nowIso
          })
        },
        updateMask: { fieldPaths: ["sessionRevokedAfter", "updatedAt"] },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      });
    }
  }
  return await commitWrites(writes, authHeader);
}
async function saveSecurityEventToFirestore(evt, authHeader) {
  if (!authHeader) return false;
  const safeId = evt.id.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safeId) return false;
  const docPath = `${BASE_DOC_ROOT}/security_events/${safeId}`;
  return commitWrites(
    [
      {
        update: {
          name: docPath,
          fields: toFsFields({
            id: safeId,
            type: evt.type,
            severity: evt.severity,
            uid: (evt.uid || "").slice(0, 128),
            email: (evt.email || "").slice(0, 254),
            ipAddress: (evt.ipAddress || "").slice(0, 128),
            userAgent: (evt.userAgent || "").slice(0, 300),
            route: (evt.route || "").slice(0, 200),
            message: evt.message.slice(0, 512),
            details: (evt.details || "").slice(0, 2e3),
            createdAtIso: evt.createdAtIso.slice(0, 64)
          })
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    authHeader
  );
}
async function saveAdminAuditLogToFirestore(log, authHeader) {
  if (!authHeader) return false;
  const safeId = log.id.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safeId) return false;
  const docPath = `${BASE_DOC_ROOT}/admin_audit_logs/${safeId}`;
  return commitWrites(
    [
      {
        update: {
          name: docPath,
          fields: toFsFields({
            id: safeId,
            actorUid: log.actorUid,
            actorEmail: log.actorEmail.slice(0, 254),
            action: log.action.slice(0, 120),
            targetType: log.targetType,
            targetId: (log.targetId || "").slice(0, 128),
            summary: log.summary.slice(0, 600),
            createdAtIso: log.createdAtIso.slice(0, 64)
          })
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    authHeader
  );
}
async function runCollectionQuery(collectionId, limit, authHeader) {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: "POST",
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          limit
        }
      })
    });
    if (!res.ok) return [];
    const rows = await res.json();
    const out = [];
    for (const row of rows) {
      if (row.document?.fields) {
        out.push(parseFsDoc(row.document));
      }
    }
    return out;
  } catch {
    return [];
  }
}
async function fetchAllUsersFromFirestore(authHeader) {
  return runCollectionQuery("users", 300, authHeader);
}
async function fetchAllBotsTechnicalFromFirestore(authHeader) {
  const bots = await runCollectionQuery("bots", 300, authHeader);
  return bots.map((b) => ({
    id: b.id,
    ownerUid: b.ownerUid,
    name: b.name,
    platform: b.platform,
    status: b.status,
    botUsername: b.botUsername || "",
    botPlatformId: b.botPlatformId || "",
    tokenMasked: b.tokenMasked || "\u2022\u2022\u2022\u2022\u2022\u2022",
    webhookStatus: b.webhookStatus || "unset",
    syncMode: b.syncMode || "polling",
    healthStatus: b.healthStatus || (b.status === "connected" ? "connected" : "disconnected"),
    lastCheckedAt: b.lastCheckedAt || b.lastSyncAt || "",
    healthErrorDetails: b.healthErrorDetails || b.lastError || ""
  }));
}
async function updateBotHealthInFirestore(botId, health, authHeader) {
  if (!authHeader) return false;
  const safeId = botId.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safeId) return false;
  const fields = {
    healthStatus: health.healthStatus,
    lastCheckedAt: health.lastCheckedAt.slice(0, 64),
    healthErrorDetails: health.healthErrorDetails.slice(0, 1e3),
    lastError: health.healthStatus === "connected" ? "" : health.healthErrorDetails.slice(0, 1e3)
  };
  const fieldPaths = ["healthStatus", "lastCheckedAt", "healthErrorDetails", "lastError", "updatedAt"];
  if (health.status) {
    fields.status = health.status;
    fieldPaths.push("status");
  }
  if (health.webhookStatus) {
    fields.webhookStatus = health.webhookStatus;
    fieldPaths.push("webhookStatus");
  }
  return commitWrites(
    [
      {
        update: {
          name: `${BASE_DOC_ROOT}/bots/${safeId}`,
          fields: toFsFields(fields)
        },
        updateMask: { fieldPaths },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    authHeader
  );
}
async function fetchPaymentRequestFromFirestore(paymentId, authHeader) {
  try {
    const safeId = paymentId.replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/payment_requests/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function decidePaymentRequestInFirestore(params) {
  if (!params.authHeader) return false;
  const safePayId = params.payment.id.replace(/[^a-zA-Z0-9_\-]/g, "");
  const safeUid = params.payment.uid.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safePayId || !safeUid) return false;
  const reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
  const writes = [
    {
      update: {
        name: `${BASE_DOC_ROOT}/payment_requests/${safePayId}`,
        fields: toFsFields({
          status: params.decision,
          adminNote: params.adminNote.slice(0, 500),
          reviewedBy: params.reviewedByEmail.slice(0, 254),
          reviewedAt
        })
      },
      updateMask: {
        fieldPaths: ["status", "adminNote", "reviewedBy", "reviewedAt", "updatedAt"]
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    }
  ];
  const existingUser = await fetchUserProfileFromFirestore(safeUid, params.authHeader);
  if (existingUser) {
    if (params.decision === "approved" && params.upgradeUser) {
      writes.push({
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            planName: params.upgradeUser.planName.slice(0, 80),
            planStartDate: params.upgradeUser.planStartDate.slice(0, 64),
            expiresAt: params.upgradeUser.expiresAt.slice(0, 64),
            isLifetime: params.upgradeUser.isLifetime,
            maxBots: params.upgradeUser.maxBots,
            maxViberBots: params.upgradeUser.maxViberBots,
            maxTelegramBots: params.upgradeUser.maxTelegramBots,
            ...typeof params.upgradeUser.maxFacebookPages === "number" ? { maxFacebookPages: params.upgradeUser.maxFacebookPages } : {},
            lastPaymentStatus: "approved"
          })
        },
        updateMask: {
          fieldPaths: [
            "planName",
            "planStartDate",
            "expiresAt",
            "isLifetime",
            "maxBots",
            "maxViberBots",
            "maxTelegramBots",
            ...typeof params.upgradeUser.maxFacebookPages === "number" ? ["maxFacebookPages"] : [],
            "lastPaymentStatus",
            "updatedAt"
          ]
        },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      });
    } else {
      writes.push({
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            lastPaymentStatus: "rejected"
          })
        },
        updateMask: {
          fieldPaths: ["lastPaymentStatus", "updatedAt"]
        },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      });
    }
  }
  return await commitWrites(writes, params.authHeader);
}
async function fetchSecurityEventsFromFirestore(authHeader) {
  return runCollectionQuery("security_events", 200, authHeader);
}
async function fetchUserSessionsFromFirestore(authHeader) {
  return runCollectionQuery("user_sessions", 200, authHeader);
}
async function fetchAdminAuditLogsFromFirestore(authHeader) {
  return runCollectionQuery("admin_audit_logs", 200, authHeader);
}
async function fetchNotificationPolicyFromFirestore(authHeader) {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/notifications?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.fields) return null;
    return parseFsDoc(json);
  } catch {
    return null;
  }
}
async function saveNotificationPolicyToFirestore(enabled, updatedByEmail, authHeader) {
  if (!authHeader) return false;
  try {
    const docPath = `${BASE_DOC_ROOT}/platform_config/notifications`;
    const existsRes = await fetch(
      `${REST_BASE}/platform_config/notifications?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    const exists = existsRes.ok;
    const payload = {
      id: "notifications",
      telegramOwnerNotificationsEnabled: Boolean(enabled),
      updatedBy: updatedByEmail.slice(0, 254),
      updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    const write = exists ? {
      update: { name: docPath, fields: toFsFields(payload) },
      updateMask: {
        fieldPaths: [
          "telegramOwnerNotificationsEnabled",
          "updatedBy",
          "updatedAtIso",
          "updatedAt"
        ]
      },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    } : {
      update: { name: docPath, fields: toFsFields(payload) },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
    };
    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}
async function updateUserTelegramNotifyAllowedInFirestore(uid, allowed, authHeader) {
  if (!authHeader) return false;
  const safeUid = uid.replace(/[^a-zA-Z0-9_\-]/g, "");
  if (!safeUid) return false;
  return commitWrites(
    [
      {
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            telegramNotifyAllowed: Boolean(allowed)
          })
        },
        updateMask: { fieldPaths: ["telegramNotifyAllowed", "updatedAt"] },
        updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
      }
    ],
    authHeader
  );
}

// src/server/pushNotifier.ts
var TELEGRAM_API_BASE2 = "https://api.telegram.org";
var DEFAULT_FALLBACK_URL = "https://gen-lang-client-0250089335.web.app";
var policyCache = null;
function invalidateNotificationPolicyCache() {
  policyCache = null;
}
async function getEffectiveTelegramNotifyGlobalEnabled(authHeader, forceRefresh = false) {
  if (!forceRefresh && policyCache && Date.now() - policyCache.checkedAtMs < 15e3) {
    return policyCache.globalEnabled;
  }
  const remote = await fetchNotificationPolicyFromFirestore(authHeader);
  if (remote && typeof remote.telegramOwnerNotificationsEnabled === "boolean") {
    runtimeVault.setTelegramOwnerNotifyGlobalEnabled(remote.telegramOwnerNotificationsEnabled);
    policyCache = {
      checkedAtMs: Date.now(),
      globalEnabled: remote.telegramOwnerNotificationsEnabled
    };
    return remote.telegramOwnerNotificationsEnabled;
  }
  const fallback = runtimeVault.isTelegramOwnerNotifyGlobalEnabled();
  policyCache = { checkedAtMs: Date.now(), globalEnabled: fallback };
  return fallback;
}
async function isTelegramOwnerNotifyPermitted(ownerUid, authHeader) {
  const globalEnabled = await getEffectiveTelegramNotifyGlobalEnabled(authHeader);
  let userAllowed = runtimeVault.getUserTelegramNotifyAllowed(ownerUid);
  if (authHeader) {
    const remoteProfile = await fetchUserProfileFromFirestore(ownerUid, authHeader);
    if (remoteProfile) {
      runtimeVault.setUserProfile(remoteProfile);
      userAllowed = remoteProfile.telegramNotifyAllowed !== false;
    }
  }
  if (!globalEnabled) {
    return {
      permitted: false,
      globalEnabled: false,
      userAllowed,
      reason: "Telegram Owner Notifications are currently paused globally by the Administrator."
    };
  }
  if (!userAllowed) {
    return {
      permitted: false,
      globalEnabled: true,
      userAllowed: false,
      reason: "Telegram Owner Notifications are disabled for your account by the Administrator."
    };
  }
  return {
    permitted: true,
    globalEnabled: true,
    userAllowed: true
  };
}
var fcmHealthCache = null;
function buildCustomerChatUrl(baseUrl, customerId) {
  const cleanBase = (baseUrl || "").trim().replace(/\/+$/, "") || DEFAULT_FALLBACK_URL;
  return `${cleanBase}/?nav=inbox&customerId=${encodeURIComponent(customerId)}`;
}
function isHttpsButtonUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1";
  } catch {
    return false;
  }
}
function formatPlatformLabel(platform) {
  if (platform === "telegram") return "Telegram";
  if (platform === "viber") return "Viber";
  if (platform === "facebook") return "Facebook Messenger";
  return String(platform || "Bot");
}
function formatReadableTime(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-US", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    });
  } catch {
    return iso;
  }
}
async function getFirebaseAdminApp() {
  const adminAppMod = await import("firebase-admin/app");
  if (adminAppMod.getApps().length > 0) {
    return adminAppMod.getApp();
  }
  const firebaseConfig2 = getServerFirebaseConfig();
  const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (saJson) {
    const parsed = JSON.parse(saJson);
    return adminAppMod.initializeApp({
      credential: adminAppMod.cert(parsed),
      projectId: parsed.project_id || firebaseConfig2.projectId
    });
  }
  return adminAppMod.initializeApp({
    projectId: firebaseConfig2.projectId
  });
}
async function checkFcmServerHealth(force = false) {
  if (!force && fcmHealthCache && Date.now() - fcmHealthCache.checkedAtMs < 6e4) {
    return {
      serverReady: fcmHealthCache.serverReady,
      reason: fcmHealthCache.reason
    };
  }
  try {
    const hasSaJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
    const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    const hasCredsFile = Boolean(credsPath && fs5.existsSync(credsPath));
    const app = await getFirebaseAdminApp();
    if (hasSaJson || hasCredsFile) {
      fcmHealthCache = {
        checkedAtMs: Date.now(),
        serverReady: true,
        reason: "Firebase Admin Messaging credentials configured."
      };
      return { serverReady: true, reason: fcmHealthCache.reason };
    }
    if (app.options.credential) {
      try {
        const tok = await Promise.race([
          app.options.credential.getAccessToken(),
          new Promise((resolve) => setTimeout(() => resolve(null), 1500))
        ]);
        if (tok && tok.access_token) {
          fcmHealthCache = {
            checkedAtMs: Date.now(),
            serverReady: true,
            reason: "Application Default Credentials available for FCM."
          };
          return { serverReady: true, reason: fcmHealthCache.reason };
        }
      } catch {
      }
    }
    fcmHealthCache = {
      checkedAtMs: Date.now(),
      serverReady: false,
      reason: "FCM server push requires Firebase Admin Messaging credentials (FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS with Cloud Messaging Admin permission)."
    };
    return { serverReady: false, reason: fcmHealthCache.reason };
  } catch (err) {
    const reason = maskSensitiveText(
      err instanceof Error ? err.message : "Unable to initialize Firebase Admin Messaging."
    );
    fcmHealthCache = {
      checkedAtMs: Date.now(),
      serverReady: false,
      reason
    };
    return { serverReady: false, reason };
  }
}
async function sendTelegramOwnerNotification(params) {
  const chatId = params.config.telegramChatId?.trim();
  if (!chatId) {
    return { ok: false, error: "Personal Telegram Chat ID is not configured." };
  }
  const ownerBots = runtimeVault.getBotsByOwner(params.ownerUid).filter((b) => b.bot.platform === "telegram" && b.bot.status === "connected" && b.plainToken);
  const selectedEntry = params.config.telegramBotId && ownerBots.find((b) => b.bot.id === params.config.telegramBotId) || ownerBots[0];
  if (!selectedEntry) {
    return {
      ok: false,
      error: "No connected Telegram bot is available to deliver owner notifications."
    };
  }
  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const timeStr = formatReadableTime(params.timestampIso);
  const preview = (params.messagePreview || "[Attachment]").trim().slice(0, 320);
  const lines = [
    `\u{1F514} New ${formatPlatformLabel(params.platform)} Message`,
    `\u{1F464} Customer: ${params.customerName}`,
    `\u{1F916} Bot: ${params.botName}`,
    `\u{1F552} Time: ${timeStr}`,
    `\u{1F4AC} Message: ${preview}`,
    "",
    `\u{1F517} Open Chat: ${chatUrl}`
  ];
  const payload = {
    chat_id: chatId,
    text: lines.join("\n"),
    disable_web_page_preview: true
  };
  if (isHttpsButtonUrl(chatUrl)) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: "Open Customer Chat", url: chatUrl }]]
    };
  }
  try {
    const res = await fetch(`${TELEGRAM_API_BASE2}/bot${selectedEntry.plainToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8e3)
    });
    const json = await res.json();
    if (!json.ok) {
      const errMsg = maskSensitiveText(json.description || "Telegram notification sendMessage failed.");
      runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
        ok: false,
        error: errMsg,
        botName: selectedEntry.bot.name
      });
      return {
        ok: false,
        error: errMsg
      };
    }
    runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
      ok: true,
      botName: selectedEntry.bot.name
    });
    return { ok: true };
  } catch (err) {
    const errMsg = maskSensitiveText(
      err instanceof Error ? err.message : "Telegram notification request failed."
    );
    runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
      ok: false,
      error: errMsg,
      botName: selectedEntry.bot.name
    });
    return {
      ok: false,
      error: errMsg
    };
  }
}
async function sendViberOwnerNotification(params) {
  const targets = /* @__PURE__ */ new Map();
  for (const sub of params.config.viberSubscribers || []) {
    if (sub.botId && sub.subscriberId) {
      targets.set(`${sub.botId}:${sub.subscriberId}`, {
        botId: sub.botId,
        subscriberId: sub.subscriberId
      });
    }
  }
  if (params.config.viberBotId && params.config.viberUserId) {
    targets.set(`${params.config.viberBotId}:${params.config.viberUserId}`, {
      botId: params.config.viberBotId,
      subscriberId: params.config.viberUserId
    });
  }
  if (targets.size === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: "No authorized Viber subscriber configured for owner notifications."
    };
  }
  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const timeStr = formatReadableTime(params.timestampIso);
  const preview = (params.messagePreview || "[Attachment]").trim().slice(0, 320);
  const text = [
    `\u{1F514} New ${formatPlatformLabel(params.platform)} Message`,
    `Customer: ${params.customerName}`,
    `Bot: ${params.botName}`,
    `Time: ${timeStr}`,
    `Message: ${preview}`,
    `Open Chat: ${chatUrl}`
  ].join("\n");
  let sentCount = 0;
  const errors = [];
  for (const target of targets.values()) {
    const entry = runtimeVault.getBot(target.botId);
    if (!entry || entry.bot.ownerUid !== params.ownerUid || entry.bot.platform !== "viber" || entry.bot.status !== "connected" || !entry.plainToken) {
      errors.push(`Viber bot "${target.botId}" is not connected.`);
      continue;
    }
    const res = await sendViberMessage(entry.plainToken, target.subscriberId, {
      messageType: "text",
      text,
      senderName: "ForeverBot Alert"
    });
    if (res.ok) {
      sentCount += 1;
    } else if (res.error) {
      errors.push(maskSensitiveText(res.error));
    }
  }
  if (sentCount === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: errors[0] || "Viber owner notification failed."
    };
  }
  return {
    ok: true,
    sentCount,
    ...errors.length > 0 ? { error: errors[0] } : {}
  };
}
async function sendFcmMulticast(params) {
  const devices = runtimeVault.getFcmDevicesForOwner(params.ownerUid);
  if (devices.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: "No registered Android / Web push devices found for this account."
    };
  }
  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const tokens = devices.map((d) => d.plainToken);
  try {
    const app = await getFirebaseAdminApp();
    const { getMessaging } = await import("firebase-admin/messaging");
    const messaging = getMessaging(app);
    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: params.title.slice(0, 120),
        body: params.body.slice(0, 240)
      },
      data: {
        customerId: params.customerId,
        botId: params.botId,
        platform: String(params.platform),
        messageId: params.messageId || "",
        url: chatUrl,
        clickAction: "OPEN_INBOX"
      },
      android: {
        priority: "high",
        notification: {
          channelId: "foreverbot_messages",
          tag: params.customerId,
          clickAction: "OPEN_INBOX"
        }
      },
      webpush: {
        headers: {
          Urgency: "high"
        },
        notification: {
          title: params.title.slice(0, 120),
          body: params.body.slice(0, 240),
          icon: "/pwa-192x192.png",
          badge: "/favicon-32x32.png",
          tag: `foreverbot-${params.customerId}`,
          renotify: true
        },
        fcmOptions: {
          link: chatUrl
        }
      }
    });
    const deadTokens = [];
    let firstError = "";
    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error) {
        const code = resp.error.code || "";
        if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
          deadTokens.push(tokens[idx]);
        }
        if (!firstError) {
          firstError = maskSensitiveText(resp.error.message || code || "FCM send error");
        }
      }
    });
    if (deadTokens.length > 0) {
      runtimeVault.removeFcmTokens(params.ownerUid, deadTokens);
    }
    if (response.successCount === 0) {
      return {
        ok: false,
        sentCount: 0,
        error: firstError || "FCM push delivery returned 0 successful sends."
      };
    }
    return {
      ok: true,
      sentCount: response.successCount,
      ...firstError ? { error: firstError } : {}
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Firebase Cloud Messaging error.";
    return {
      ok: false,
      sentCount: 0,
      error: maskSensitiveText(rawMsg)
    };
  }
}
async function dispatchOwnerNotifications(params) {
  const dedupeKey = `notif:${params.ownerUid}:${params.dedupeKeyId}`;
  if (runtimeVault.hasNotifiedMessage(dedupeKey)) {
    return;
  }
  runtimeVault.markNotifiedMessage(dedupeKey);
  const config = runtimeVault.getNotificationConfig(params.ownerUid);
  const resolvedBase = params.baseUrl || runtimeVault.getOwnerBaseUrl(params.ownerUid) || DEFAULT_FALLBACK_URL;
  const tasks = [];
  if (config.telegramEnabled && config.telegramChatId) {
    const perm = await isTelegramOwnerNotifyPermitted(params.ownerUid);
    if (perm.permitted) {
      tasks.push(
        sendTelegramOwnerNotification({
          ownerUid: params.ownerUid,
          config,
          customerName: params.customerName,
          customerId: params.customerId,
          botName: params.botName,
          platform: params.platform,
          messagePreview: params.messagePreview,
          timestampIso: params.timestampIso,
          baseUrl: resolvedBase
        })
      );
    }
  }
  if (config.viberEnabled && (config.viberSubscribers && config.viberSubscribers.length > 0 || config.viberBotId && config.viberUserId)) {
    tasks.push(
      sendViberOwnerNotification({
        ownerUid: params.ownerUid,
        config,
        customerName: params.customerName,
        customerId: params.customerId,
        botName: params.botName,
        platform: params.platform,
        messagePreview: params.messagePreview,
        timestampIso: params.timestampIso,
        baseUrl: resolvedBase
      })
    );
  }
  if (config.fcmPushEnabled) {
    tasks.push(
      sendFcmMulticast({
        ownerUid: params.ownerUid,
        title: `ForeverBot \xB7 ${formatPlatformLabel(params.platform)} (${params.botName})`,
        body: `${params.customerName}: ${(params.messagePreview || "[Attachment]").slice(0, 180)}`,
        customerId: params.customerId,
        botId: params.botId,
        platform: params.platform,
        messageId: params.messageId,
        baseUrl: resolvedBase
      })
    );
  }
  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}
async function buildNotificationChannelStatus(ownerUid, authHeader) {
  const config = runtimeVault.getNotificationConfig(ownerUid);
  const ownerBots = runtimeVault.getBotsByOwner(ownerUid);
  const tgBots = ownerBots.filter(
    (b) => b.bot.platform === "telegram" && b.bot.status === "connected"
  );
  const viberBots = ownerBots.filter(
    (b) => b.bot.platform === "viber" && b.bot.status === "connected"
  );
  const selectedTg = config.telegramBotId && tgBots.find((b) => b.bot.id === config.telegramBotId) || tgBots[0];
  const subSet = /* @__PURE__ */ new Set();
  for (const s of config.viberSubscribers || []) {
    if (s.botId && s.subscriberId) subSet.add(`${s.botId}:${s.subscriberId}`);
  }
  if (config.viberBotId && config.viberUserId) {
    subSet.add(`${config.viberBotId}:${config.viberUserId}`);
  }
  const selectedViber = config.viberBotId && viberBots.find((b) => b.bot.id === config.viberBotId) || viberBots[0];
  const devices = runtimeVault.getFcmDevicesForOwner(ownerUid);
  const [fcmHealth, tgPerm] = await Promise.all([
    checkFcmServerHealth(),
    isTelegramOwnerNotifyPermitted(ownerUid, authHeader)
  ]);
  const tgTelemetry = runtimeVault.getTelegramNotifyTelemetry(ownerUid);
  return {
    telegram: {
      enabled: Boolean(config.telegramEnabled),
      connected: Boolean(config.telegramChatId && selectedTg && tgPerm.permitted),
      allowedByAdmin: tgPerm.userAllowed,
      globalEnabled: tgPerm.globalEnabled,
      sentCount: tgTelemetry.sentCount || 0,
      lastSentAt: tgTelemetry.lastSentAt || "",
      lastError: tgTelemetry.lastError || "",
      chatId: config.telegramChatId || "",
      botName: selectedTg?.bot.name || "",
      detail: !tgPerm.globalEnabled ? "Paused globally by Administrator." : !tgPerm.userAllowed ? "Disabled for your account by Administrator." : !selectedTg ? "Connect at least 1 Telegram bot in Bot Management." : !config.telegramChatId ? "Link your personal Telegram account or enter your Telegram Chat ID." : config.telegramEnabled ? `Active via ${selectedTg.bot.name} -> Chat ${config.telegramChatId}` : `Linked to ${selectedTg.bot.name} (Currently switched OFF)`
    },
    viber: {
      enabled: Boolean(config.viberEnabled),
      connected: Boolean(subSet.size > 0 && viberBots.length > 0),
      subscriberCount: subSet.size,
      botName: selectedViber?.bot.name || "",
      detail: viberBots.length === 0 ? "Connect at least 1 Viber bot in Bot Management." : subSet.size === 0 ? "Add or link at least 1 authorized Viber subscriber." : config.viberEnabled ? `Active for ${subSet.size} authorized Viber subscriber(s).` : `${subSet.size} subscriber(s) ready (Currently switched OFF)`
    },
    fcm: {
      enabled: Boolean(config.fcmPushEnabled),
      serverReady: fcmHealth.serverReady,
      registeredDevices: devices.length,
      detail: !fcmHealth.serverReady ? fcmHealth.reason : devices.length === 0 ? "No Android / Browser devices registered yet." : config.fcmPushEnabled ? `Ready across ${devices.length} registered device(s).` : `${devices.length} device(s) registered (Currently switched OFF)`
    }
  };
}
async function sendTestOwnerNotification(params) {
  const config = runtimeVault.getNotificationConfig(params.ownerUid);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const baseUrl = params.baseUrl || runtimeVault.getOwnerBaseUrl(params.ownerUid) || DEFAULT_FALLBACK_URL;
  const results = {};
  if (params.channel === "telegram" || params.channel === "all") {
    const perm = await isTelegramOwnerNotifyPermitted(params.ownerUid, params.authHeader);
    if (!perm.permitted) {
      results.telegram = {
        ok: false,
        error: perm.reason || "Telegram Owner Notifications are disabled by Administrator."
      };
    } else {
      results.telegram = await sendTelegramOwnerNotification({
        ownerUid: params.ownerUid,
        config,
        customerName: "ForeverBot Test Verification",
        customerId: "test_verification",
        botName: "ForeverBot System",
        platform: "telegram",
        messagePreview: "Real-time Telegram owner notification test succeeded.",
        timestampIso: nowIso,
        baseUrl
      });
    }
  }
  if (params.channel === "viber" || params.channel === "all") {
    results.viber = await sendViberOwnerNotification({
      ownerUid: params.ownerUid,
      config,
      customerName: "ForeverBot Test Verification",
      customerId: "test_verification",
      botName: "ForeverBot System",
      platform: "viber",
      messagePreview: "Real-time Viber owner notification test succeeded.",
      timestampIso: nowIso,
      baseUrl
    });
  }
  if (params.channel === "fcm" || params.channel === "all") {
    results.fcm = await sendFcmMulticast({
      ownerUid: params.ownerUid,
      title: "ForeverBot \xB7 Test Push Alert",
      body: "Android & Background Push Notifications are working on this device.",
      customerId: "test_verification",
      botId: "system_test",
      platform: "telegram",
      messageId: `test_${Date.now()}`,
      baseUrl
    });
  }
  const anySucceeded = Object.values(results).some((r) => r.ok);
  return { ok: anySucceeded, results };
}

// src/lib/subscription.ts
var SUPER_ADMIN_EMAIL = "ultraspin168@gmail.com";
var DEFAULT_MAX_VIBER_BOTS = 2;
var DEFAULT_MAX_TELEGRAM_BOTS = 2;
var DEFAULT_MAX_FACEBOOK_PAGES = 2;
var DEFAULT_MAX_BOTS = DEFAULT_MAX_VIBER_BOTS + DEFAULT_MAX_TELEGRAM_BOTS;
function normalizeMaxBots(value, fallback = DEFAULT_MAX_BOTS) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(50, Math.round(num)));
}
function normalizePlatformBots(value, fallback = 2) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(50, Math.round(num)));
}
function evaluateSubscription(profile, email) {
  const cleanEmail = (email || profile?.email || "").trim().toLowerCase();
  const isAdmin = cleanEmail === SUPER_ADMIN_EMAIL || profile?.role === "super_admin" || profile?.role === "admin";
  const hasSplitLimits = typeof profile?.maxViberBots === "number" || typeof profile?.maxTelegramBots === "number";
  const fallbackTotal = normalizeMaxBots(profile?.maxBots, DEFAULT_MAX_BOTS);
  const maxViberBots = hasSplitLimits ? normalizePlatformBots(profile?.maxViberBots, Math.ceil(fallbackTotal / 2)) : Math.ceil(fallbackTotal / 2);
  const maxTelegramBots = hasSplitLimits ? normalizePlatformBots(profile?.maxTelegramBots, Math.floor(fallbackTotal / 2)) : Math.floor(fallbackTotal / 2);
  const maxFacebookPages = typeof profile?.maxFacebookPages === "number" ? normalizePlatformBots(profile.maxFacebookPages, DEFAULT_MAX_FACEBOOK_PAGES) : Math.max(1, Math.min(50, Math.max(maxViberBots, maxTelegramBots, DEFAULT_MAX_FACEBOOK_PAGES)));
  const totalBots = Math.max(1, maxViberBots + maxTelegramBots + maxFacebookPages);
  const planName = profile?.planName || (isAdmin ? "Super Admin" : "Unactivated");
  const planStartDate = profile?.planStartDate || (typeof profile?.createdAt === "string" ? profile.createdAt : "") || "";
  if (isAdmin) {
    return {
      active: true,
      isExpired: false,
      isPendingActivation: false,
      isUnlimited: true,
      isAdmin: true,
      daysRemaining: 9999,
      maxBots: 999,
      maxViberBots: 999,
      maxTelegramBots: 999,
      maxFacebookPages: 999,
      planName,
      planStartDate,
      expiresAt: "",
      reason: "",
      reasonCode: ""
    };
  }
  if (profile?.isLifetime) {
    return {
      active: true,
      isExpired: false,
      isPendingActivation: false,
      isUnlimited: true,
      isAdmin: false,
      daysRemaining: 9999,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: "",
      reason: "",
      reasonCode: ""
    };
  }
  if (!profile || !profile.expiresAt) {
    return {
      active: false,
      isExpired: true,
      isPendingActivation: true,
      isUnlimited: false,
      isAdmin: false,
      daysRemaining: 0,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: "",
      reason: "\u101E\u1004\u1037\u103A\u1021\u1000\u1031\u102C\u1004\u1037\u103A\u1021\u1010\u103D\u1000\u103A \u1021\u101E\u102F\u1036\u1038\u1015\u103C\u102F\u101B\u1000\u103A (Days) \u1019\u101E\u1010\u103A\u1019\u103E\u1010\u103A\u101B\u101E\u1031\u1038\u1015\u102B\u104B Bot/Page \u1001\u103B\u102D\u1010\u103A\u1006\u1000\u103A\u1001\u103C\u1004\u103A\u1038/\u1016\u103C\u102F\u1010\u103A\u1001\u103C\u1004\u103A\u1038\u101E\u102C \u1015\u103C\u102F\u101C\u102F\u1015\u103A\u1014\u102D\u102F\u1004\u103A\u1015\u103C\u102E\u1038 \u1005\u102C\u1015\u103C\u1014\u103A\u1001\u103C\u1004\u103A\u1038\u1014\u103E\u1004\u1037\u103A Broadcast \u1015\u102D\u102F\u1037\u1001\u103C\u1004\u103A\u1038 \u1015\u102D\u1010\u103A\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B",
      reasonCode: "pending_activation"
    };
  }
  const expiresMs = Date.parse(profile.expiresAt);
  const msLeft = expiresMs - Date.now();
  if (Number.isNaN(expiresMs) || msLeft <= 0) {
    return {
      active: false,
      isExpired: true,
      isPendingActivation: false,
      isUnlimited: false,
      isAdmin: false,
      daysRemaining: 0,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: profile.expiresAt,
      reason: "\u101E\u1004\u1037\u103A\u1021\u1000\u1031\u102C\u1004\u1037\u103A \u101E\u1000\u103A\u1010\u1019\u103A\u1038\u101B\u1000\u103A\u1015\u103C\u100A\u1037\u103A\u101E\u103D\u102C\u1038\u1015\u102B\u1015\u103C\u102E\u104B Bot/Page \u1001\u103B\u102D\u1010\u103A\u1006\u1000\u103A/\u1016\u103C\u102F\u1010\u103A\u1001\u103C\u1004\u103A\u1038 \u1006\u1000\u103A\u101C\u1000\u103A\u101C\u102F\u1015\u103A\u1014\u102D\u102F\u1004\u103A\u101E\u1031\u102C\u103A\u101C\u100A\u103A\u1038 \u1005\u102C\u1015\u103C\u1014\u103A\u1001\u103C\u1004\u103A\u1038\u1014\u103E\u1004\u1037\u103A Broadcast \u1015\u102D\u102F\u1037\u1001\u103C\u1004\u103A\u1038 \u1015\u102D\u1010\u103A\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B",
      reasonCode: "expired"
    };
  }
  const daysRemaining = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1e3)));
  return {
    active: true,
    isExpired: false,
    isPendingActivation: false,
    isUnlimited: false,
    isAdmin: false,
    daysRemaining,
    maxBots: totalBots,
    maxViberBots,
    maxTelegramBots,
    maxFacebookPages,
    planName,
    planStartDate,
    expiresAt: profile.expiresAt,
    reason: "",
    reasonCode: ""
  };
}
var DEFAULT_PRICING_CONFIG = {
  id: "pricing",
  headline: "FOREVER BOT \u2014 Viber, Telegram & Facebook SaaS Platform",
  caption: "Viber, Telegram \u1014\u103E\u1004\u1037\u103A Facebook Page Messenger \u1019\u103B\u102C\u1038\u1000\u102D\u102F \u1010\u1005\u103A\u1014\u1031\u101B\u102C\u1010\u100A\u103A\u1038\u1019\u103E \u1021\u101C\u103D\u101A\u103A\u1010\u1000\u1030 \u1005\u102E\u1019\u1036\u1001\u1014\u1037\u103A\u1001\u103D\u1032\u1015\u103C\u102E\u1038 Customer Inbox\u104A Manual Replies \u1014\u103E\u1004\u1037\u103A Broadcast \u1019\u103B\u102C\u1038\u1000\u102D\u102F \u1019\u103C\u1014\u103A\u1006\u1014\u103A\u1010\u102D\u1000\u103B\u1005\u103D\u102C \u1021\u101E\u102F\u1036\u1038\u1015\u103C\u102F\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u1015\u103C\u102E\u104B",
  currency: "MMK",
  contactText: "\u101E\u1000\u103A\u1010\u1019\u103A\u1038\u1010\u102D\u102F\u1038\u101B\u1014\u103A \u101E\u102D\u102F\u1037\u1019\u101F\u102F\u1010\u103A Plan \u1019\u103C\u103E\u1004\u1037\u103A\u1010\u1004\u103A\u101B\u1014\u103A Payments & Plans \u1005\u102C\u1019\u103B\u1000\u103A\u1014\u103E\u102C\u1019\u103E \u1004\u103D\u1031\u101C\u103D\u103E\u1032 Screenshot \u1010\u1004\u103A\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u101E\u100A\u103A\u104B",
  defaultTrialDays: 0,
  plans: [
    {
      id: "plan_starter",
      name: "Starter (7 Days)",
      priceText: "10,000 MMK",
      priceAmount: 1e4,
      durationDays: 7,
      maxViberBots: 1,
      maxTelegramBots: 1,
      maxFacebookPages: 1,
      maxBots: 3,
      badge: "1V + 1T + 1FB",
      features: "Viber 1 \xB7 Telegram 1 \xB7 Facebook Page 1 \xB7 Unified Inbox \xB7 Broadcast"
    },
    {
      id: "plan_monthly",
      name: "Pro Monthly (30 Days)",
      priceText: "30,000 MMK",
      priceAmount: 3e4,
      durationDays: 30,
      maxViberBots: 2,
      maxTelegramBots: 2,
      maxFacebookPages: 2,
      maxBots: 6,
      badge: "2V + 2T + 2FB",
      features: "Viber 2 \xB7 Telegram 2 \xB7 Facebook Page 2 \xB7 Real-time Alerts \xB7 Broadcast \xB7 Flow Builder"
    },
    {
      id: "plan_quarterly",
      name: "Business (90 Days)",
      priceText: "80,000 MMK",
      priceAmount: 8e4,
      durationDays: 90,
      maxViberBots: 5,
      maxTelegramBots: 5,
      maxFacebookPages: 5,
      maxBots: 15,
      badge: "5V + 5T + 5FB",
      features: "Viber 5 \xB7 Telegram 5 \xB7 Facebook Page 5 \xB7 Priority Support \xB7 Full Media & Customer CRM"
    }
  ]
};
var DEFAULT_MAINTENANCE_CONFIG = {
  id: "maintenance",
  enabled: false,
  mainCaption: "FOREVER BOT \u2014 System Upgrade in Progress",
  subtitle: "\u101D\u1014\u103A\u1006\u1031\u102C\u1004\u103A\u1019\u103E\u102F \u1015\u102D\u102F\u1019\u102D\u102F\u1000\u1031\u102C\u1004\u103A\u1038\u1019\u103D\u1014\u103A\u1005\u1031\u101B\u1014\u103A \u1005\u1014\u1005\u103A\u1015\u102D\u102F\u1004\u103A\u1038 \u1021\u1006\u1004\u1037\u103A\u1019\u103C\u103E\u1004\u1037\u103A\u1010\u1004\u103A\u1014\u1031\u1015\u102B\u101E\u100A\u103A",
  description: "\u101C\u1030\u1000\u103C\u102E\u1038\u1019\u1004\u103A\u1038\u1010\u102D\u102F\u1037\u104F Bot \u1014\u103E\u1004\u1037\u103A Data \u1019\u103B\u102C\u1038\u1000\u102D\u102F \u101C\u102F\u1036\u1001\u103C\u102F\u1036\u1005\u102D\u1010\u103A\u1001\u103B\u1005\u103D\u102C \u1011\u102D\u1014\u103A\u1038\u101E\u102D\u1019\u103A\u1038\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B \u1015\u103C\u1004\u103A\u1006\u1004\u103A\u1015\u103C\u102E\u1038\u1005\u102E\u1038\u101E\u100A\u103A\u1014\u103E\u1004\u1037\u103A \u1015\u102F\u1036\u1019\u103E\u1014\u103A\u1021\u1010\u102D\u102F\u1004\u103A\u1038 \u1015\u103C\u1014\u103A\u101C\u100A\u103A\u1021\u101E\u102F\u1036\u1038\u1015\u103C\u102F\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u1019\u100A\u103A\u104B",
  logoUrl: "",
  buttonText: "Refresh Status",
  buttonLink: "",
  buttonColor: "#D97706",
  buttonAction: "reload",
  backgroundColor: "#0B0608",
  backgroundImageUrl: "",
  textColor: "#FAF7F2",
  viberContact: "",
  telegramContact: "",
  startTime: "",
  expectedEndTime: "",
  updatedBy: "",
  updatedAtIso: ""
};

// src/server/createApp.ts
var IS_SERVERLESS3 = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);
var PORT = Number(process.env.PORT || 3e3);
var UPLOAD_DIR = IS_SERVERLESS3 ? path5.join(os3.tmpdir(), "forever-bot-uploads") : path5.resolve(process.cwd(), ".data", "uploads");
try {
  if (!fs6.existsSync(UPLOAD_DIR)) {
    fs6.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
} catch {
}
var BLOCKED_UPLOAD_EXTS = /* @__PURE__ */ new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".svg",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".jsx",
  ".tsx",
  ".php",
  ".py",
  ".rb",
  ".sh",
  ".bash",
  ".bat",
  ".cmd",
  ".exe",
  ".dll",
  ".xml"
]);
var BLOCKED_UPLOAD_MIMES = /* @__PURE__ */ new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
  "application/x-javascript",
  "application/x-sh",
  "application/x-msdownload",
  "text/xml",
  "application/xml"
]);
var ALLOWED_IMAGE_ASSET_MIMES = /* @__PURE__ */ new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif"
]);
function matchesImageMagicBytes(buf, mimeType) {
  if (buf.length < 8) return false;
  if (mimeType === "image/png") {
    return buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71;
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
  }
  if (mimeType === "image/gif") {
    const hdr = buf.subarray(0, 6).toString("ascii");
    return hdr === "GIF87a" || hdr === "GIF89a";
  }
  if (mimeType === "image/webp") {
    return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}
var upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        if (!fs6.existsSync(UPLOAD_DIR)) {
          fs6.mkdirSync(UPLOAD_DIR, { recursive: true });
        }
      } catch {
      }
      cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const rawExt = path5.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, "").slice(0, 12);
      const safeName = `${Date.now()}_${crypto6.randomBytes(6).toString("hex")}${rawExt}`;
      cb(null, safeName);
    }
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path5.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || "").toLowerCase();
    if (BLOCKED_UPLOAD_EXTS.has(ext) || BLOCKED_UPLOAD_MIMES.has(mime)) {
      cb(new Error("Disallowed file type for security reasons."));
      return;
    }
    cb(null, true);
  },
  limits: { fileSize: 20 * 1024 * 1024 }
});
var recentBroadcastKeys = /* @__PURE__ */ new Map();
function getClientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim().slice(0, 120);
}
function createRateLimiter(maxRequests, windowMs, onLimit) {
  const buckets = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (buckets.size > 2e3) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const ip = getClientIp(req);
    const key = `${ip}:${req.baseUrl || ""}`;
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
        error: "Too many requests. Please slow down and try again shortly."
      });
      return;
    }
    next();
  };
}
function createApp(hooks = {}) {
  const app = express();
  let lastMaintenanceFetchMs = 0;
  const sessionCheckCache = /* @__PURE__ */ new Map();
  function emitSecurityEvent(params, authHeader) {
    const evt = {
      id: `sec_${Date.now()}_${crypto6.randomBytes(4).toString("hex")}`,
      ...params,
      message: maskSensitiveText(params.message).slice(0, 500),
      details: params.details ? maskSensitiveText(params.details).slice(0, 1800) : "",
      createdAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    runtimeVault.recordSecurityEvent(evt);
    if (authHeader) {
      void saveSecurityEventToFirestore(evt, authHeader);
    }
  }
  function emitAdminAudit(req, params) {
    const log = {
      id: `aud_${Date.now()}_${crypto6.randomBytes(4).toString("hex")}`,
      actorUid: req.user?.uid || "system",
      actorEmail: req.user?.email || "system",
      action: params.action.slice(0, 120),
      targetType: params.targetType,
      targetId: (params.targetId || "").slice(0, 128),
      summary: maskSensitiveText(params.summary).slice(0, 580),
      createdAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    runtimeVault.recordAdminAuditLog(log);
    if (req.headers.authorization) {
      void saveAdminAuditLogToFirestore(log, req.headers.authorization);
    }
  }
  const requireAuth = createRequireAuth(hooks.verifyToken, {
    onAuthFailure: (req, reason) => {
      emitSecurityEvent({
        type: reason.toLowerCase().includes("revoked") ? "session_revoked" : "unauthorized_access",
        severity: reason.toLowerCase().includes("revoked") ? "warning" : "warning",
        ipAddress: getClientIp(req),
        userAgent: String(req.headers["user-agent"] || "").slice(0, 280),
        route: req.originalUrl || req.path,
        message: reason
      });
    },
    isSessionRevoked: async (uid, sessionId, tokenIatSec) => {
      if (runtimeVault.isSessionRevoked(uid, sessionId, tokenIatSec)) {
        return true;
      }
      const profile = runtimeVault.getUserProfile(uid);
      if (profile?.sessionRevokedAfter && typeof tokenIatSec === "number") {
        const cutoff = Date.parse(profile.sessionRevokedAfter);
        if (!Number.isNaN(cutoff) && tokenIatSec * 1e3 < cutoff) {
          return true;
        }
      }
      if (sessionId) {
        const cached = sessionCheckCache.get(sessionId);
        if (cached && Date.now() - cached.checkedAtMs < 3e4) {
          return cached.revoked;
        }
        const remote = await fetchUserSessionFromFirestore(sessionId);
        const isRevoked = Boolean(remote?.isRevoked);
        if (isRevoked) {
          runtimeVault.revokeSession(sessionId, remote?.revokedBy || "admin");
        }
        sessionCheckCache.set(sessionId, { revoked: isRevoked, checkedAtMs: Date.now() });
        return isRevoked;
      }
      return false;
    }
  });
  const broadcastToClients = hooks.broadcastToClients ?? (() => {
  });
  const hasActiveWsClient = hooks.hasActiveWsClient ?? (() => false);
  const getWsClientCount = hooks.getWsClientCount ?? (() => 0);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), payment=()");
    res.setHeader("X-XSS-Protection", "0");
    next();
  });
  const allowedCorsOrigins = new Set(
    [
      "https://gen-lang-client-0250089335.web.app",
      "https://gen-lang-client-0250089335.firebaseapp.com",
      "https://forever-bot-myanmar.vercel.app",
      process.env.APP_URL ? process.env.APP_URL.replace(/\/+$/, "") : ""
    ].filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || "").trim();
    const isAllowedLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const isAllowedFirebaseSubdomain = /^https:\/\/gen-lang-client-0250089335--[a-z0-9-]+\.web\.app$/i.test(origin);
    const isAllowedCloudRunPreview = /^https:\/\/ais-(dev|pre)-[a-z0-9-]+-[0-9]+\.asia-southeast1\.run\.app$/i.test(origin);
    if (origin && (allowedCorsOrigins.has(origin) || isAllowedLocalhost || isAllowedFirebaseSubdomain || isAllowedCloudRunPreview)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Session-Id");
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use((req, _res, next) => {
    try {
      const preParsed = req.body;
      if (preParsed !== void 0 && typeof preParsed === "object" && !Buffer.isBuffer(preParsed)) {
        req._body = true;
      }
    } catch {
    }
    next();
  });
  app.use(
    express.json({
      limit: "15mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString("utf8");
      }
    })
  );
  const apiLimiter = createRateLimiter(180, 6e4, (req) => {
    emitSecurityEvent({
      type: "rate_limited",
      severity: "warning",
      ipAddress: getClientIp(req),
      userAgent: String(req.headers["user-agent"] || "").slice(0, 280),
      route: req.originalUrl || req.path,
      message: "API rate limit exceeded"
    });
  });
  const uploadLimiter = createRateLimiter(30, 6e4);
  const webhookLimiter = createRateLimiter(300, 6e4);
  const uploadStaticOptions = {
    dotfiles: "deny",
    setHeaders: (res, filePath) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; media-src 'self' data:; sandbox;");
      const ext = path5.extname(filePath).toLowerCase();
      if (![".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp3", ".ogg", ".wav", ".m4a", ".mp4"].includes(ext)) {
        res.setHeader("Content-Disposition", "attachment");
      }
    }
  };
  app.use("/uploads", express.static(UPLOAD_DIR, uploadStaticOptions));
  app.use("/api/uploads", express.static(UPLOAD_DIR, uploadStaticOptions));
  function resolvePublicBaseUrl(req) {
    if (process.env.APP_URL && process.env.APP_URL.startsWith("http")) {
      return process.env.APP_URL.replace(/\/+$/, "");
    }
    if (req) {
      const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
      if (host) return `${proto}://${host}`;
    }
    if (process.env.VERCEL_URL) {
      return `https://${process.env.VERCEL_URL}`;
    }
    return `http://localhost:${PORT}`;
  }
  async function resolveBotEntry(botId, authHeader) {
    if (!botId) return void 0;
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
  async function resolveFlowsForBot(bot) {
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
  async function isCallerAdmin(user, authHeader) {
    if (user.email?.toLowerCase() === SUPER_ADMIN_EMAIL) return true;
    const cached = runtimeVault.getUserProfile(user.uid);
    if (cached?.role === "super_admin" || cached?.role === "admin") return true;
    if (authHeader) {
      const [remote, adminExists] = await Promise.all([
        fetchUserProfileFromFirestore(user.uid, authHeader),
        fetchAdminDocExists(user.uid, authHeader)
      ]);
      if (remote) runtimeVault.setUserProfile(remote);
      if (adminExists || remote?.role === "super_admin" || remote?.role === "admin") {
        return true;
      }
    }
    return false;
  }
  async function requireAdmin(req, res, next) {
    if (!req.user) {
      res.status(401).json({ ok: false, error: "Unauthorized" });
      return;
    }
    const admin = await isCallerAdmin(req.user, req.headers.authorization);
    if (!admin) {
      emitSecurityEvent(
        {
          type: "unauthorized_access",
          severity: "critical",
          uid: req.user.uid,
          email: req.user.email || "",
          ipAddress: getClientIp(req),
          userAgent: String(req.headers["user-agent"] || "").slice(0, 280),
          route: req.originalUrl || req.path,
          message: `Non-admin user (${req.user.email || req.user.uid}) attempted Admin endpoint`
        },
        req.headers.authorization
      );
      res.status(403).json({ ok: false, error: "Forbidden: Administrator access required." });
      return;
    }
    next();
  }
  async function getEffectiveMaintenanceConfig(authHeader, forceRefresh = false) {
    const { config: cached, lastFetchedMs } = runtimeVault.getMaintenanceConfig();
    if (!forceRefresh && cached && Date.now() - lastFetchedMs < 15e3) {
      return cached;
    }
    const remote = await fetchMaintenanceConfigFromFirestore(authHeader);
    runtimeVault.markMaintenanceFetched();
    if (remote) {
      const merged = {
        ...DEFAULT_MAINTENANCE_CONFIG,
        ...remote
      };
      runtimeVault.setMaintenanceConfig(merged);
      return merged;
    }
    return cached || DEFAULT_MAINTENANCE_CONFIG;
  }
  async function enforceNotUnderMaintenance(req, res, next) {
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
          type: "maintenance_blocked",
          severity: "info",
          uid: req.user.uid,
          email: req.user.email || "",
          ipAddress: getClientIp(req),
          route: req.originalUrl || req.path,
          message: `Blocked user API request during Maintenance Mode (${req.originalUrl})`
        },
        req.headers.authorization
      );
    }
    res.status(503).json({
      ok: false,
      code: "MAINTENANCE_MODE",
      error: cfg.mainCaption || "Website is currently under maintenance. Please try again later."
    });
  }
  async function assertStrictBotOwner(botId, req) {
    const entry = await resolveBotEntry(botId, req.headers.authorization);
    if (!entry) {
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      if (!fsBot) return { entry: void 0, allowed: true };
      return {
        entry: void 0,
        allowed: fsBot.ownerUid === req.user.uid
      };
    }
    return {
      entry,
      allowed: entry.bot.ownerUid === req.user.uid
    };
  }
  async function assertBotTechnicalAccess(botId, req) {
    const admin = await isCallerAdmin(req.user, req.headers.authorization);
    const entry = await resolveBotEntry(botId, req.headers.authorization);
    if (!entry) {
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      if (!fsBot) return { entry: void 0, allowed: admin, isAdmin: admin };
      return {
        entry: void 0,
        allowed: admin || fsBot.ownerUid === req.user.uid,
        isAdmin: admin
      };
    }
    return {
      entry,
      allowed: admin || entry.bot.ownerUid === req.user.uid,
      isAdmin: admin
    };
  }
  async function checkOwnerSubscription(uid, email, authHeader) {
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
  async function processIncomingMessagePipeline(params) {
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
      authHeader
    } = params;
    const dedupeId = `${bot.platform}:${bot.id}:${platformMessageId}`;
    if (runtimeVault.hasProcessedMessage(dedupeId)) {
      return;
    }
    runtimeVault.markMessageProcessed(dedupeId);
    const customerId = buildCustomerId(bot.id, platformUserId);
    const messageId = `msg_${Date.now()}_${crypto6.randomBytes(4).toString("hex")}`;
    const useDirectFirestore = Boolean(authHeader) && (IS_SERVERLESS3 || !hasActiveWsClient(bot.ownerUid));
    let persistedDirect = false;
    if (useDirectFirestore) {
      persistedDirect = await persistIncomingMessageToFirestore({
        ownerUid: bot.ownerUid,
        botId: bot.id,
        platform: bot.platform,
        customerId,
        platformUserId,
        platformName,
        username: username || "",
        avatarUrl: avatarUrl || "",
        messageId,
        platformMessageId,
        messageType,
        text,
        mediaUrl: mediaUrl || "",
        fileName: fileName || "",
        timestampIso,
        isCustomerInitiated: true,
        authHeader
      });
    }
    if (!persistedDirect) {
      const pendingEvent = runtimeVault.queuePendingEvent({
        type: "incoming_message",
        payload: {
          ownerUid: bot.ownerUid,
          botId: bot.id,
          platform: bot.platform,
          customerId,
          platformUserId,
          platformName,
          username: username || "",
          avatarUrl: avatarUrl || "",
          messageId,
          platformMessageId,
          messageType,
          text,
          mediaUrl: mediaUrl || "",
          fileName: fileName || "",
          timestampIso,
          lastIncomingAt: timestampIso
        }
      });
      broadcastToClients(bot.ownerUid, {
        type: "inbox:incoming",
        syncEventId: pendingEvent.id,
        data: pendingEvent.payload
      });
    }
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
      baseUrl: runtimeVault.getOwnerBaseUrl(bot.ownerUid) || resolvePublicBaseUrl()
    }).catch((err) => {
      console.warn("Owner notification dispatch notice:", err);
    });
    const ownerSub = await checkOwnerSubscription(bot.ownerUid, void 0, authHeader);
    const shouldRunFlows = bot.platform === "facebook" ? bot.permissions?.allowFlows === true : bot.permissions?.allowFlows !== false;
    if (shouldRunFlows && ownerSub.active) {
      const flows = await resolveFlowsForBot(bot);
      for (const flow of flows) {
        try {
          const pendingOutPersists = [];
          const result = await executeFlow(flow, {
            bot,
            plainToken,
            platformUserId,
            customerId,
            incomingText: text,
            onOutgoingMessage: (outMsg) => {
              const outId = `msg_${Date.now()}_${crypto6.randomBytes(4).toString("hex")}`;
              const outIso = (/* @__PURE__ */ new Date()).toISOString();
              const outPayload = {
                ownerUid: bot.ownerUid,
                botId: bot.id,
                platform: bot.platform,
                customerId,
                platformUserId,
                messageId: outId,
                platformMessageId: outMsg.platformMessageId || "",
                senderType: "flow",
                messageType: outMsg.messageType,
                text: outMsg.text || "",
                mediaUrl: outMsg.mediaUrl || "",
                status: outMsg.status,
                errorMessage: outMsg.errorMessage || "",
                timestampIso: outIso
              };
              if (useDirectFirestore) {
                pendingOutPersists.push(
                  persistOutgoingMessageToFirestore({ ...outPayload, authHeader }).then((ok) => {
                    if (!ok) {
                      runtimeVault.queuePendingEvent({ type: "outgoing_message", payload: outPayload });
                    }
                    return ok;
                  })
                );
              } else {
                const outEvt = runtimeVault.queuePendingEvent({
                  type: "outgoing_message",
                  payload: outPayload
                });
                broadcastToClients(bot.ownerUid, {
                  type: "inbox:outgoing",
                  syncEventId: outEvt.id,
                  data: outEvt.payload
                });
              }
            }
          });
          if (pendingOutPersists.length > 0) {
            await Promise.all(pendingOutPersists);
          }
          if (result.executed) {
            const executedAt = (/* @__PURE__ */ new Date()).toISOString();
            let flowSaved = false;
            if (useDirectFirestore) {
              flowSaved = await persistFlowExecutedToFirestore(flow.id, executedAt, authHeader);
            }
            if (!flowSaved) {
              const flowEvt = runtimeVault.queuePendingEvent({
                type: "flow_executed",
                payload: {
                  ownerUid: bot.ownerUid,
                  flowId: flow.id,
                  executedAt
                }
              });
              broadcastToClients(bot.ownerUid, {
                type: "flow:executed",
                syncEventId: flowEvt.id,
                data: flowEvt.payload
              });
            }
          }
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          let errSaved = false;
          if (useDirectFirestore) {
            errSaved = await persistErrorLogToFirestore({
              ownerUid: bot.ownerUid,
              source: "flow",
              botId: bot.id,
              severity: "error",
              message: `Flow "${flow.name}" execution error`,
              details: detail,
              authHeader
            });
          }
          if (!errSaved) {
            const errEvt = runtimeVault.queuePendingEvent({
              type: "error_log",
              payload: {
                ownerUid: bot.ownerUid,
                source: "flow",
                botId: bot.id,
                severity: "error",
                message: `Flow "${flow.name}" execution error`,
                details: detail
              }
            });
            broadcastToClients(bot.ownerUid, {
              type: "system:error_log",
              syncEventId: errEvt.id,
              data: errEvt.payload
            });
          }
        }
      }
    }
  }
  async function processTelegramUpdate(bot, plainToken, update, authHeader) {
    const updateId = String(update.update_id || "");
    const msg = update.message || update.edited_message;
    const callback = update.callback_query;
    if (callback) {
      const from2 = callback.from;
      const cbMsg = callback.message;
      const chat2 = cbMsg?.chat;
      const chatId2 = chat2?.id ? String(chat2.id) : from2?.id ? String(from2.id) : "";
      if (!chatId2) return;
      const name = [from2?.first_name, from2?.last_name].filter(Boolean).join(" ") || "Telegram User";
      await processIncomingMessagePipeline({
        bot,
        plainToken,
        platformUserId: chatId2,
        platformName: name,
        username: from2?.username ? `@${String(from2.username)}` : "",
        platformMessageId: `cb_${updateId}`,
        messageType: "text",
        text: String(callback.data || "[Button Action]"),
        timestampIso: (/* @__PURE__ */ new Date()).toISOString(),
        authHeader
      });
      return;
    }
    if (!msg) return;
    const chat = msg.chat;
    const from = msg.from;
    const chatId = chat?.id ? String(chat.id) : "";
    if (!chatId) return;
    const platformName = [from?.first_name, from?.last_name].filter(Boolean).join(" ") || String(chat?.title || chat?.username || `User ${chatId}`);
    const username = from?.username ? `@${String(from.username)}` : "";
    const rawText = String(msg.text || msg.caption || "").trim();
    if (rawText) {
      const linked = runtimeVault.consumeNotificationLinkCode(rawText, "telegram");
      if (linked && (!linked.botId || linked.botId === bot.id)) {
        const tgPerm = await isTelegramOwnerNotifyPermitted(linked.ownerUid, authHeader);
        if (!tgPerm.permitted) {
          await sendTelegramMessage(plainToken, chatId, {
            messageType: "text",
            text: tgPerm.reason || "Telegram Owner Notifications are currently disabled by Administrator."
          });
          return;
        }
        const curCfg = runtimeVault.getNotificationConfig(linked.ownerUid);
        runtimeVault.setNotificationConfig(linked.ownerUid, {
          ...curCfg,
          telegramEnabled: true,
          telegramChatId: chatId,
          telegramBotId: bot.id,
          telegramUsername: username || platformName
        });
        await sendTelegramMessage(plainToken, chatId, {
          messageType: "text",
          text: `ForeverBot linked! Real-time customer notifications will now be sent to this Telegram account (Chat ID: ${chatId}).`
        });
        return;
      }
    }
    let messageType = "text";
    let text = String(msg.text || msg.caption || "");
    let mediaUrl = "";
    let fileName = "";
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      messageType = "image";
      const largest = msg.photo[msg.photo.length - 1];
      if (largest?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(largest.file_id))}`;
      }
      if (!text) text = "[Photo]";
    } else if (msg.audio || msg.voice) {
      messageType = "audio";
      const audioObj = msg.audio || msg.voice;
      if (audioObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(audioObj.file_id))}`;
      }
      fileName = String(audioObj?.file_name || "voice-note.ogg");
      if (!text) text = `[Audio: ${fileName}]`;
    } else if (msg.document) {
      messageType = "file";
      const docObj = msg.document;
      if (docObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(docObj.file_id))}`;
      }
      fileName = String(docObj?.file_name || "document");
      if (!text) text = `[File: ${fileName}]`;
    } else if (msg.video || msg.video_note || msg.animation) {
      messageType = "file";
      const vidObj = msg.video || msg.video_note || msg.animation;
      if (vidObj?.file_id) {
        mediaUrl = `/api/media/telegram/${encodeURIComponent(bot.id)}/${encodeURIComponent(String(vidObj.file_id))}`;
      }
      fileName = String(vidObj?.file_name || "video.mp4");
      if (!text) text = `[Video: ${fileName}]`;
    } else if (msg.sticker) {
      const stickerObj = msg.sticker;
      const emoji = String(stickerObj?.emoji || "");
      text = `[Sticker ${emoji}]`.trim();
    } else if (msg.location) {
      const loc = msg.location;
      text = `[Location: ${loc.latitude ?? ""}, ${loc.longitude ?? ""}]`;
    } else if (msg.contact) {
      const c = msg.contact;
      text = `[Contact: ${c.first_name || ""} ${c.phone_number || ""}]`.trim();
    }
    if (!text) {
      text = "[Unsupported Telegram Message]";
    }
    const msgDateSec = typeof msg.date === "number" ? msg.date : Math.floor(Date.now() / 1e3);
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
      timestampIso: new Date(msgDateSec * 1e3).toISOString(),
      authHeader
    });
  }
  app.get("/api/health", (_req, res) => {
    const bots = runtimeVault.getAllBots();
    res.json({
      ok: true,
      service: "FOREVER BOT API",
      runtime: IS_SERVERLESS3 ? "vercel-serverless" : "node-server",
      uptimeSeconds: Math.floor(process.uptime()),
      activeBotsInVault: bots.filter((b) => b.bot.status === "connected").length,
      totalBotsInVault: bots.length,
      wsClients: getWsClientCount(),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/public/maintenance", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const maintenance = await getEffectiveMaintenanceConfig(void 0, true);
    res.json({ ok: true, maintenance });
  });
  app.use("/api", (req, res, next) => {
    if (req.path.startsWith("/webhooks/")) {
      webhookLimiter(req, res, next);
      return;
    }
    apiLimiter(req, res, next);
  });
  app.post("/api/security/report-auth", (req, res) => {
    const { type, email, message } = req.body || {};
    const eventType = type === "login_success" ? "login_success" : "login_failed";
    emitSecurityEvent({
      type: eventType,
      severity: eventType === "login_failed" ? "warning" : "info",
      email: String(email || "").slice(0, 254),
      ipAddress: getClientIp(req),
      userAgent: String(req.headers["user-agent"] || "").slice(0, 280),
      route: "/login",
      message: String(message || (eventType === "login_failed" ? "Failed login attempt" : "User signed in")).slice(0, 400)
    });
    res.json({ ok: true });
  });
  mountEmailAuthRoutes(app, createRateLimiter);
  app.post("/api/auth/session-heartbeat", requireAuth, async (req, res) => {
    try {
      const { displayName, isNewLogin } = req.body || {};
      const sid = req.sessionId || `sess_${crypto6.createHash("sha256").update(`${req.user.uid}:${getClientIp(req)}`).digest("hex").slice(0, 20)}`;
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const existing = runtimeVault.getAllSessions().find((s) => s.id === sid);
      const session = {
        id: sid,
        uid: req.user.uid,
        email: req.user.email || "",
        displayName: String(displayName || existing?.displayName || req.user.email || "").slice(0, 120),
        ipAddress: getClientIp(req),
        userAgent: String(req.headers["user-agent"] || "").slice(0, 280),
        isRevoked: false,
        lastSeenAt: nowIso,
        createdAtIso: existing?.createdAtIso || nowIso
      };
      runtimeVault.upsertSession(session);
      void saveUserSessionToFirestore(session, req.headers.authorization);
      if (isNewLogin || !existing) {
        emitSecurityEvent(
          {
            type: "login_success",
            severity: "info",
            uid: req.user.uid,
            email: req.user.email || "",
            ipAddress: session.ipAddress,
            userAgent: session.userAgent,
            route: "/api/auth/session-heartbeat",
            message: `Signed in session active (${req.user.email || req.user.uid})`
          },
          req.headers.authorization
        );
      }
      const maint = await getEffectiveMaintenanceConfig(req.headers.authorization);
      res.json({
        ok: true,
        sessionId: sid,
        maintenanceEnabled: maint.enabled
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Session heartbeat failed"
      });
    }
  });
  app.post(
    "/api/assets/upload",
    uploadLimiter,
    requireAuth,
    enforceNotUnderMaintenance,
    async (req, res) => {
      try {
        const { mimeType, dataBase64, fileName, purpose } = req.body || {};
        const resolvedPurpose = purpose === "bank_logo" || purpose === "maintenance_logo" || purpose === "maintenance_bg" || purpose === "saved_note_image" ? purpose : "payment_screenshot";
        if (resolvedPurpose !== "payment_screenshot" && resolvedPurpose !== "saved_note_image") {
          const admin = await isCallerAdmin(req.user, req.headers.authorization);
          if (!admin) {
            emitSecurityEvent(
              {
                type: "unauthorized_access",
                severity: "warning",
                uid: req.user.uid,
                email: req.user.email || "",
                ipAddress: getClientIp(req),
                route: "/api/assets/upload",
                message: `Non-admin attempted privileged ${resolvedPurpose} asset upload`
              },
              req.headers.authorization
            );
            res.status(403).json({ ok: false, error: "Only Administrators can upload branding assets." });
            return;
          }
        }
        const cleanMime = String(mimeType || "").toLowerCase().trim();
        if (!ALLOWED_IMAGE_ASSET_MIMES.has(cleanMime)) {
          emitSecurityEvent(
            {
              type: "suspicious_activity",
              severity: "warning",
              uid: req.user.uid,
              email: req.user.email || "",
              ipAddress: getClientIp(req),
              route: "/api/assets/upload",
              message: `Rejected unsupported upload MIME type: ${cleanMime || "unknown"}`
            },
            req.headers.authorization
          );
          res.status(400).json({
            ok: false,
            error: "Only PNG, JPEG, WEBP, and GIF images are allowed."
          });
          return;
        }
        const rawB64 = String(dataBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
        if (!rawB64 || rawB64.length > 88e4) {
          res.status(400).json({
            ok: false,
            error: "Image size must be under 650 KB after compression."
          });
          return;
        }
        const buf = Buffer.from(rawB64, "base64");
        if (!matchesImageMagicBytes(buf, cleanMime)) {
          emitSecurityEvent(
            {
              type: "suspicious_activity",
              severity: "critical",
              uid: req.user.uid,
              email: req.user.email || "",
              ipAddress: getClientIp(req),
              route: "/api/assets/upload",
              message: `Magic-byte signature mismatch on uploaded image (${cleanMime})`
            },
            req.headers.authorization
          );
          res.status(400).json({
            ok: false,
            error: "Invalid or corrupted image file signature."
          });
          return;
        }
        const assetId = `ast_${Date.now()}_${crypto6.randomBytes(5).toString("hex")}`;
        const saved = await saveMediaAssetToFirestore(
          {
            id: assetId,
            ownerUid: req.user.uid,
            mimeType: cleanMime,
            dataBase64: rawB64,
            fileName: String(fileName || "image").slice(0, 180),
            purpose: resolvedPurpose
          },
          req.headers.authorization
        );
        if (!saved) {
          res.status(500).json({
            ok: false,
            error: "Could not persist image asset to database. Please try again."
          });
          return;
        }
        res.json({
          ok: true,
          assetId,
          url: `/api/assets/${assetId}`
        });
      } catch (error) {
        res.status(500).json({
          ok: false,
          error: error instanceof Error ? error.message : "Asset upload failed"
        });
      }
    }
  );
  app.get("/api/assets/:assetId", async (req, res) => {
    try {
      const assetId = String(req.params.assetId || "").trim();
      if (!/^[a-zA-Z0-9_\-]{4,128}$/.test(assetId)) {
        res.status(400).json({ ok: false, error: "Invalid asset ID" });
        return;
      }
      const authHeader = req.headers.authorization;
      const asset = await fetchMediaAssetFromFirestore(assetId, authHeader);
      if (!asset || !ALLOWED_IMAGE_ASSET_MIMES.has(asset.mimeType)) {
        res.status(404).json({ ok: false, error: "Asset not found" });
        return;
      }
      if (asset.purpose === "payment_screenshot" || asset.purpose === "saved_note_image") {
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
          res.status(401).json({ ok: false, error: "Authentication required to view this private image." });
          return;
        }
        const verifier = hooks.verifyToken;
        try {
          const identity = verifier ? await verifier(authHeader.slice("Bearer ".length).trim()) : await (await Promise.resolve().then(() => (init_firebaseAuthMiddleware(), firebaseAuthMiddleware_exports))).verifyFirebaseJwtWithGoogleCerts(
            authHeader.slice("Bearer ".length).trim()
          );
          if (asset.purpose === "saved_note_image") {
            if (asset.ownerUid !== identity.uid) {
              res.status(403).json({ ok: false, error: "Forbidden" });
              return;
            }
          } else {
            const admin = await isCallerAdmin(identity, authHeader);
            if (!admin && asset.ownerUid !== identity.uid) {
              res.status(403).json({ ok: false, error: "Forbidden" });
              return;
            }
          }
        } catch {
          res.status(401).json({ ok: false, error: "Invalid authentication token." });
          return;
        }
      }
      const buf = Buffer.from(asset.dataBase64, "base64");
      res.setHeader("Content-Type", asset.mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox;");
      res.setHeader(
        "Cache-Control",
        asset.purpose === "payment_screenshot" || asset.purpose === "saved_note_image" ? "private, max-age=300" : "public, max-age=86400"
      );
      res.send(buf);
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to load asset"
      });
    }
  });
  app.post("/api/upload", uploadLimiter, requireAuth, enforceNotUnderMaintenance, (req, res) => {
    upload.single("file")(req, res, (err) => {
      if (err) {
        emitSecurityEvent(
          {
            type: "suspicious_activity",
            severity: "warning",
            uid: req.user?.uid,
            email: req.user?.email,
            ipAddress: getClientIp(req),
            route: "/api/upload",
            message: err instanceof Error ? err.message : "Disallowed upload rejected"
          },
          req.headers.authorization
        );
        res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Upload rejected" });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: "No file uploaded" });
        return;
      }
      const baseUrl = resolvePublicBaseUrl(req);
      let fileBase64 = "";
      if (req.file.size <= 3.5 * 1024 * 1024) {
        try {
          fileBase64 = fs6.readFileSync(req.file.path).toString("base64");
        } catch {
          fileBase64 = "";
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
        fileBase64
      });
    });
  });
  app.get("/api/media/telegram/:botId/:fileId", async (req, res) => {
    try {
      const botId = String(req.params.botId || "").trim();
      const fileId = String(req.params.fileId || "").trim();
      if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(botId) || !/^[a-zA-Z0-9_\-]{4,256}$/.test(fileId)) {
        res.status(400).json({ ok: false, error: "Invalid media identifier." });
        return;
      }
      const entry = await resolveBotEntry(botId);
      if (!entry) {
        res.status(404).json({ ok: false, error: "Bot not found in active vault" });
        return;
      }
      const streamUrl = await getTelegramFileStreamUrl(entry.plainToken, fileId);
      if (!streamUrl) {
        res.status(404).json({ ok: false, error: "Telegram file not found" });
        return;
      }
      const upstream = await fetch(streamUrl, { signal: AbortSignal.timeout(15e3) });
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ ok: false, error: "Failed to download Telegram media" });
        return;
      }
      const rawCt = (upstream.headers.get("content-type") || "application/octet-stream").toLowerCase();
      const safeCt = rawCt.includes("html") || rawCt.includes("svg") || rawCt.includes("javascript") || rawCt.includes("xml") ? "application/octet-stream" : rawCt;
      res.setHeader("Content-Type", safeCt);
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (!safeCt.startsWith("image/") && !safeCt.startsWith("audio/") && !safeCt.startsWith("video/")) {
        res.setHeader("Content-Disposition", "attachment");
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Media proxy failed" });
    }
  });
  app.post("/api/sync/bootstrap", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const { bots, flows, userProfile, authoritativeBots } = req.body;
      if (userProfile && userProfile.uid === req.user.uid) {
        runtimeVault.setUserProfile(userProfile);
      }
      runtimeVault.setOwnerBaseUrl(req.user.uid, resolvePublicBaseUrl(req));
      let loadedBots = 0;
      const activeBotIds = [];
      if (Array.isArray(bots)) {
        for (const bot of bots) {
          if (!bot?.id) continue;
          if (bot.ownerUid && bot.ownerUid !== req.user.uid) continue;
          activeBotIds.push(bot.id);
          if (!bot.encryptedToken) continue;
          try {
            const plain = decryptToken(bot.encryptedToken);
            runtimeVault.setBot(bot, plain);
            loadedBots++;
          } catch (err) {
            const existing = runtimeVault.getBot(bot.id);
            if (existing?.plainToken && existing.bot.ownerUid === req.user.uid) {
              runtimeVault.setBot(bot, existing.plainToken);
              loadedBots++;
            } else {
              console.warn(`Could not decrypt token for bot ${bot.id}:`, err);
            }
          }
        }
        if (authoritativeBots === true) {
          runtimeVault.reconcileOwnerBots(req.user.uid, activeBotIds);
        }
      }
      if (Array.isArray(flows)) {
        runtimeVault.syncFlowsForOwner(req.user.uid, flows);
      }
      const pendingEvents = runtimeVault.drainPendingEventsForOwner(req.user.uid);
      res.json({
        ok: true,
        loadedBots,
        loadedFlows: Array.isArray(flows) ? flows.length : 0,
        pendingEvents
      });
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Bootstrap failed" });
    }
  });
  app.post("/api/sync/user-profile", requireAuth, async (req, res) => {
    try {
      const { profile } = req.body || {};
      if (!profile || !profile.uid) {
        res.status(400).json({ ok: false, error: "Invalid user profile payload." });
        return;
      }
      const admin = await isCallerAdmin(req.user, req.headers.authorization);
      if (profile.uid !== req.user.uid && !admin) {
        emitSecurityEvent(
          {
            type: "unauthorized_access",
            severity: "warning",
            uid: req.user.uid,
            email: req.user.email || "",
            ipAddress: getClientIp(req),
            route: "/api/sync/user-profile",
            message: "Attempted to sync another user profile"
          },
          req.headers.authorization
        );
        res.status(403).json({ ok: false, error: "Forbidden" });
        return;
      }
      if (!admin) {
        const remote = await fetchUserProfileFromFirestore(req.user.uid, req.headers.authorization);
        if (remote) {
          runtimeVault.setUserProfile(remote);
          res.json({ ok: true });
          return;
        }
      }
      runtimeVault.setUserProfile(profile);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Sync failed" });
    }
  });
  app.post("/api/sync/poll", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const { bots, flows, offsets } = req.body;
      if (Array.isArray(flows)) {
        runtimeVault.syncFlowsForOwner(req.user.uid, flows);
      }
      const nextOffsets = { ...offsets || {} };
      let processedCount = 0;
      if (Array.isArray(bots)) {
        for (const bot of bots) {
          if (!bot?.id || bot.platform !== "telegram" || bot.status !== "connected" || bot.syncMode !== "polling" || !bot.encryptedToken) {
            continue;
          }
          if (bot.ownerUid !== req.user.uid) continue;
          if (!runtimeVault.acquirePollLock(bot.id, 8e3)) {
            continue;
          }
          try {
            let plainToken = runtimeVault.getBot(bot.id)?.plainToken || "";
            if (!plainToken) {
              try {
                plainToken = decryptToken(bot.encryptedToken);
                runtimeVault.setBot(bot, plainToken);
              } catch {
                continue;
              }
            }
            const knownOffset = nextOffsets[bot.id] ?? runtimeVault.getBot(bot.id)?.lastTelegramUpdateId;
            const updates = await fetchTelegramUpdates(
              plainToken,
              knownOffset ? knownOffset + 1 : void 0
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
            if (!msg.includes("terminated by other getUpdates")) {
              console.warn(`Sync poll notice (${bot.name}): ${msg}`);
              emitSecurityEvent(
                {
                  type: "api_error",
                  severity: "warning",
                  uid: req.user.uid,
                  email: req.user.email || "",
                  route: "/api/sync/poll",
                  message: `Telegram polling error on ${bot.name}: ${msg}`
                },
                req.headers.authorization
              );
            }
          } finally {
            runtimeVault.releasePollLock(bot.id);
          }
        }
      }
      const pendingEvents = runtimeVault.drainPendingEventsForOwner(req.user.uid);
      res.json({ ok: true, processedCount, offsets: nextOffsets, pendingEvents });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Poll failed"
      });
    }
  });
  app.post("/api/sync/flows", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    const { flows } = req.body;
    if (Array.isArray(flows)) {
      runtimeVault.syncFlowsForOwner(req.user.uid, flows);
    }
    res.json({ ok: true, count: Array.isArray(flows) ? flows.length : 0 });
  });
  app.post("/api/sync/ack", requireAuth, async (req, res) => {
    const { eventIds } = req.body;
    if (Array.isArray(eventIds)) {
      for (const id of eventIds) {
        runtimeVault.ackPendingEvent(id, req.user.uid);
      }
    }
    res.json({ ok: true });
  });
  app.get("/api/notifications/config", requireAuth, async (req, res) => {
    try {
      const uid = req.user.uid;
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
        knownViberSubscribers
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to load notification configuration."
      });
    }
  });
  app.post("/api/notifications/config", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const uid = req.user.uid;
      runtimeVault.setOwnerBaseUrl(uid, resolvePublicBaseUrl(req));
      const body = req.body || {};
      if (body.telegramEnabled === true) {
        const tgPerm = await isTelegramOwnerNotifyPermitted(uid, req.headers.authorization);
        if (!tgPerm.permitted) {
          res.status(403).json({
            ok: false,
            error: tgPerm.reason || "Telegram Owner Notifications are disabled by Administrator."
          });
          return;
        }
      }
      const prev = runtimeVault.getNotificationConfig(uid);
      const updated = runtimeVault.setNotificationConfig(uid, {
        ...prev,
        ...body,
        ownerUid: uid
      });
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      res.json({
        ok: true,
        config: updated,
        devices,
        status
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to save notification configuration."
      });
    }
  });
  app.post("/api/notifications/link-code", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const uid = req.user.uid;
      const { channel, botId } = req.body || {};
      if (channel !== "telegram" && channel !== "viber") {
        res.status(400).json({ ok: false, error: "Channel must be telegram or viber." });
        return;
      }
      if (channel === "telegram") {
        const tgPerm = await isTelegramOwnerNotifyPermitted(uid, req.headers.authorization);
        if (!tgPerm.permitted) {
          res.status(403).json({
            ok: false,
            error: tgPerm.reason || "Telegram Owner Notifications are disabled by Administrator."
          });
          return;
        }
      }
      if (botId) {
        const entry2 = runtimeVault.getBot(botId);
        if (entry2 && entry2.bot.ownerUid !== uid) {
          res.status(403).json({ ok: false, error: "Forbidden: You do not own this bot." });
          return;
        }
      }
      const entry = runtimeVault.createNotificationLinkCode(uid, channel, botId?.trim() || void 0);
      const selectedBot = entry.botId ? runtimeVault.getBot(entry.botId)?.bot : runtimeVault.getBotsByOwner(uid).find((b) => b.bot.platform === channel && b.bot.status === "connected")?.bot;
      const cleanHandle = (selectedBot?.botUsername || "").replace(/^@+/, "");
      const deepLinkUrl = channel === "telegram" && cleanHandle ? `https://t.me/${cleanHandle}?start=${entry.code}` : "";
      res.json({
        ok: true,
        code: entry.code,
        channel,
        expiresAtIso: new Date(entry.expiresAtMs).toISOString(),
        commandText: channel === "telegram" ? `/start ${entry.code}` : entry.code,
        deepLinkUrl,
        botName: selectedBot?.name || ""
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to generate notification link code."
      });
    }
  });
  app.post("/api/notifications/fcm/register", requireAuth, async (req, res) => {
    try {
      const uid = req.user.uid;
      runtimeVault.setOwnerBaseUrl(uid, resolvePublicBaseUrl(req));
      const { token, deviceLabel, platform } = req.body || {};
      const cleanToken = String(token || "").trim();
      if (!cleanToken || cleanToken.length < 24 || cleanToken.length > 4096) {
        res.status(400).json({ ok: false, error: "Valid FCM registration token is required." });
        return;
      }
      const ua = String(req.headers["user-agent"] || "").slice(0, 260);
      const inferredPlatform = platform === "android" || platform === "web" || platform === "desktop" ? platform : /android/i.test(ua) ? "android" : /mobile|iphone|ipad/i.test(ua) ? "web" : "desktop";
      const device = runtimeVault.upsertFcmDevice({
        ownerUid: uid,
        token: cleanToken,
        deviceLabel: deviceLabel?.trim() || (inferredPlatform === "android" ? "Android Device" : "Browser Device"),
        platform: inferredPlatform,
        userAgent: ua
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
        error: error instanceof Error ? error.message : "Failed to register push device."
      });
    }
  });
  app.delete("/api/notifications/fcm/devices/:deviceId", requireAuth, async (req, res) => {
    try {
      const uid = req.user.uid;
      const deviceId = String(req.params.deviceId || "").trim();
      if (!/^[a-zA-Z0-9_\-]{4,128}$/.test(deviceId)) {
        res.status(400).json({ ok: false, error: "Invalid device ID." });
        return;
      }
      const removed = runtimeVault.removeFcmDevice(deviceId, uid);
      if (!removed) {
        res.status(404).json({ ok: false, error: "Registered push device not found." });
        return;
      }
      const devices = runtimeVault.getFcmDevicesForOwner(uid).map((d) => d.record);
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      res.json({ ok: true, devices, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to remove push device."
      });
    }
  });
  app.post("/api/notifications/test", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const uid = req.user.uid;
      const baseUrl = resolvePublicBaseUrl(req);
      runtimeVault.setOwnerBaseUrl(uid, baseUrl);
      const { channel } = req.body || {};
      const targetChannel = channel === "telegram" || channel === "viber" || channel === "fcm" || channel === "all" ? channel : "all";
      const report = await sendTestOwnerNotification({
        ownerUid: uid,
        channel: targetChannel,
        baseUrl,
        authHeader: req.headers.authorization
      });
      const status = await buildNotificationChannelStatus(uid, req.headers.authorization);
      res.json({ ok: report.ok, results: report.results, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to run notification test."
      });
    }
  });
  app.post("/api/bots/verify", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const { botId, name, platform, token, encryptedToken, syncMode, webhookBaseUrl } = req.body || {};
      if (!botId || !/^[a-zA-Z0-9_\-]{1,128}$/.test(botId)) {
        res.status(400).json({ ok: false, error: "Invalid bot ID format." });
        return;
      }
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: You do not own this bot." });
        return;
      }
      const isAdminCaller = await isCallerAdmin(req.user, req.headers.authorization);
      const [fsBots, vaultBots] = await Promise.all([
        fetchUserBotsFromFirestore(req.user.uid, req.headers.authorization),
        Promise.resolve(runtimeVault.getBotsByOwner(req.user.uid))
      ]);
      const mergedBotsMap = /* @__PURE__ */ new Map();
      for (const b of fsBots) mergedBotsMap.set(b.id, b);
      for (const v of vaultBots) mergedBotsMap.set(v.bot.id, v.bot);
      let plainToken = token?.trim() || "";
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken && ownership.entry) {
        plainToken = ownership.entry.plainToken;
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: "Bot API token is required." });
        return;
      }
      const testResult = platform === "telegram" ? await testTelegramBot(plainToken) : await testViberBot(plainToken);
      if (!testResult.ok) {
        emitSecurityEvent(
          {
            type: "api_error",
            severity: "warning",
            uid: req.user.uid,
            email: req.user.email || "",
            route: "/api/bots/verify",
            message: `${platform} bot verification failed: ${testResult.error || "Invalid token"}`
          },
          req.headers.authorization
        );
        res.status(400).json({ ok: false, error: testResult.error });
        return;
      }
      const existingSameBot = !mergedBotsMap.has(botId) && testResult.platformId ? Array.from(mergedBotsMap.values()).find(
        (b) => b.platform === platform && Boolean(b.botPlatformId) && b.botPlatformId === testResult.platformId
      ) : void 0;
      const effectiveBotId = existingSameBot ? existingSameBot.id : botId;
      const reusedExistingBot = Boolean(existingSameBot);
      const isNewBot = !mergedBotsMap.has(effectiveBotId);
      if (!isAdminCaller && isNewBot) {
        const sub = await checkOwnerSubscription(
          req.user.uid,
          req.user.email,
          req.headers.authorization
        );
        const viberCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === "viber"
        ).length;
        const telegramCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === "telegram"
        ).length;
        if (platform === "viber" && viberCount >= sub.maxViberBots) {
          res.status(403).json({
            ok: false,
            error: `\u101E\u1004\u1037\u103A Plan (${sub.planName}) \u1010\u103D\u1004\u103A Viber Bot \u1021\u1019\u103B\u102C\u1038\u1006\u102F\u1036\u1038 ${sub.maxViberBots} \u1001\u102F\u101E\u102C \u1011\u100A\u1037\u103A\u101E\u103D\u1004\u103A\u1038\u1001\u103D\u1004\u1037\u103A\u1015\u103C\u102F\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B Plan \u1019\u103C\u103E\u1004\u1037\u103A\u1010\u1004\u103A\u101B\u1014\u103A Payments & Plans \u1005\u102C\u1019\u103B\u1000\u103A\u1014\u103E\u102C\u1019\u103E \u1004\u103D\u1031\u1015\u1031\u1038\u1001\u103B\u1031\u1010\u1031\u102C\u1004\u103A\u1038\u1006\u102D\u102F\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u101E\u100A\u103A\u104B`
          });
          return;
        }
        if (platform === "telegram" && telegramCount >= sub.maxTelegramBots) {
          res.status(403).json({
            ok: false,
            error: `\u101E\u1004\u1037\u103A Plan (${sub.planName}) \u1010\u103D\u1004\u103A Telegram Bot \u1021\u1019\u103B\u102C\u1038\u1006\u102F\u1036\u1038 ${sub.maxTelegramBots} \u1001\u102F\u101E\u102C \u1011\u100A\u1037\u103A\u101E\u103D\u1004\u103A\u1038\u1001\u103D\u1004\u1037\u103A\u1015\u103C\u102F\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B Plan \u1019\u103C\u103E\u1004\u1037\u103A\u1010\u1004\u103A\u101B\u1014\u103A Payments & Plans \u1005\u102C\u1019\u103B\u1000\u103A\u1014\u103E\u102C\u1019\u103E \u1004\u103D\u1031\u1015\u1031\u1038\u1001\u103B\u1031\u1010\u1031\u102C\u1004\u103A\u1038\u1006\u102D\u102F\u1014\u102D\u102F\u1004\u103A\u1015\u102B\u101E\u100A\u103A\u104B`
          });
          return;
        }
        if (mergedBotsMap.size >= sub.maxBots) {
          res.status(403).json({
            ok: false,
            error: `\u101E\u1004\u1037\u103A\u1021\u1000\u1031\u102C\u1004\u1037\u103A Plan \u1010\u103D\u1004\u103A Bot \u1005\u102F\u1005\u102F\u1015\u1031\u102B\u1004\u103A\u1038 \u1021\u1019\u103B\u102C\u1038\u1006\u102F\u1036\u1038 ${sub.maxBots} \u1001\u102F\u101E\u102C \u1011\u100A\u1037\u103A\u101E\u103D\u1004\u103A\u1038\u1001\u103D\u1004\u1037\u103A\u1015\u103C\u102F\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B`
          });
          return;
        }
      }
      const resolvedMode = platform === "viber" ? "webhook" : syncMode || "polling";
      const baseUrl = (webhookBaseUrl || resolvePublicBaseUrl(req)).replace(/\/+$/, "");
      const targetWebhookUrl = `${baseUrl}/api/webhooks/${platform}/${effectiveBotId}`;
      let webhookStatus = resolvedMode === "polling" ? "polling" : "unset";
      let webhookError = "";
      let activeWebhookUrl = testResult.webhookUrl || "";
      let reachability = null;
      if (platform === "telegram") {
        if (resolvedMode === "polling") {
          await deleteTelegramWebhook(plainToken);
          webhookStatus = "polling";
          activeWebhookUrl = "";
        } else {
          reachability = await diagnoseWebhookReachability(baseUrl);
          if (!reachability.reachable && reachability.blockedByAuthProxy) {
            webhookStatus = "error";
            webhookError = reachability.reason || "Preview URL blocks external webhooks.";
          } else if (targetWebhookUrl.startsWith("https://")) {
            const secretToken = deriveTelegramSecretToken(effectiveBotId);
            const wh = await setTelegramWebhook(plainToken, targetWebhookUrl, secretToken);
            if (wh.ok) {
              webhookStatus = "active";
              activeWebhookUrl = targetWebhookUrl;
            } else {
              webhookStatus = "error";
              webhookError = wh.error || "Webhook registration failed";
            }
          } else {
            webhookStatus = "pending";
            activeWebhookUrl = targetWebhookUrl;
            webhookError = reachability.reason || "";
          }
        }
      } else if (platform === "viber") {
        reachability = await diagnoseWebhookReachability(baseUrl);
        if (reachability.blockedByAuthProxy) {
          webhookStatus = "error";
          webhookError = reachability.reason || "Preview URL blocks external Viber webhooks.";
        } else if (targetWebhookUrl.startsWith("https://")) {
          const wh = await setViberWebhook(plainToken, targetWebhookUrl);
          if (wh.ok) {
            webhookStatus = "active";
            activeWebhookUrl = targetWebhookUrl;
          } else {
            webhookStatus = "error";
            webhookError = wh.error || "Viber webhook registration failed";
          }
        } else {
          webhookStatus = "pending";
          activeWebhookUrl = targetWebhookUrl;
          webhookError = reachability.reason || "";
        }
      }
      const newEncrypted = encryptToken(plainToken);
      const tokenMasked = maskToken(plainToken);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const botRecord = {
        id: effectiveBotId,
        ownerUid: ownership.entry?.bot.ownerUid || existingSameBot?.ownerUid || req.user.uid,
        name: name || testResult.displayName || existingSameBot?.name || `${platform} Bot`,
        platform,
        status: "connected",
        encryptedToken: newEncrypted,
        tokenMasked,
        botUsername: testResult.username || "",
        botPlatformId: testResult.platformId || "",
        webhookUrl: activeWebhookUrl || targetWebhookUrl,
        webhookStatus,
        syncMode: resolvedMode,
        lastSyncAt: nowIso,
        lastError: webhookError,
        healthStatus: webhookStatus === "error" ? "webhook_error" : "connected",
        lastCheckedAt: nowIso,
        healthErrorDetails: webhookError || "Verified OK"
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
        reachability
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Verification failed"
      });
    }
  });
  app.post("/api/bots/:botId/diagnose", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const botId = String(req.params.botId || "").trim();
      const ownership = await assertBotTechnicalAccess(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden" });
        return;
      }
      const { encryptedToken, platform, baseUrlOverride } = req.body || {};
      let plainToken = ownership.entry?.plainToken || "";
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: "Bot token not found." });
        return;
      }
      const resolvedPlatform = ownership.entry?.bot.platform || platform || "telegram";
      const baseUrl = (baseUrlOverride || resolvePublicBaseUrl(req)).replace(/\/+$/, "");
      if (resolvedPlatform === "facebook") {
        const fbCheck = await verifyFacebookPageTokenAndSubscription(
          ownership.entry?.bot.botPlatformId || "",
          plainToken
        );
        const reachability2 = await diagnoseWebhookReachability(baseUrl);
        res.json({
          ok: true,
          platform: resolvedPlatform,
          botTest: {
            ok: fbCheck.ok,
            platformId: ownership.entry?.bot.botPlatformId || "",
            displayName: fbCheck.pageName || ownership.entry?.bot.name || "Facebook Page",
            webhookUrl: fbCheck.subscribed ? `${baseUrl}/api/webhooks/facebook` : "",
            error: fbCheck.error
          },
          reachability: reachability2,
          testedBaseUrl: baseUrl
        });
        return;
      }
      const [botTest, reachability] = await Promise.all([
        resolvedPlatform === "telegram" ? testTelegramBot(plainToken) : testViberBot(plainToken),
        diagnoseWebhookReachability(baseUrl)
      ]);
      res.json({
        ok: true,
        platform: resolvedPlatform,
        botTest,
        reachability,
        testedBaseUrl: baseUrl
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Diagnostics failed"
      });
    }
  });
  app.post("/api/bots/:botId/webhook", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const botId = String(req.params.botId);
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: You do not own this bot." });
        return;
      }
      const { action, webhookUrl, encryptedToken, platform } = req.body;
      const entry = ownership.entry;
      let plainToken = entry?.plainToken || "";
      if (!plainToken && encryptedToken) {
        plainToken = decryptToken(encryptedToken);
      }
      if (!plainToken) {
        res.status(400).json({ ok: false, error: "Bot token not available in vault." });
        return;
      }
      const targetUrl = webhookUrl?.trim() || `${resolvePublicBaseUrl(req)}/api/webhooks/${platform}/${botId}`;
      const baseOrigin = targetUrl.replace(/\/api\/webhooks\/.*$/, "");
      if (platform === "telegram") {
        if (action === "polling") {
          const del = await deleteTelegramWebhook(plainToken);
          if (entry) {
            entry.bot.syncMode = "polling";
            entry.bot.webhookStatus = "polling";
            entry.bot.webhookUrl = "";
            entry.bot.lastError = del.error || "";
            runtimeVault.setBot(entry.bot, plainToken);
          }
          res.json({ ok: del.ok, webhookStatus: "polling", webhookUrl: "", error: del.error });
          return;
        }
        if (action === "remove") {
          const del = await deleteTelegramWebhook(plainToken);
          res.json({ ok: del.ok, webhookStatus: "unset", webhookUrl: "", error: del.error });
          return;
        }
        const reachability2 = await diagnoseWebhookReachability(baseOrigin);
        if (reachability2.blockedByAuthProxy) {
          res.json({
            ok: false,
            webhookStatus: "error",
            webhookUrl: targetUrl,
            reachability: reachability2,
            error: reachability2.reason
          });
          return;
        }
        const secretToken = deriveTelegramSecretToken(botId);
        const setRes = await setTelegramWebhook(plainToken, targetUrl, secretToken);
        if (entry && setRes.ok) {
          entry.bot.syncMode = "webhook";
          entry.bot.webhookStatus = "active";
          entry.bot.webhookUrl = targetUrl;
          entry.bot.lastError = "";
          runtimeVault.setBot(entry.bot, plainToken);
        }
        res.json({
          ok: setRes.ok,
          webhookStatus: setRes.ok ? "active" : "error",
          webhookUrl: targetUrl,
          reachability: reachability2,
          error: setRes.error
        });
        return;
      }
      if (action === "remove") {
        const rem = await removeViberWebhook(plainToken);
        res.json({ ok: rem.ok, webhookStatus: "unset", webhookUrl: "", error: rem.error });
        return;
      }
      const reachability = await diagnoseWebhookReachability(baseOrigin);
      if (reachability.blockedByAuthProxy) {
        res.json({
          ok: false,
          webhookStatus: "error",
          webhookUrl: targetUrl,
          reachability,
          error: reachability.reason
        });
        return;
      }
      const vRes = await setViberWebhook(plainToken, targetUrl);
      if (entry && vRes.ok) {
        entry.bot.webhookStatus = "active";
        entry.bot.webhookUrl = targetUrl;
        entry.bot.lastError = "";
        runtimeVault.setBot(entry.bot, plainToken);
      }
      res.json({
        ok: vRes.ok,
        webhookStatus: vRes.ok ? "active" : "error",
        webhookUrl: targetUrl,
        reachability,
        error: vRes.error
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Webhook operation failed"
      });
    }
  });
  app.post("/api/bots/:botId/disconnect", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    const botId = String(req.params.botId);
    const ownership = await assertStrictBotOwner(botId, req);
    if (!ownership.allowed) {
      res.status(403).json({ ok: false, error: "Forbidden" });
      return;
    }
    if (ownership.entry) {
      ownership.entry.bot.status = "disconnected";
      runtimeVault.setBot(ownership.entry.bot, ownership.entry.plainToken);
    }
    res.json({ ok: true });
  });
  app.delete("/api/bots/:botId", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    const botId = String(req.params.botId);
    const ownership = await assertStrictBotOwner(botId, req);
    if (!ownership.allowed) {
      res.status(403).json({ ok: false, error: "Forbidden" });
      return;
    }
    runtimeVault.deleteBot(botId);
    res.json({ ok: true });
  });
  app.post("/api/messages/send", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const sub = await checkOwnerSubscription(
        req.user.uid,
        req.user.email,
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
        botName
      } = req.body;
      const cleanBotId = String(botId || "").trim();
      const cleanPlatformUserId = String(platformUserId || "").trim();
      const cleanMessageType = messageType === "image" || messageType === "audio" || messageType === "file" ? messageType : "text";
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanBotId) {
        res.status(400).json({ ok: false, error: "Bot ID is required to send a reply." });
        return;
      }
      if (!cleanPlatformUserId) {
        res.status(400).json({
          ok: false,
          error: "Customer platform user / chat ID is missing for this conversation."
        });
        return;
      }
      if (cleanMessageType === "text" && !cleanText) {
        res.status(400).json({ ok: false, error: "Message text cannot be empty." });
        return;
      }
      const ownership = await assertStrictBotOwner(cleanBotId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: Bot does not belong to your account." });
        return;
      }
      if (mediaUrl && !isSafeMediaUrl(mediaUrl)) {
        res.status(400).json({ ok: false, error: "Unsafe or invalid media URL." });
        return;
      }
      let entry = ownership.entry;
      let plainToken = entry?.plainToken || "";
      if (!plainToken && encryptedToken) {
        try {
          plainToken = decryptToken(encryptedToken);
        } catch {
          res.status(400).json({
            ok: false,
            error: "Bot token could not be decrypted on server. Please re-enter the Bot Token in Bot Management."
          });
          return;
        }
      }
      const resolvedPlatform = entry?.bot.platform || platform;
      if (!plainToken || !resolvedPlatform) {
        res.status(400).json({
          ok: false,
          error: "Bot is not connected or token is missing in server vault."
        });
        return;
      }
      if (entry && entry.bot.status !== "connected") {
        const fsBot = await fetchBotFromFirestore(cleanBotId, req.headers.authorization);
        if (fsBot && fsBot.ownerUid === req.user.uid && fsBot.status === "connected") {
          runtimeVault.setBot(fsBot, plainToken);
          entry = runtimeVault.getBot(cleanBotId);
        }
      }
      if (entry && entry.bot.status !== "connected") {
        res.status(400).json({
          ok: false,
          error: "Bot is currently disconnected. Connect the bot before sending messages."
        });
        return;
      }
      const sendRes = resolvedPlatform === "telegram" ? await sendTelegramMessage(plainToken, cleanPlatformUserId, {
        messageType: cleanMessageType,
        text: cleanText,
        mediaUrl,
        fileName,
        localFilePath,
        fileBase64
      }) : resolvedPlatform === "facebook" ? await sendFacebookMessage(entry?.bot.botPlatformId || "", plainToken, cleanPlatformUserId, {
        messageType: cleanMessageType,
        text: cleanText,
        mediaUrl
      }) : await sendViberMessage(plainToken, cleanPlatformUserId, {
        messageType: cleanMessageType,
        text: cleanText,
        mediaUrl,
        fileName,
        fileSize,
        senderName: entry?.bot.name || botName || "FOREVER BOT"
      });
      if (!sendRes.ok) {
        res.status(400).json({ ok: false, error: maskSensitiveText(sendRes.error || "Failed to send reply.") });
        return;
      }
      res.json({ ok: true, platformMessageId: sendRes.platformMessageId || "" });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to send message"
      });
    }
  });
  app.post("/api/broadcasts/send", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const sub = await checkOwnerSubscription(
        req.user.uid,
        req.user.email,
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
        messagingTag
      } = req.body;
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: Bot does not belong to your account." });
        return;
      }
      if (mediaUrl && !isSafeMediaUrl(mediaUrl)) {
        res.status(400).json({ ok: false, error: "Unsafe or invalid media URL." });
        return;
      }
      if (!Array.isArray(recipients) || recipients.length === 0) {
        res.status(400).json({ ok: false, error: "At least one eligible recipient is required." });
        return;
      }
      if (dedupeKey) {
        const scopedKey = `${req.user.uid}:${dedupeKey}`;
        const prev = recentBroadcastKeys.get(scopedKey);
        if (prev && Date.now() - prev < 3 * 60 * 1e3) {
          res.status(409).json({
            ok: false,
            error: "Duplicate broadcast prevented. Identical campaign was sent recently."
          });
          return;
        }
        recentBroadcastKeys.set(scopedKey, Date.now());
      }
      const entry = ownership.entry;
      let plainToken = entry?.plainToken || "";
      if (!plainToken && encryptedToken) {
        try {
          plainToken = decryptToken(encryptedToken);
        } catch {
          res.status(400).json({
            ok: false,
            error: "Bot token could not be decrypted on server. Please reconnect this bot in Bot Management."
          });
          return;
        }
      }
      const resolvedPlatform = entry?.bot.platform || platform;
      if (!plainToken || !resolvedPlatform) {
        res.status(400).json({ ok: false, error: "Bot is not connected in server vault." });
        return;
      }
      if (entry && entry.bot.status !== "connected") {
        res.status(400).json({ ok: false, error: "Selected bot is disconnected." });
        return;
      }
      if (entry?.bot.permissions?.allowBroadcast === false) {
        res.status(403).json({ ok: false, error: "Broadcast permission is disabled for this bot." });
        return;
      }
      const uniqueRecipients = Array.from(
        new Map(recipients.map((r) => [r.platformUserId, r])).values()
      );
      const ownerUid = req.user.uid;
      const authHeader = req.headers.authorization;
      const controller = runtimeVault.registerBroadcastController(broadcastId, ownerUid);
      const delayMs = Math.min(Math.max(Number(rateLimitMs || 150), 80), 5e3);
      const resolvedTag = messagingTag && ["CONFIRMED_EVENT_UPDATE", "POST_PURCHASE_UPDATE", "ACCOUNT_UPDATE"].includes(messagingTag) ? messagingTag : "RESPONSE";
      const runQueue = async () => {
        let successCount = 0;
        let failedCount = 0;
        const deliveryReport = [];
        for (const recipient of uniqueRecipients) {
          if (controller.cancelled) break;
          let sendRes;
          if (resolvedPlatform === "facebook") {
            if (resolvedTag === "RESPONSE") {
              const win = checkFacebook24HourWindow(recipient.lastIncomingAt);
              if (!win.within24h) {
                sendRes = {
                  ok: false,
                  error: "Outside Meta 24-hour standard messaging window (customer must message within 24h or select a Meta-approved non-promotional tag)."
                };
              } else {
                sendRes = await sendFacebookMessage(
                  entry?.bot.botPlatformId || "",
                  plainToken,
                  recipient.platformUserId,
                  {
                    messageType,
                    text,
                    mediaUrl,
                    messagingTag: "RESPONSE"
                  }
                );
              }
            } else {
              sendRes = await sendFacebookMessage(
                entry?.bot.botPlatformId || "",
                plainToken,
                recipient.platformUserId,
                {
                  messageType,
                  text,
                  mediaUrl,
                  messagingTag: resolvedTag
                }
              );
            }
          } else if (resolvedPlatform === "telegram") {
            sendRes = await sendTelegramMessage(plainToken, recipient.platformUserId, {
              messageType,
              text,
              mediaUrl,
              fileName,
              localFilePath,
              fileBase64
            });
          } else {
            sendRes = await sendViberMessage(plainToken, recipient.platformUserId, {
              messageType,
              text,
              mediaUrl,
              fileName,
              fileSize,
              senderName: entry?.bot.name || botName || "FOREVER BOT"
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
            status: sendRes.ok ? "sent" : "failed",
            ...sendRes.error ? { error: maskSensitiveText(sendRes.error).slice(0, 280) } : {}
          });
          const outMsgId = `msg_${Date.now()}_${crypto6.randomBytes(4).toString("hex")}`;
          const outTimestamp = (/* @__PURE__ */ new Date()).toISOString();
          const outPayload = {
            ownerUid,
            botId,
            platform: resolvedPlatform,
            customerId: recipient.customerId,
            platformUserId: recipient.platformUserId,
            messageId: outMsgId,
            platformMessageId: sendRes.platformMessageId || "",
            senderType: "broadcast",
            messageType,
            text: text || "",
            mediaUrl: mediaUrl || "",
            fileName: fileName || "",
            status: sendRes.ok ? "sent" : "failed",
            errorMessage: sendRes.error || "",
            timestampIso: outTimestamp
          };
          if (IS_SERVERLESS3 || !hasActiveWsClient(ownerUid)) {
            const saved = await persistOutgoingMessageToFirestore({ ...outPayload, authHeader });
            if (!saved) {
              runtimeVault.queuePendingEvent({ type: "outgoing_message", payload: outPayload });
            }
            await updateBroadcastProgressInFirestore({
              broadcastId,
              successCount,
              failedCount,
              status: "running",
              deliveryReport,
              authHeader
            });
          } else {
            const outEvt = runtimeVault.queuePendingEvent({
              type: "outgoing_message",
              payload: outPayload
            });
            broadcastToClients(ownerUid, {
              type: "broadcast:progress",
              syncEventId: outEvt.id,
              data: {
                broadcastId,
                totalTargets: uniqueRecipients.length,
                successCount,
                failedCount,
                status: "running",
                deliveryReport: deliveryReport.slice(0, 100),
                messagePayload: outEvt.payload
              }
            });
          }
          await new Promise((r) => setTimeout(r, delayMs));
        }
        const finalStatus = controller.cancelled ? "cancelled" : successCount === 0 && failedCount > 0 ? "failed" : "completed";
        const completedAt = (/* @__PURE__ */ new Date()).toISOString();
        runtimeVault.cleanupBroadcast(broadcastId);
        if (IS_SERVERLESS3 || !hasActiveWsClient(ownerUid)) {
          await updateBroadcastProgressInFirestore({
            broadcastId,
            successCount,
            failedCount,
            status: finalStatus,
            completedAt,
            deliveryReport,
            authHeader
          });
        } else {
          broadcastToClients(ownerUid, {
            type: "broadcast:progress",
            data: {
              broadcastId,
              totalTargets: uniqueRecipients.length,
              successCount,
              failedCount,
              status: finalStatus,
              completedAt,
              deliveryReport: deliveryReport.slice(0, 100)
            }
          });
        }
        return { successCount, failedCount, finalStatus, deliveryReport: deliveryReport.slice(0, 100) };
      };
      if (IS_SERVERLESS3) {
        const result = await runQueue();
        res.json({ ok: true, queued: uniqueRecipients.length, ...result });
      } else {
        res.json({ ok: true, queued: uniqueRecipients.length });
        void runQueue();
      }
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Broadcast launch failed"
      });
    }
  });
  app.post("/api/broadcasts/:broadcastId/cancel", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    const cancelled = runtimeVault.cancelBroadcast(
      String(req.params.broadcastId),
      req.user.uid
    );
    res.json({ ok: true, cancelled });
  });
  app.post("/api/flows/test", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const { flow, sampleText, botId, platformUserId, liveSend } = req.body;
      if (liveSend) {
        const sub = await checkOwnerSubscription(
          req.user.uid,
          req.user.email,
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
          res.status(403).json({ ok: false, error: "Forbidden" });
          return;
        }
      }
      const entry = botId ? await resolveBotEntry(botId, req.headers.authorization) : runtimeVault.getBotsByOwner(req.user.uid)[0];
      const safeEntry = entry && entry.bot.ownerUid === req.user.uid ? entry : void 0;
      const fallbackBot = safeEntry?.bot || {
        id: "dry_run_bot",
        ownerUid: req.user.uid,
        name: "Test Bot",
        platform: flow.platform === "viber" ? "viber" : "telegram",
        status: "connected"
      };
      const result = await executeFlow(flow, {
        bot: fallbackBot,
        plainToken: safeEntry?.plainToken || "",
        platformUserId: platformUserId || "dry_run_user",
        customerId: "dry_run_customer",
        incomingText: sampleText || "",
        dryRun: !liveSend || !safeEntry?.plainToken || !platformUserId
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Flow test failed"
      });
    }
  });
  app.post("/api/admin/payments/:paymentId/decision", requireAuth, requireAdmin, async (req, res) => {
    try {
      const paymentId = String(req.params.paymentId || "").trim();
      const { decision, adminNote } = req.body || {};
      if (decision !== "approved" && decision !== "rejected") {
        res.status(400).json({ ok: false, error: "Decision must be approved or rejected." });
        return;
      }
      const payment = await fetchPaymentRequestFromFirestore(paymentId, req.headers.authorization);
      if (!payment) {
        res.status(404).json({ ok: false, error: "Payment request not found." });
        return;
      }
      let upgradeUser;
      if (decision === "approved") {
        const pricing = await fetchPricingConfigFromFirestore(req.headers.authorization) || DEFAULT_PRICING_CONFIG;
        const matchedPlan = pricing.plans.find(
          (p) => p.id === payment.subscriptionLevelId || p.name.toLowerCase() === payment.subscriptionLevel.toLowerCase()
        );
        const durationDays = typeof matchedPlan?.durationDays === "number" ? matchedPlan.durationDays : Number(payment.durationDays || 30);
        const isLifetime = durationDays >= 3650 || matchedPlan?.id === "lifetime";
        const now = /* @__PURE__ */ new Date();
        const planStartDate = now.toISOString();
        const expiresAt = isLifetime ? "lifetime" : new Date(now.getTime() + Math.max(1, durationDays) * 864e5).toISOString();
        const maxViberBots = typeof matchedPlan?.maxViberBots === "number" ? matchedPlan.maxViberBots : Number(payment.maxViberBots ?? 3);
        const maxTelegramBots = typeof matchedPlan?.maxTelegramBots === "number" ? matchedPlan.maxTelegramBots : Number(payment.maxTelegramBots ?? 3);
        const maxFacebookPages = typeof matchedPlan?.maxFacebookPages === "number" ? matchedPlan.maxFacebookPages : Number(payment.maxFacebookPages ?? Math.max(2, maxViberBots));
        const maxBots = Math.max(
          maxViberBots + maxTelegramBots + maxFacebookPages,
          typeof matchedPlan?.maxBots === "number" ? matchedPlan.maxBots : maxViberBots + maxTelegramBots + maxFacebookPages
        );
        upgradeUser = {
          planName: matchedPlan?.name || payment.subscriptionLevel,
          planStartDate,
          expiresAt,
          isLifetime,
          maxBots,
          maxViberBots,
          maxTelegramBots,
          maxFacebookPages
        };
      }
      const ok = await decidePaymentRequestInFirestore({
        payment,
        decision,
        adminNote: String(adminNote || "").slice(0, 500),
        reviewedByEmail: req.user.email || req.user.uid,
        upgradeUser,
        authHeader: req.headers.authorization
      });
      if (!ok) {
        res.status(500).json({ ok: false, error: "Failed to update payment & subscription in database." });
        return;
      }
      if (decision === "approved" && upgradeUser) {
        const existingProfile = runtimeVault.getUserProfile(payment.uid) || await fetchUserProfileFromFirestore(payment.uid, req.headers.authorization);
        if (existingProfile) {
          runtimeVault.setUserProfile({
            ...existingProfile,
            ...upgradeUser,
            lastPaymentStatus: "approved"
          });
        }
      }
      emitAdminAudit(req, {
        action: decision === "approved" ? "PAYMENT_APPROVED" : "PAYMENT_REJECTED",
        targetType: "payment",
        targetId: paymentId,
        summary: `${decision.toUpperCase()} payment ${payment.amount} (${payment.bankType}, Tx: ${payment.transactionId}) for ${payment.userEmail} -> ${payment.subscriptionLevel}`
      });
      res.json({ ok: true, decision, upgradeUser });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Payment decision failed"
      });
    }
  });
  app.get("/api/admin/bots", requireAuth, requireAdmin, async (req, res) => {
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
            botUsername: vb.bot.botUsername || "",
            botPlatformId: vb.bot.botPlatformId || "",
            tokenMasked: vb.bot.tokenMasked || "\u2022\u2022\u2022\u2022\u2022\u2022",
            webhookStatus: vb.bot.webhookStatus || "unset",
            syncMode: vb.bot.syncMode || "polling",
            healthStatus: vb.bot.healthStatus || (vb.bot.status === "connected" ? "connected" : "disconnected"),
            lastCheckedAt: vb.bot.lastCheckedAt || vb.bot.lastSyncAt || "",
            healthErrorDetails: vb.bot.healthErrorDetails || vb.bot.lastError || ""
          });
        }
      }
      res.json({ ok: true, bots: Array.from(map.values()) });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to fetch technical bot list"
      });
    }
  });
  app.post("/api/admin/bots/:botId/health-check", requireAuth, requireAdmin, async (req, res) => {
    try {
      const botId = String(req.params.botId || "").trim();
      const fsBot = await fetchBotFromFirestore(botId, req.headers.authorization);
      const vaultEntry = await resolveBotEntry(botId, req.headers.authorization);
      const bot = fsBot || vaultEntry?.bot;
      if (!bot) {
        res.status(404).json({ ok: false, error: "Bot not found." });
        return;
      }
      let plainToken = vaultEntry?.plainToken || "";
      if (!plainToken && bot.encryptedToken) {
        try {
          plainToken = decryptToken(bot.encryptedToken);
          runtimeVault.setBot(bot, plainToken);
        } catch {
          plainToken = "";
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
          webhookStatus: report.healthStatus === "webhook_error" ? "error" : report.healthStatus === "connected" && bot.syncMode === "webhook" ? "active" : void 0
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
        action: "BOT_HEALTH_CHECK",
        targetType: "bot_health",
        targetId: bot.id,
        summary: `Checked ${bot.platform} bot "${bot.name}": ${report.healthStatus}`
      });
      res.json({ ok: true, report });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Health check failed"
      });
    }
  });
  app.post("/api/admin/bots/health-check-all", requireAuth, requireAdmin, async (req, res) => {
    try {
      const bots = await fetchAllBotsTechnicalFromFirestore(req.headers.authorization);
      const baseUrl = resolvePublicBaseUrl(req);
      const reports = [];
      for (const techBot of bots.slice(0, 50)) {
        const fsBot = await fetchBotFromFirestore(techBot.id, req.headers.authorization);
        const vaultEntry = await resolveBotEntry(techBot.id, req.headers.authorization);
        const fullBot = fsBot || vaultEntry?.bot;
        if (!fullBot) continue;
        let plainToken = vaultEntry?.plainToken || "";
        if (!plainToken && fullBot.encryptedToken) {
          try {
            plainToken = decryptToken(fullBot.encryptedToken);
          } catch {
            plainToken = "";
          }
        }
        const report = await runBotTechnicalHealthCheck(fullBot, plainToken, baseUrl);
        await updateBotHealthInFirestore(
          fullBot.id,
          {
            healthStatus: report.healthStatus,
            lastCheckedAt: report.lastCheckedAt,
            healthErrorDetails: report.errorDetails
          },
          req.headers.authorization
        );
        reports.push(report);
      }
      emitAdminAudit(req, {
        action: "BOT_HEALTH_CHECK_ALL",
        targetType: "bot_health",
        summary: `Ran technical health check across ${reports.length} bots`
      });
      res.json({ ok: true, reports });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Bulk health check failed"
      });
    }
  });
  app.get("/api/admin/security", requireAuth, requireAdmin, async (req, res) => {
    try {
      const [fsEvents, fsSessions, fsAudits] = await Promise.all([
        fetchSecurityEventsFromFirestore(req.headers.authorization),
        fetchUserSessionsFromFirestore(req.headers.authorization),
        fetchAdminAuditLogsFromFirestore(req.headers.authorization)
      ]);
      const mergedEventsMap = /* @__PURE__ */ new Map();
      for (const e of fsEvents) mergedEventsMap.set(e.id, e);
      for (const e of runtimeVault.getSecurityEvents()) mergedEventsMap.set(e.id, e);
      const mergedSessionsMap = new Map(fsSessions.map((s) => [s.id, s]));
      for (const s of runtimeVault.getAllSessions()) {
        const prev = mergedSessionsMap.get(s.id);
        mergedSessionsMap.set(s.id, {
          ...prev,
          ...s,
          isRevoked: Boolean(prev?.isRevoked || s.isRevoked)
        });
      }
      const mergedAuditsMap = /* @__PURE__ */ new Map();
      for (const a of fsAudits) mergedAuditsMap.set(a.id, a);
      for (const a of runtimeVault.getAdminAuditLogs()) mergedAuditsMap.set(a.id, a);
      res.json({
        ok: true,
        securityEvents: Array.from(mergedEventsMap.values()).sort(
          (a, b) => b.createdAtIso.localeCompare(a.createdAtIso)
        ),
        sessions: Array.from(mergedSessionsMap.values()).sort(
          (a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)
        ),
        auditLogs: Array.from(mergedAuditsMap.values()).sort(
          (a, b) => b.createdAtIso.localeCompare(a.createdAtIso)
        )
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to fetch security center data"
      });
    }
  });
  app.post("/api/admin/sessions/:sessionId/revoke", requireAuth, requireAdmin, async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "").trim();
      const { targetUid } = req.body || {};
      if (!sessionId) {
        res.status(400).json({ ok: false, error: "Invalid session ID." });
        return;
      }
      const revokedBy = req.user.email || req.user.uid;
      const sess = runtimeVault.revokeSession(sessionId, revokedBy);
      const resolvedUid = targetUid || sess?.uid;
      if (resolvedUid) {
        runtimeVault.revokeAllUserSessions(resolvedUid, revokedBy);
      }
      sessionCheckCache.set(sessionId, { revoked: true, checkedAtMs: Date.now() });
      await revokeUserSessionInFirestore(sessionId, revokedBy, resolvedUid, req.headers.authorization);
      emitSecurityEvent(
        {
          type: "session_revoked",
          severity: "warning",
          uid: resolvedUid || "",
          email: sess?.email || "",
          route: `/api/admin/sessions/${sessionId}/revoke`,
          message: `Session ${sessionId} terminated by Administrator (${revokedBy})`
        },
        req.headers.authorization
      );
      emitAdminAudit(req, {
        action: "SESSION_REVOKED",
        targetType: "security",
        targetId: sessionId,
        summary: `Terminated session ${sessionId} (${sess?.email || resolvedUid || "user"})`
      });
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to revoke session"
      });
    }
  });
  app.post("/api/admin/maintenance", requireAuth, requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const nextConfig = {
        ...DEFAULT_MAINTENANCE_CONFIG,
        ...body,
        id: "maintenance",
        enabled: Boolean(body.enabled),
        updatedBy: req.user.email || req.user.uid,
        updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
      };
      const saved = await saveMaintenanceConfigToFirestore(nextConfig, req.headers.authorization);
      if (!saved) {
        res.status(500).json({ ok: false, error: "Failed to save maintenance configuration to database." });
        return;
      }
      runtimeVault.setMaintenanceConfig(nextConfig);
      lastMaintenanceFetchMs = Date.now();
      emitAdminAudit(req, {
        action: nextConfig.enabled ? "MAINTENANCE_ENABLED" : "MAINTENANCE_DISABLED",
        targetType: "maintenance",
        targetId: "maintenance",
        summary: `Published Maintenance Mode: ${nextConfig.enabled ? "ON" : "OFF"} \u2014 "${nextConfig.mainCaption}"`
      });
      res.json({ ok: true, maintenance: nextConfig });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to save maintenance settings"
      });
    }
  });
  app.post("/api/admin/audit", requireAuth, requireAdmin, async (req, res) => {
    const { action, targetType, targetId, summary } = req.body || {};
    if (!action || !summary) {
      res.status(400).json({ ok: false, error: "Action and summary are required." });
      return;
    }
    emitAdminAudit(req, {
      action,
      targetType: targetType || "system",
      targetId,
      summary
    });
    res.json({ ok: true });
  });
  app.get("/api/admin/telegram-notifications", requireAuth, requireAdmin, async (req, res) => {
    try {
      const [globalEnabled, fsUsers, fsBots] = await Promise.all([
        getEffectiveTelegramNotifyGlobalEnabled(req.headers.authorization, true),
        fetchAllUsersFromFirestore(req.headers.authorization),
        fetchAllBotsTechnicalFromFirestore(req.headers.authorization)
      ]);
      const userMap = /* @__PURE__ */ new Map();
      for (const u of fsUsers) {
        if (u?.uid) {
          runtimeVault.setUserProfile(u);
          userMap.set(u.uid, u);
        }
      }
      const botsByOwner = /* @__PURE__ */ new Map();
      const seenBotIds = /* @__PURE__ */ new Set();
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
          botUsername: vb.bot.botUsername || ""
        });
        botsByOwner.set(vb.bot.ownerUid, list);
      }
      const configsByOwner = /* @__PURE__ */ new Map();
      for (const cfg of runtimeVault.getAllNotificationConfigs()) {
        configsByOwner.set(cfg.ownerUid, cfg);
      }
      const allUids = /* @__PURE__ */ new Set([
        ...userMap.keys(),
        ...configsByOwner.keys(),
        ...botsByOwner.keys()
      ]);
      const users = [];
      for (const uid of allUids) {
        const profile = userMap.get(uid) || runtimeVault.getUserProfile(uid);
        const cfg = configsByOwner.get(uid) || runtimeVault.getNotificationConfig(uid);
        const ownerBots = (botsByOwner.get(uid) || []).filter(
          (b) => b.platform === "telegram"
        );
        const connectedTgBots = ownerBots.filter((b) => b.status === "connected");
        const selectedBot = cfg.telegramBotId && ownerBots.find((b) => b.id === cfg.telegramBotId) || connectedTgBots[0] || ownerBots[0];
        const allowedByAdmin = typeof profile?.telegramNotifyAllowed === "boolean" ? profile.telegramNotifyAllowed : runtimeVault.getUserTelegramNotifyAllowed(uid);
        const isLinked = Boolean(cfg.telegramChatId);
        const telegramEnabled = Boolean(cfg.telegramEnabled);
        const isUsing = Boolean(
          globalEnabled && allowedByAdmin && telegramEnabled && isLinked && connectedTgBots.length > 0
        );
        const telemetry = runtimeVault.getTelegramNotifyTelemetry(uid);
        users.push({
          uid,
          email: profile?.email || uid,
          displayName: profile?.displayName || "",
          planName: profile?.planName || "",
          allowedByAdmin,
          telegramEnabled,
          isUsing,
          isLinked,
          telegramChatId: cfg.telegramChatId || "",
          telegramUsername: cfg.telegramUsername || "",
          deliveryBotId: selectedBot?.id || cfg.telegramBotId || "",
          deliveryBotName: selectedBot?.name || telemetry.lastBotName || "",
          connectedTelegramBots: connectedTgBots.length,
          sentCount: telemetry.sentCount || 0,
          lastSentAt: telemetry.lastSentAt || "",
          lastError: telemetry.lastError || "",
          updatedAtIso: cfg.updatedAtIso || ""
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
        blockedCount: users.filter((u) => !u.allowedByAdmin).length
      };
      res.json({
        ok: true,
        globalEnabled,
        summary,
        users
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to load Telegram notification policy overview."
      });
    }
  });
  app.post("/api/admin/telegram-notifications/global", requireAuth, requireAdmin, async (req, res) => {
    try {
      const { enabled } = req.body || {};
      if (typeof enabled !== "boolean") {
        res.status(400).json({ ok: false, error: "enabled boolean is required." });
        return;
      }
      const actorEmail = req.user.email || req.user.uid;
      const saved = await saveNotificationPolicyToFirestore(
        enabled,
        actorEmail,
        req.headers.authorization
      );
      if (!saved) {
        res.status(500).json({
          ok: false,
          error: "Failed to save global notification policy to Firestore."
        });
        return;
      }
      runtimeVault.setTelegramOwnerNotifyGlobalEnabled(enabled);
      invalidateNotificationPolicyCache();
      emitAdminAudit(req, {
        action: enabled ? "TG_OWNER_NOTIFY_GLOBAL_ENABLED" : "TG_OWNER_NOTIFY_GLOBAL_DISABLED",
        targetType: "notification_policy",
        targetId: "notifications",
        summary: `Set global Telegram Owner Notifications to ${enabled ? "ALLOWED (ON)" : "PAUSED (OFF)"}`
      });
      res.json({ ok: true, globalEnabled: enabled });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to update global Telegram notification policy."
      });
    }
  });
  app.post("/api/admin/telegram-notifications/users/:uid", requireAuth, requireAdmin, async (req, res) => {
    try {
      const targetUid = String(req.params.uid || "").trim();
      const { allowed } = req.body || {};
      if (!targetUid || !/^[a-zA-Z0-9_\-]{3,128}$/.test(targetUid)) {
        res.status(400).json({ ok: false, error: "Invalid user ID." });
        return;
      }
      if (typeof allowed !== "boolean") {
        res.status(400).json({ ok: false, error: "allowed boolean is required." });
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
          error: "Failed to update user Telegram notification permission in Firestore."
        });
        return;
      }
      runtimeVault.setUserTelegramNotifyAllowed(targetUid, allowed);
      const profile = runtimeVault.getUserProfile(targetUid);
      emitAdminAudit(req, {
        action: allowed ? "TG_OWNER_NOTIFY_USER_ALLOWED" : "TG_OWNER_NOTIFY_USER_DISABLED",
        targetType: "notification_policy",
        targetId: targetUid,
        summary: `${allowed ? "Allowed" : "Disabled"} Telegram Owner Notifications for ${profile?.email || targetUid}`
      });
      res.json({ ok: true, uid: targetUid, allowed });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to update user Telegram notification permission."
      });
    }
  });
  app.post("/api/webhooks/telegram/:botId", async (req, res) => {
    const botId = String(req.params.botId || "").trim();
    const entry = await resolveBotEntry(botId);
    if (!entry || entry.bot.platform !== "telegram" || entry.bot.status !== "connected") {
      res.sendStatus(200);
      return;
    }
    const secretHeader = req.headers["x-telegram-bot-api-secret-token"];
    if (entry.bot.syncMode === "webhook" && !verifyTelegramSecretToken(botId, secretHeader)) {
      res.status(403).json({ ok: false, error: "Invalid Telegram webhook secret token." });
      return;
    }
    if (IS_SERVERLESS3) {
      try {
        await processTelegramUpdate(entry.bot, entry.plainToken, req.body || {});
      } catch (err) {
        console.error("Telegram webhook error:", err);
      }
      res.sendStatus(200);
    } else {
      res.sendStatus(200);
      try {
        await processTelegramUpdate(entry.bot, entry.plainToken, req.body || {});
      } catch (err) {
        console.error("Telegram webhook error:", err);
      }
    }
  });
  app.post("/api/webhooks/viber/:botId", async (req, res) => {
    const botId = String(req.params.botId || "").trim();
    const entry = await resolveBotEntry(botId);
    const body = req.body || {};
    if (body.event === "webhook") {
      const sig2 = req.headers["x-viber-content-signature"] || (typeof req.query.sig === "string" ? req.query.sig : void 0);
      if (sig2 && entry?.plainToken) {
        const rawBody2 = req.rawBody || JSON.stringify(body);
        if (!verifyViberSignature(rawBody2, sig2, entry.plainToken)) {
          res.status(403).json({ error: "Invalid Viber signature" });
          return;
        }
      }
      res.status(200).json({ status: 0, status_message: "ok" });
      return;
    }
    if (!entry || entry.bot.platform !== "viber" || entry.bot.status !== "connected") {
      res.status(200).json({ status: 0, status_message: "ok" });
      return;
    }
    const sig = req.headers["x-viber-content-signature"] || (typeof req.query.sig === "string" ? req.query.sig : void 0);
    const rawBody = req.rawBody || JSON.stringify(body);
    if (!sig || !verifyViberSignature(rawBody, sig, entry.plainToken)) {
      res.status(403).json({ error: "Missing or invalid Viber webhook signature" });
      return;
    }
    const handleViberBody = async () => {
      try {
        const event = String(body.event || "");
        if (event === "message") {
          const sender = body.sender || {};
          const message = body.message || {};
          const senderId = String(sender.id || "");
          if (!senderId) return;
          runtimeVault.recordKnownViberSubscriber(
            entry.bot.ownerUid,
            entry.bot.id,
            senderId,
            String(sender.name || `Viber User ${senderId.slice(0, 6)}`),
            String(sender.avatar || "")
          );
          const vType = String(message.type || "text");
          let messageType = "text";
          let text = String(message.text || "");
          let mediaUrl = "";
          let fileName = "";
          if (text) {
            const linked = runtimeVault.consumeNotificationLinkCode(text, "viber");
            if (linked && (!linked.botId || linked.botId === entry.bot.id)) {
              const curCfg = runtimeVault.getNotificationConfig(linked.ownerUid);
              const existingSubs = Array.isArray(curCfg.viberSubscribers) ? curCfg.viberSubscribers : [];
              const dedupedSubs = [
                ...existingSubs.filter(
                  (s) => !(s.botId === entry.bot.id && s.subscriberId === senderId)
                ),
                {
                  botId: entry.bot.id,
                  subscriberId: senderId,
                  label: String(sender.name || `Owner Viber (${senderId.slice(0, 6)})`),
                  addedAtIso: (/* @__PURE__ */ new Date()).toISOString()
                }
              ];
              runtimeVault.setNotificationConfig(linked.ownerUid, {
                ...curCfg,
                viberEnabled: true,
                viberBotId: curCfg.viberBotId || entry.bot.id,
                viberUserId: curCfg.viberUserId || senderId,
                viberSubscribers: dedupedSubs
              });
              await sendViberMessage(entry.plainToken, senderId, {
                messageType: "text",
                text: `ForeverBot linked! Real-time customer notifications will now arrive on your Viber account (${String(sender.name || senderId)}).`,
                senderName: "ForeverBot Alert"
              });
              return;
            }
          }
          if (vType === "picture") {
            messageType = "image";
            mediaUrl = String(message.media || "");
            if (!text) text = "[Photo]";
          } else if (vType === "file") {
            messageType = "file";
            mediaUrl = String(message.media || "");
            fileName = String(message.file_name || "attachment");
            if (!text) text = `[File: ${fileName}]`;
          } else if (vType === "video") {
            messageType = "file";
            mediaUrl = String(message.media || "");
            fileName = "video.mp4";
            if (!text) text = "[Video]";
          } else if (vType === "sticker") {
            text = `[Sticker ${String(message.sticker_id || "")}]`.trim();
          } else if (vType === "location") {
            const loc = message.location || {};
            text = `[Location: ${loc.lat ?? ""}, ${loc.lon ?? ""}]`;
          } else if (vType === "contact") {
            const c = message.contact || {};
            text = `[Contact: ${c.name || ""} ${c.phone_number || ""}]`.trim();
          } else if (vType === "url") {
            text = text || String(message.media || "[Link]");
          }
          if (!text) text = `[Viber ${vType}]`;
          await processIncomingMessagePipeline({
            bot: entry.bot,
            plainToken: entry.plainToken,
            platformUserId: senderId,
            platformName: String(sender.name || `Viber User ${senderId.slice(0, 6)}`),
            avatarUrl: String(sender.avatar || ""),
            platformMessageId: String(body.message_token || Date.now()),
            messageType,
            text,
            mediaUrl,
            fileName,
            timestampIso: new Date(
              typeof body.timestamp === "number" ? body.timestamp : Date.now()
            ).toISOString()
          });
        } else if (event === "conversation_started" || event === "subscribed") {
          const user = body.user || {};
          const userId = String(user.id || "");
          if (!userId) return;
          runtimeVault.recordKnownViberSubscriber(
            entry.bot.ownerUid,
            entry.bot.id,
            userId,
            String(user.name || "Viber Subscriber"),
            String(user.avatar || "")
          );
          await processIncomingMessagePipeline({
            bot: entry.bot,
            plainToken: entry.plainToken,
            platformUserId: userId,
            platformName: String(user.name || "Viber Subscriber"),
            avatarUrl: String(user.avatar || ""),
            platformMessageId: `sub_${body.message_token || Date.now()}`,
            messageType: "text",
            text: event === "subscribed" ? "[Subscribed to bot]" : "[Started conversation]",
            timestampIso: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      } catch (err) {
        console.error("Viber webhook processing error:", err);
      }
    };
    if (IS_SERVERLESS3) {
      await handleViberBody();
      res.status(200).json({ status: 0, status_message: "ok" });
    } else {
      res.status(200).json({ status: 0, status_message: "ok" });
      void handleViberBody();
    }
  });
  async function buildFacebookStatusForOwner(uid, baseUrl, authHeader) {
    const metaCfg = getMetaAppConfig();
    const account = runtimeVault.getFacebookAccount(uid);
    const [fsBots, vaultBots] = await Promise.all([
      authHeader ? fetchUserBotsFromFirestore(uid, authHeader) : Promise.resolve([]),
      Promise.resolve(runtimeVault.getBotsByOwner(uid))
    ]);
    const mergedFbBots = /* @__PURE__ */ new Map();
    for (const b of fsBots) {
      if (b.platform === "facebook") mergedFbBots.set(b.botPlatformId || b.id, b);
    }
    for (const v of vaultBots) {
      if (v.bot.platform === "facebook") mergedFbBots.set(v.bot.botPlatformId || v.bot.id, v.bot);
    }
    const pagesMap = /* @__PURE__ */ new Map();
    if (account) {
      for (const p of account.pages) {
        const linkedBot = mergedFbBots.get(p.pageId);
        pagesMap.set(p.pageId, {
          pageId: p.pageId,
          name: p.name,
          category: p.category || "",
          avatarUrl: p.avatarUrl || "",
          tasks: p.tasks || [],
          hasMessagingPermission: p.hasMessagingPermission,
          isConnected: Boolean(linkedBot && linkedBot.status === "connected"),
          botId: linkedBot?.id,
          botStatus: linkedBot?.status,
          webhookSubscribed: linkedBot?.webhookSubscribed ?? linkedBot?.webhookStatus === "active",
          lastError: linkedBot?.lastError || ""
        });
      }
    }
    for (const [pageKey, bot] of mergedFbBots.entries()) {
      const pid = bot.botPlatformId || pageKey;
      if (!pagesMap.has(pid)) {
        pagesMap.set(pid, {
          pageId: pid,
          name: bot.name,
          category: bot.pageCategory || "",
          avatarUrl: bot.avatarUrl || "",
          tasks: [],
          hasMessagingPermission: true,
          isConnected: bot.status === "connected",
          botId: bot.id,
          botStatus: bot.status,
          webhookSubscribed: bot.webhookSubscribed ?? bot.webhookStatus === "active",
          lastError: bot.lastError || ""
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
      account: account ? {
        fbUserId: account.fbUserId,
        name: account.name,
        avatarUrl: account.avatarUrl || "",
        connectedAt: account.connectedAt,
        lastSyncedAt: account.lastSyncedAt,
        grantedScopes: account.grantedScopes,
        missingScopes: account.missingScopes
      } : null,
      pages: Array.from(pagesMap.values()),
      requiredScopes: [...REQUIRED_META_SCOPES]
    };
  }
  app.get("/api/facebook/status", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const status = await buildFacebookStatusForOwner(
        req.user.uid,
        baseUrl,
        req.headers.authorization
      );
      res.json({ ok: true, status });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to load Facebook integration status."
      });
    }
  });
  app.get("/api/facebook/oauth/url", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    const metaCfg = getMetaAppConfig();
    if (!metaCfg.configured) {
      res.status(400).json({
        ok: false,
        code: "META_NOT_CONFIGURED",
        missingEnvVars: metaCfg.missingEnvVars,
        error: `Meta App credentials (${metaCfg.missingEnvVars.join(", ")}) are not configured on the server yet.`
      });
      return;
    }
    const baseUrl = resolvePublicBaseUrl(req);
    const redirectUri = `${baseUrl}/api/facebook/oauth/callback`;
    const state = signFacebookOAuthState({
      uid: req.user.uid,
      origin: baseUrl,
      nonce: crypto6.randomBytes(12).toString("hex"),
      exp: Date.now() + 10 * 6e4
    });
    const built = buildFacebookOAuthUrl({ redirectUri, state });
    if (!built.ok) {
      res.status(400).json({ ok: false, error: built.error });
      return;
    }
    res.json({ ok: true, url: built.url, redirectUri });
  });
  const renderFacebookOAuthPopupHtml = (payload) => {
    const safeJson = JSON.stringify({ type: "FB_OAUTH_RESULT", ...payload }).replace(/</g, "\\u003c");
    const title = payload.ok ? "Facebook Account Connected" : "Facebook Authorization Issue";
    const detail = payload.ok ? `Authorized ${payload.fbUserName || "Facebook"} (${payload.pageCount ?? 0} Pages found). Returning to FOREVER BOT...` : payload.error || "Facebook authorization did not complete.";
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
    <p>${detail.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>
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
  app.get(["/api/facebook/oauth/callback", "/api/facebook/oauth/callback/"], async (req, res) => {
    try {
      const oauthError = String(req.query.error_description || req.query.error || "").trim();
      if (oauthError) {
        res.status(200).send(renderFacebookOAuthPopupHtml({ ok: false, error: oauthError }));
        return;
      }
      const code = String(req.query.code || "").trim();
      const stateRaw = String(req.query.state || "").trim();
      const state = verifyFacebookOAuthState(stateRaw);
      if (!state) {
        res.status(400).send(
          renderFacebookOAuthPopupHtml({
            ok: false,
            error: "Invalid or expired OAuth state parameter. Please click Connect with Facebook again."
          })
        );
        return;
      }
      if (!code) {
        res.status(400).send(
          renderFacebookOAuthPopupHtml({
            ok: false,
            error: "Missing authorization code returned by Facebook."
          })
        );
        return;
      }
      const redirectUri = `${state.origin.replace(/\/+$/, "")}/api/facebook/oauth/callback`;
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
            error: profileRes.error || "Failed to read authorized Facebook Pages."
          })
        );
        return;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const rawPages = profileRes.pages || [];
      runtimeVault.setFacebookAccount(state.uid, {
        ownerUid: state.uid,
        fbUserId: profileRes.fbUserId,
        name: profileRes.name || "Facebook Account",
        avatarUrl: profileRes.avatarUrl || "",
        encryptedUserToken: encryptToken(tokenRes.accessToken),
        connectedAt: runtimeVault.getFacebookAccount(state.uid)?.connectedAt || nowIso,
        lastSyncedAt: nowIso,
        grantedScopes: profileRes.grantedScopes || [],
        missingScopes: profileRes.missingScopes || [],
        pages: rawPages.map((p) => ({
          pageId: p.id,
          name: p.name,
          category: p.category || "",
          avatarUrl: p.pictureUrl || "",
          encryptedPageToken: encryptToken(p.accessToken),
          tasks: p.tasks || [],
          hasMessagingPermission: (profileRes.grantedScopes || []).includes("pages_messaging") && (p.tasks.length === 0 || p.tasks.includes("MESSAGING") || p.tasks.includes("MANAGE"))
        }))
      });
      const pageById = new Map(rawPages.map((p) => [p.id, p]));
      for (const entry of runtimeVault.getBotsByOwner(state.uid)) {
        if (entry.bot.platform !== "facebook") continue;
        const pid = entry.bot.botPlatformId || "";
        const fresh = pageById.get(pid);
        if (fresh) {
          entry.bot.name = fresh.name;
          entry.bot.avatarUrl = fresh.pictureUrl || entry.bot.avatarUrl || "";
          entry.bot.pageCategory = fresh.category || entry.bot.pageCategory || "";
          entry.bot.encryptedToken = encryptToken(fresh.accessToken);
          entry.bot.tokenMasked = maskToken(fresh.accessToken);
          entry.bot.grantedScopes = profileRes.grantedScopes || [];
          entry.bot.lastSyncAt = nowIso;
          entry.bot.lastError = "";
          runtimeVault.setBot(entry.bot, fresh.accessToken);
        } else if (entry.bot.status === "connected") {
          entry.bot.status = "error";
          entry.bot.healthStatus = "permission_error";
          entry.bot.lastError = "Page permission was removed in Meta OAuth consent.";
          runtimeVault.setBot(entry.bot, entry.plainToken);
        }
      }
      res.status(200).send(
        renderFacebookOAuthPopupHtml({
          ok: true,
          fbUserName: profileRes.name,
          pageCount: rawPages.length
        })
      );
    } catch (error) {
      res.status(500).send(
        renderFacebookOAuthPopupHtml({
          ok: false,
          error: error instanceof Error ? error.message : "Unexpected OAuth callback error."
        })
      );
    }
  });
  app.post("/api/facebook/pages/sync", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const account = runtimeVault.getFacebookAccount(req.user.uid);
      if (!account?.encryptedUserToken) {
        res.status(400).json({
          ok: false,
          error: "No authorized Facebook account linked. Click Connect with Facebook first."
        });
        return;
      }
      const userToken = decryptToken(account.encryptedUserToken);
      const profileRes = await fetchFacebookUserAndPages(userToken);
      if (!profileRes.ok) {
        res.status(400).json({ ok: false, error: profileRes.error });
        return;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const rawPages = profileRes.pages || [];
      runtimeVault.setFacebookAccount(req.user.uid, {
        ...account,
        name: profileRes.name || account.name,
        avatarUrl: profileRes.avatarUrl || account.avatarUrl,
        lastSyncedAt: nowIso,
        grantedScopes: profileRes.grantedScopes || [],
        missingScopes: profileRes.missingScopes || [],
        pages: rawPages.map((p) => ({
          pageId: p.id,
          name: p.name,
          category: p.category || "",
          avatarUrl: p.pictureUrl || "",
          encryptedPageToken: encryptToken(p.accessToken),
          tasks: p.tasks || [],
          hasMessagingPermission: (profileRes.grantedScopes || []).includes("pages_messaging") && (p.tasks.length === 0 || p.tasks.includes("MESSAGING") || p.tasks.includes("MANAGE"))
        }))
      });
      const pageById = new Map(rawPages.map((p) => [p.id, p]));
      const updatedBots = [];
      for (const entry of runtimeVault.getBotsByOwner(req.user.uid)) {
        if (entry.bot.platform !== "facebook") continue;
        const fresh = pageById.get(entry.bot.botPlatformId || "");
        if (fresh) {
          entry.bot.name = fresh.name;
          entry.bot.avatarUrl = fresh.pictureUrl || entry.bot.avatarUrl || "";
          entry.bot.pageCategory = fresh.category || entry.bot.pageCategory || "";
          entry.bot.encryptedToken = encryptToken(fresh.accessToken);
          entry.bot.tokenMasked = maskToken(fresh.accessToken);
          entry.bot.grantedScopes = profileRes.grantedScopes || [];
          entry.bot.lastSyncAt = nowIso;
          entry.bot.lastError = "";
          runtimeVault.setBot(entry.bot, fresh.accessToken);
          updatedBots.push(entry.bot);
        } else if (entry.bot.status === "connected") {
          entry.bot.status = "error";
          entry.bot.healthStatus = "permission_error";
          entry.bot.lastError = "Page permission removed in Facebook account settings.";
          runtimeVault.setBot(entry.bot, entry.plainToken);
          updatedBots.push(entry.bot);
        }
      }
      const status = await buildFacebookStatusForOwner(
        req.user.uid,
        resolvePublicBaseUrl(req),
        req.headers.authorization
      );
      res.json({ ok: true, status, updatedBots });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to sync Facebook Pages."
      });
    }
  });
  app.post("/api/facebook/pages/connect", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const { pageId } = req.body || {};
      const cleanPageId = String(pageId || "").trim();
      if (!/^\d{5,64}$/.test(cleanPageId)) {
        res.status(400).json({ ok: false, error: "Valid numeric Facebook Page ID is required." });
        return;
      }
      const account = runtimeVault.getFacebookAccount(req.user.uid);
      const vaultPage = account?.pages.find((p) => p.pageId === cleanPageId);
      if (!vaultPage) {
        res.status(404).json({
          ok: false,
          error: "Selected Page not found in authorized Facebook account. Please sync or re-authorize."
        });
        return;
      }
      const botId = `fb_${req.user.uid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12)}_${cleanPageId}`;
      const isAdminCaller = await isCallerAdmin(req.user, req.headers.authorization);
      const [fsBots, vaultBots] = await Promise.all([
        fetchUserBotsFromFirestore(req.user.uid, req.headers.authorization),
        Promise.resolve(runtimeVault.getBotsByOwner(req.user.uid))
      ]);
      const mergedBotsMap = /* @__PURE__ */ new Map();
      for (const b of fsBots) mergedBotsMap.set(b.id, b);
      for (const v of vaultBots) mergedBotsMap.set(v.bot.id, v.bot);
      const existingBot = mergedBotsMap.get(botId);
      if (!isAdminCaller && !existingBot) {
        const sub = await checkOwnerSubscription(
          req.user.uid,
          req.user.email,
          req.headers.authorization
        );
        const fbCount = Array.from(mergedBotsMap.values()).filter(
          (b) => b.platform === "facebook"
        ).length;
        if (fbCount >= sub.maxFacebookPages) {
          res.status(403).json({
            ok: false,
            error: `\u101E\u1004\u1037\u103A Plan (${sub.planName}) \u1010\u103D\u1004\u103A Facebook Page \u1021\u1019\u103B\u102C\u1038\u1006\u102F\u1036\u1038 ${sub.maxFacebookPages} \u1001\u102F\u101E\u102C \u1001\u103B\u102D\u1010\u103A\u1006\u1000\u103A\u1001\u103D\u1004\u1037\u103A\u1015\u103C\u102F\u1011\u102C\u1038\u1015\u102B\u101E\u100A\u103A\u104B`
          });
          return;
        }
      }
      const plainPageToken = decryptToken(vaultPage.encryptedPageToken);
      const subRes = await subscribeFacebookPageWebhook(cleanPageId, plainPageToken);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const baseUrl = resolvePublicBaseUrl(req);
      const targetWebhookUrl = `${baseUrl}/api/webhooks/facebook`;
      const botRecord = {
        id: botId,
        ownerUid: req.user.uid,
        name: vaultPage.name,
        platform: "facebook",
        status: "connected",
        encryptedToken: vaultPage.encryptedPageToken,
        tokenMasked: maskToken(plainPageToken),
        botUsername: vaultPage.category || "Facebook Page",
        botPlatformId: cleanPageId,
        avatarUrl: vaultPage.avatarUrl || "",
        pageCategory: vaultPage.category || "",
        oauthConnectedAt: account?.connectedAt || nowIso,
        grantedScopes: account?.grantedScopes || [],
        webhookUrl: targetWebhookUrl,
        webhookStatus: subRes.ok ? "active" : "error",
        webhookSubscribed: subRes.ok,
        syncMode: "webhook",
        lastSyncAt: nowIso,
        lastError: subRes.ok ? "" : subRes.error || "Failed to subscribe Messenger webhook",
        healthStatus: subRes.ok ? "connected" : "webhook_error",
        lastCheckedAt: nowIso,
        healthErrorDetails: subRes.ok ? "Facebook Page connected and subscribed to Messenger webhooks." : subRes.error || "Webhook subscription pending Meta App verification.",
        permissions: existingBot?.permissions || {
          allowBroadcast: true,
          allowFlows: false,
          allowMedia: true,
          autoCreateCustomer: true
        }
      };
      runtimeVault.setBot(botRecord, plainPageToken);
      res.json({
        ok: true,
        bot: botRecord,
        webhookSubscribed: subRes.ok,
        warning: subRes.ok ? void 0 : subRes.error
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to connect Facebook Page."
      });
    }
  });
  app.post("/api/facebook/pages/:botId/disconnect", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const botId = String(req.params.botId || "").trim();
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: You do not own this Page connection." });
        return;
      }
      const entry = ownership.entry;
      if (!entry || entry.bot.platform !== "facebook") {
        res.status(404).json({ ok: false, error: "Facebook Page bot not found in vault." });
        return;
      }
      if (entry.bot.botPlatformId && entry.plainToken) {
        await unsubscribeFacebookPageWebhook(entry.bot.botPlatformId, entry.plainToken);
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const updatedBot = {
        ...entry.bot,
        status: "disconnected",
        webhookStatus: "unset",
        webhookSubscribed: false,
        healthStatus: "disconnected",
        lastCheckedAt: nowIso,
        healthErrorDetails: "Facebook Page disconnected by owner.",
        lastError: ""
      };
      runtimeVault.setBot(updatedBot, entry.plainToken);
      res.json({ ok: true, bot: updatedBot });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to disconnect Facebook Page."
      });
    }
  });
  app.post("/api/facebook/pages/:botId/reconnect", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    try {
      const botId = String(req.params.botId || "").trim();
      const ownership = await assertStrictBotOwner(botId, req);
      if (!ownership.allowed) {
        res.status(403).json({ ok: false, error: "Forbidden: You do not own this Page connection." });
        return;
      }
      const entry = ownership.entry;
      if (!entry || entry.bot.platform !== "facebook") {
        res.status(404).json({ ok: false, error: "Facebook Page bot not found in vault." });
        return;
      }
      const account = runtimeVault.getFacebookAccount(req.user.uid);
      const freshPage = account?.pages.find((p) => p.pageId === entry.bot.botPlatformId);
      const plainToken = freshPage ? decryptToken(freshPage.encryptedPageToken) : entry.plainToken;
      const encryptedTok = freshPage ? freshPage.encryptedPageToken : encryptToken(plainToken);
      const pageId = entry.bot.botPlatformId || "";
      const subRes = await subscribeFacebookPageWebhook(pageId, plainToken);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const baseUrl = resolvePublicBaseUrl(req);
      const updatedBot = {
        ...entry.bot,
        name: freshPage?.name || entry.bot.name,
        avatarUrl: freshPage?.avatarUrl || entry.bot.avatarUrl || "",
        encryptedToken: encryptedTok,
        tokenMasked: maskToken(plainToken),
        status: "connected",
        webhookUrl: `${baseUrl}/api/webhooks/facebook`,
        webhookStatus: subRes.ok ? "active" : "error",
        webhookSubscribed: subRes.ok,
        healthStatus: subRes.ok ? "connected" : "webhook_error",
        lastSyncAt: nowIso,
        lastCheckedAt: nowIso,
        lastError: subRes.ok ? "" : subRes.error || "",
        healthErrorDetails: subRes.ok ? "Facebook Page reconnected and Messenger webhook active." : subRes.error || "Webhook subscription failed."
      };
      runtimeVault.setBot(updatedBot, plainToken);
      res.json({ ok: true, bot: updatedBot, webhookSubscribed: subRes.ok, warning: subRes.error });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : "Failed to reconnect Facebook Page."
      });
    }
  });
  app.post("/api/facebook/disconnect-account", requireAuth, enforceNotUnderMaintenance, async (req, res) => {
    runtimeVault.deleteFacebookAccount(req.user.uid);
    res.json({ ok: true });
  });
  app.get(["/api/webhooks/facebook", "/api/webhooks/facebook/"], (req, res) => {
    const mode = String(req.query["hub.mode"] || "");
    const token = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    const expected = getMetaAppConfig().verifyToken;
    if (mode === "subscribe" && token) {
      try {
        const a = Buffer.from(expected, "utf8");
        const b = Buffer.from(token, "utf8");
        if (a.length === b.length && crypto6.timingSafeEqual(a, b)) {
          res.status(200).send(challenge);
          return;
        }
      } catch {
      }
    }
    res.status(403).json({ ok: false, error: "Meta webhook verify_token mismatch." });
  });
  app.post(["/api/webhooks/facebook", "/api/webhooks/facebook/"], async (req, res) => {
    const metaCfg = getMetaAppConfig();
    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    const sigHeader = req.headers["x-hub-signature-256"];
    if (!metaCfg.appSecret) {
      res.status(503).json({
        ok: false,
        error: "Meta Webhook disabled: META_APP_SECRET is not configured on the server."
      });
      return;
    }
    if (!verifyMetaWebhookSignature(rawBody, sigHeader, metaCfg.appSecret)) {
      emitSecurityEvent({
        type: "unauthorized_access",
        severity: "warning",
        ipAddress: getClientIp(req),
        route: "/api/webhooks/facebook",
        message: "Rejected Facebook webhook request with invalid X-Hub-Signature-256"
      });
      res.status(403).json({ ok: false, error: "Invalid X-Hub-Signature-256." });
      return;
    }
    const body = req.body || {};
    const handleFacebookPayload = async () => {
      if (body.object !== "page" || !Array.isArray(body.entry)) return;
      for (const pageEntry of body.entry) {
        const pageId = String(pageEntry.id || "").trim();
        if (!pageId || !Array.isArray(pageEntry.messaging)) continue;
        const matchingBots = runtimeVault.getAllBots().filter(
          (b) => b.bot.platform === "facebook" && b.bot.botPlatformId === pageId && b.bot.status === "connected"
        );
        if (matchingBots.length === 0) continue;
        for (const event of pageEntry.messaging) {
          if (event.message?.is_echo) continue;
          const psid = String(event.sender?.id || "").trim();
          if (!psid || psid === pageId) continue;
          let messageType = "text";
          let text = "";
          let mediaUrl = "";
          let fileName = "";
          let platformMessageId = "";
          if (event.message) {
            platformMessageId = String(event.message.mid || `fb_${Date.now()}`);
            text = String(event.message.text || "");
            const firstAtt = event.message.attachments?.[0];
            if (firstAtt) {
              const attType = String(firstAtt.type || "");
              const url = String(firstAtt.payload?.url || "");
              if (attType === "image") {
                messageType = "image";
                mediaUrl = url;
                if (!text) text = "[Photo]";
              } else if (attType === "audio") {
                messageType = "audio";
                mediaUrl = url;
                fileName = "voice-message.mp4";
                if (!text) text = "[Audio Message]";
              } else if (attType === "video" || attType === "file") {
                messageType = "file";
                mediaUrl = url;
                fileName = attType === "video" ? "video.mp4" : "attachment";
                if (!text) text = attType === "video" ? "[Video]" : "[File Attachment]";
              } else if (attType === "fallback") {
                text = text || String(firstAtt.payload?.title || "[Shared Link]");
              }
            } else if (event.message.sticker_id) {
              text = `[Sticker ${event.message.sticker_id}]`;
            }
            if (!text) text = "[Facebook Messenger Message]";
          } else if (event.postback) {
            platformMessageId = String(event.postback.mid || `fb_pb_${event.timestamp || Date.now()}`);
            text = String(event.postback.title || event.postback.payload || "[Button Postback]");
          } else if (event.optin) {
            platformMessageId = `fb_optin_${event.timestamp || Date.now()}`;
            text = event.optin.ref ? `[Opt-in: ${event.optin.ref}]` : "[Customer Opted In]";
          } else {
            continue;
          }
          const timestampIso = new Date(
            typeof event.timestamp === "number" ? event.timestamp : Date.now()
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
              timestampIso
            });
          }
        }
      }
    };
    if (IS_SERVERLESS3) {
      try {
        await handleFacebookPayload();
      } catch (err) {
        console.error("Facebook webhook error:", err);
      }
      res.status(200).send("EVENT_RECEIVED");
    } else {
      res.status(200).send("EVENT_RECEIVED");
      void handleFacebookPayload().catch((err) => {
        console.error("Facebook webhook background error:", err);
      });
    }
  });
  app.use("/api", (req, res) => {
    res.status(404).json({
      ok: false,
      code: "API_ROUTE_NOT_FOUND",
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
  });
  app.use(
    (err, _req, res, _next) => {
      const message = err instanceof Error ? err.message : "Internal server error";
      const status = typeof err?.status === "number" ? err.status : 500;
      if (!res.headersSent) {
        res.status(status).json({ ok: false, error: message });
      }
    }
  );
  return { app, processTelegramUpdate };
}

// src/server/vercelEntry.ts
var cachedApp = null;
function getApp() {
  if (!cachedApp) {
    cachedApp = createApp().app;
  }
  return cachedApp;
}
function handler(req, res) {
  try {
    const rawUrl = req.url || "/";
    const parsed = new URL(rawUrl, "http://localhost");
    const vpath = parsed.searchParams.get("__vpath");
    if (vpath) {
      parsed.searchParams.delete("__vpath");
      const cleanPath = vpath.startsWith("/") ? vpath : `/${vpath}`;
      const qs = parsed.searchParams.toString();
      req.url = qs ? `${cleanPath}?${qs}` : cleanPath;
    }
    const app = getApp();
    return app(req, res);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : "Serverless invocation error"
      })
    );
  }
}
export {
  handler as default
};
