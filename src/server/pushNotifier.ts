import fs from 'fs';
import { runtimeVault } from './cryptoVault.ts';
import { getServerFirebaseConfig } from './firebaseConfig.ts';
import { maskSensitiveText, sendViberMessage } from './botApis.ts';
import {
  fetchNotificationPolicyFromFirestore,
  fetchUserProfileFromFirestore,
} from './firestoreRest.ts';
import type {
  NotificationChannelStatus,
  OwnerNotificationConfig,
  Platform,
} from '../types.ts';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const DEFAULT_FALLBACK_URL = 'https://gen-lang-client-0250089335.web.app';

let policyCache: { checkedAtMs: number; globalEnabled: boolean } | null = null;

export function invalidateNotificationPolicyCache() {
  policyCache = null;
}

export async function getEffectiveTelegramNotifyGlobalEnabled(
  authHeader?: string,
  forceRefresh = false
): Promise<boolean> {
  if (!forceRefresh && policyCache && Date.now() - policyCache.checkedAtMs < 15_000) {
    return policyCache.globalEnabled;
  }
  const remote = await fetchNotificationPolicyFromFirestore(authHeader);
  if (remote && typeof remote.telegramOwnerNotificationsEnabled === 'boolean') {
    runtimeVault.setTelegramOwnerNotifyGlobalEnabled(remote.telegramOwnerNotificationsEnabled);
    policyCache = {
      checkedAtMs: Date.now(),
      globalEnabled: remote.telegramOwnerNotificationsEnabled,
    };
    return remote.telegramOwnerNotificationsEnabled;
  }
  const fallback = runtimeVault.isTelegramOwnerNotifyGlobalEnabled();
  policyCache = { checkedAtMs: Date.now(), globalEnabled: fallback };
  return fallback;
}

export async function isTelegramOwnerNotifyPermitted(
  ownerUid: string,
  authHeader?: string
): Promise<{
  permitted: boolean;
  globalEnabled: boolean;
  userAllowed: boolean;
  reason?: string;
}> {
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
      reason: 'Telegram Owner Notifications are currently paused globally by the Administrator.',
    };
  }
  if (!userAllowed) {
    return {
      permitted: false,
      globalEnabled: true,
      userAllowed: false,
      reason: 'Telegram Owner Notifications are disabled for your account by the Administrator.',
    };
  }
  return {
    permitted: true,
    globalEnabled: true,
    userAllowed: true,
  };
}

let fcmHealthCache: {
  checkedAtMs: number;
  serverReady: boolean;
  reason: string;
} | null = null;

function buildCustomerChatUrl(baseUrl: string | undefined, customerId: string): string {
  const cleanBase = (baseUrl || '').trim().replace(/\/+$/, '') || DEFAULT_FALLBACK_URL;
  return `${cleanBase}/?nav=inbox&customerId=${encodeURIComponent(customerId)}`;
}

function isHttpsButtonUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1';
  } catch {
    return false;
  }
}

function formatPlatformLabel(platform: Platform | string): string {
  if (platform === 'telegram') return 'Telegram';
  if (platform === 'viber') return 'Viber';
  if (platform === 'facebook') return 'Facebook Messenger';
  return String(platform || 'Bot');
}

function formatReadableTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-US', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

async function getFirebaseAdminApp() {
  const adminAppMod = await import('firebase-admin/app');
  if (adminAppMod.getApps().length > 0) {
    return adminAppMod.getApp();
  }
  const firebaseConfig = getServerFirebaseConfig();
  const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (saJson) {
    const parsed = JSON.parse(saJson) as Record<string, string>;
    return adminAppMod.initializeApp({
      credential: adminAppMod.cert(parsed),
      projectId: parsed.project_id || firebaseConfig.projectId,
    });
  }
  return adminAppMod.initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

export async function checkFcmServerHealth(force = false): Promise<{
  serverReady: boolean;
  reason: string;
}> {
  if (!force && fcmHealthCache && Date.now() - fcmHealthCache.checkedAtMs < 60_000) {
    return {
      serverReady: fcmHealthCache.serverReady,
      reason: fcmHealthCache.reason,
    };
  }

  try {
    const hasSaJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
    const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    const hasCredsFile = Boolean(credsPath && fs.existsSync(credsPath));

    const app = await getFirebaseAdminApp();
    if (hasSaJson || hasCredsFile) {
      fcmHealthCache = {
        checkedAtMs: Date.now(),
        serverReady: true,
        reason: 'Firebase Admin Messaging credentials configured.',
      };
      return { serverReady: true, reason: fcmHealthCache.reason };
    }

    if (app.options.credential) {
      try {
        const tok = await Promise.race([
          app.options.credential.getAccessToken(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (tok && tok.access_token) {
          fcmHealthCache = {
            checkedAtMs: Date.now(),
            serverReady: true,
            reason: 'Application Default Credentials available for FCM.',
          };
          return { serverReady: true, reason: fcmHealthCache.reason };
        }
      } catch {
        // Ignore and inspect below
      }
    }

    fcmHealthCache = {
      checkedAtMs: Date.now(),
      serverReady: false,
      reason:
        'FCM server push requires Firebase Admin Messaging credentials (FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS with Cloud Messaging Admin permission).',
    };
    return { serverReady: false, reason: fcmHealthCache.reason };
  } catch (err) {
    const reason = maskSensitiveText(
      err instanceof Error ? err.message : 'Unable to initialize Firebase Admin Messaging.'
    );
    fcmHealthCache = {
      checkedAtMs: Date.now(),
      serverReady: false,
      reason,
    };
    return { serverReady: false, reason };
  }
}

export async function sendTelegramOwnerNotification(params: {
  ownerUid: string;
  config: OwnerNotificationConfig;
  customerName: string;
  customerId: string;
  botName: string;
  platform: Platform | string;
  messagePreview: string;
  timestampIso: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const chatId = params.config.telegramChatId?.trim();
  if (!chatId) {
    return { ok: false, error: 'Personal Telegram Chat ID is not configured.' };
  }

  const ownerBots = runtimeVault
    .getBotsByOwner(params.ownerUid)
    .filter((b) => b.bot.platform === 'telegram' && b.bot.status === 'connected' && b.plainToken);

  const selectedEntry =
    (params.config.telegramBotId &&
      ownerBots.find((b) => b.bot.id === params.config.telegramBotId)) ||
    ownerBots[0];

  if (!selectedEntry) {
    return {
      ok: false,
      error: 'No connected Telegram bot is available to deliver owner notifications.',
    };
  }

  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const timeStr = formatReadableTime(params.timestampIso);
  const preview = (params.messagePreview || '[Attachment]').trim().slice(0, 320);

  const lines = [
    `🔔 New ${formatPlatformLabel(params.platform)} Message`,
    `👤 Customer: ${params.customerName}`,
    `🤖 Bot: ${params.botName}`,
    `🕒 Time: ${timeStr}`,
    `💬 Message: ${preview}`,
    '',
    `🔗 Open Chat: ${chatUrl}`,
  ];

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: lines.join('\n'),
    disable_web_page_preview: true,
  };

  if (isHttpsButtonUrl(chatUrl)) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: 'Open Customer Chat', url: chatUrl }]],
    };
  }

  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${selectedEntry.plainToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { ok?: boolean; description?: string };
    if (!json.ok) {
      const errMsg = maskSensitiveText(json.description || 'Telegram notification sendMessage failed.');
      runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
        ok: false,
        error: errMsg,
        botName: selectedEntry.bot.name,
      });
      return {
        ok: false,
        error: errMsg,
      };
    }
    runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
      ok: true,
      botName: selectedEntry.bot.name,
    });
    return { ok: true };
  } catch (err) {
    const errMsg = maskSensitiveText(
      err instanceof Error ? err.message : 'Telegram notification request failed.'
    );
    runtimeVault.recordTelegramNotifyAttempt(params.ownerUid, {
      ok: false,
      error: errMsg,
      botName: selectedEntry.bot.name,
    });
    return {
      ok: false,
      error: errMsg,
    };
  }
}

export async function sendViberOwnerNotification(params: {
  ownerUid: string;
  config: OwnerNotificationConfig;
  customerName: string;
  customerId: string;
  botName: string;
  platform: Platform | string;
  messagePreview: string;
  timestampIso: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  const targets = new Map<string, { botId: string; subscriberId: string }>();

  for (const sub of params.config.viberSubscribers || []) {
    if (sub.botId && sub.subscriberId) {
      targets.set(`${sub.botId}:${sub.subscriberId}`, {
        botId: sub.botId,
        subscriberId: sub.subscriberId,
      });
    }
  }
  if (params.config.viberBotId && params.config.viberUserId) {
    targets.set(`${params.config.viberBotId}:${params.config.viberUserId}`, {
      botId: params.config.viberBotId,
      subscriberId: params.config.viberUserId,
    });
  }

  if (targets.size === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: 'No authorized Viber subscriber configured for owner notifications.',
    };
  }

  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const timeStr = formatReadableTime(params.timestampIso);
  const preview = (params.messagePreview || '[Attachment]').trim().slice(0, 320);

  const text = [
    `🔔 New ${formatPlatformLabel(params.platform)} Message`,
    `Customer: ${params.customerName}`,
    `Bot: ${params.botName}`,
    `Time: ${timeStr}`,
    `Message: ${preview}`,
    `Open Chat: ${chatUrl}`,
  ].join('\n');

  let sentCount = 0;
  const errors: string[] = [];

  for (const target of targets.values()) {
    const entry = runtimeVault.getBot(target.botId);
    if (
      !entry ||
      entry.bot.ownerUid !== params.ownerUid ||
      entry.bot.platform !== 'viber' ||
      entry.bot.status !== 'connected' ||
      !entry.plainToken
    ) {
      errors.push(`Viber bot "${target.botId}" is not connected.`);
      continue;
    }

    const res = await sendViberMessage(entry.plainToken, target.subscriberId, {
      messageType: 'text',
      text,
      senderName: 'ForeverBot Alert',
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
      error: errors[0] || 'Viber owner notification failed.',
    };
  }

  return {
    ok: true,
    sentCount,
    ...(errors.length > 0 ? { error: errors[0] } : {}),
  };
}

export async function sendFcmMulticast(params: {
  ownerUid: string;
  title: string;
  body: string;
  customerId: string;
  botId: string;
  platform: Platform | string;
  messageId?: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  const devices = runtimeVault.getFcmDevicesForOwner(params.ownerUid);
  if (devices.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: 'No registered Android / Web push devices found for this account.',
    };
  }

  const chatUrl = buildCustomerChatUrl(params.baseUrl, params.customerId);
  const tokens = devices.map((d) => d.plainToken);

  try {
    const app = await getFirebaseAdminApp();
    const { getMessaging } = await import('firebase-admin/messaging');
    const messaging = getMessaging(app);

    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: params.title.slice(0, 120),
        body: params.body.slice(0, 240),
      },
      data: {
        customerId: params.customerId,
        botId: params.botId,
        platform: String(params.platform),
        messageId: params.messageId || '',
        url: chatUrl,
        clickAction: 'OPEN_INBOX',
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'foreverbot_messages',
          tag: params.customerId,
          clickAction: 'OPEN_INBOX',
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
        },
        notification: {
          title: params.title.slice(0, 120),
          body: params.body.slice(0, 240),
          icon: '/pwa-192x192.png',
          badge: '/favicon-32x32.png',
          tag: `foreverbot-${params.customerId}`,
          renotify: true,
        },
        fcmOptions: {
          link: chatUrl,
        },
      },
    });

    const deadTokens: string[] = [];
    let firstError = '';
    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error) {
        const code = resp.error.code || '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          deadTokens.push(tokens[idx]);
        }
        if (!firstError) {
          firstError = maskSensitiveText(resp.error.message || code || 'FCM send error');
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
        error: firstError || 'FCM push delivery returned 0 successful sends.',
      };
    }

    return {
      ok: true,
      sentCount: response.successCount,
      ...(firstError ? { error: firstError } : {}),
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Firebase Cloud Messaging error.';
    return {
      ok: false,
      sentCount: 0,
      error: maskSensitiveText(rawMsg),
    };
  }
}

export async function dispatchOwnerNotifications(params: {
  ownerUid: string;
  botId: string;
  botName: string;
  platform: Platform;
  customerId: string;
  customerName: string;
  messageId: string;
  dedupeKeyId: string;
  messagePreview: string;
  timestampIso: string;
  baseUrl?: string;
}): Promise<void> {
  const dedupeKey = `notif:${params.ownerUid}:${params.dedupeKeyId}`;
  if (runtimeVault.hasNotifiedMessage(dedupeKey)) {
    return;
  }
  runtimeVault.markNotifiedMessage(dedupeKey);

  const config = runtimeVault.getNotificationConfig(params.ownerUid);
  const resolvedBase =
    params.baseUrl || runtimeVault.getOwnerBaseUrl(params.ownerUid) || DEFAULT_FALLBACK_URL;

  const tasks: Array<Promise<unknown>> = [];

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
          baseUrl: resolvedBase,
        })
      );
    }
  }

  if (
    config.viberEnabled &&
    ((config.viberSubscribers && config.viberSubscribers.length > 0) ||
      (config.viberBotId && config.viberUserId))
  ) {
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
        baseUrl: resolvedBase,
      })
    );
  }

  if (config.fcmPushEnabled) {
    tasks.push(
      sendFcmMulticast({
        ownerUid: params.ownerUid,
        title: `ForeverBot · ${formatPlatformLabel(params.platform)} (${params.botName})`,
        body: `${params.customerName}: ${(params.messagePreview || '[Attachment]').slice(0, 180)}`,
        customerId: params.customerId,
        botId: params.botId,
        platform: params.platform,
        messageId: params.messageId,
        baseUrl: resolvedBase,
      })
    );
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}

export async function buildNotificationChannelStatus(
  ownerUid: string,
  authHeader?: string
): Promise<NotificationChannelStatus> {
  const config = runtimeVault.getNotificationConfig(ownerUid);
  const ownerBots = runtimeVault.getBotsByOwner(ownerUid);
  const tgBots = ownerBots.filter(
    (b) => b.bot.platform === 'telegram' && b.bot.status === 'connected'
  );
  const viberBots = ownerBots.filter(
    (b) => b.bot.platform === 'viber' && b.bot.status === 'connected'
  );

  const selectedTg =
    (config.telegramBotId && tgBots.find((b) => b.bot.id === config.telegramBotId)) ||
    tgBots[0];

  const subSet = new Set<string>();
  for (const s of config.viberSubscribers || []) {
    if (s.botId && s.subscriberId) subSet.add(`${s.botId}:${s.subscriberId}`);
  }
  if (config.viberBotId && config.viberUserId) {
    subSet.add(`${config.viberBotId}:${config.viberUserId}`);
  }

  const selectedViber =
    (config.viberBotId && viberBots.find((b) => b.bot.id === config.viberBotId)) ||
    viberBots[0];

  const devices = runtimeVault.getFcmDevicesForOwner(ownerUid);
  const [fcmHealth, tgPerm] = await Promise.all([
    checkFcmServerHealth(),
    isTelegramOwnerNotifyPermitted(ownerUid, authHeader),
  ]);
  const tgTelemetry = runtimeVault.getTelegramNotifyTelemetry(ownerUid);

  return {
    telegram: {
      enabled: Boolean(config.telegramEnabled),
      connected: Boolean(config.telegramChatId && selectedTg && tgPerm.permitted),
      allowedByAdmin: tgPerm.userAllowed,
      globalEnabled: tgPerm.globalEnabled,
      sentCount: tgTelemetry.sentCount || 0,
      lastSentAt: tgTelemetry.lastSentAt || '',
      lastError: tgTelemetry.lastError || '',
      chatId: config.telegramChatId || '',
      botName: selectedTg?.bot.name || '',
      detail: !tgPerm.globalEnabled
        ? 'Paused globally by Administrator.'
        : !tgPerm.userAllowed
        ? 'Disabled for your account by Administrator.'
        : !selectedTg
        ? 'Connect at least 1 Telegram bot in Bot Management.'
        : !config.telegramChatId
        ? 'Link your personal Telegram account or enter your Telegram Chat ID.'
        : config.telegramEnabled
        ? `Active via ${selectedTg.bot.name} -> Chat ${config.telegramChatId}`
        : `Linked to ${selectedTg.bot.name} (Currently switched OFF)`,
    },
    viber: {
      enabled: Boolean(config.viberEnabled),
      connected: Boolean(subSet.size > 0 && viberBots.length > 0),
      subscriberCount: subSet.size,
      botName: selectedViber?.bot.name || '',
      detail:
        viberBots.length === 0
          ? 'Connect at least 1 Viber bot in Bot Management.'
          : subSet.size === 0
          ? 'Add or link at least 1 authorized Viber subscriber.'
          : config.viberEnabled
          ? `Active for ${subSet.size} authorized Viber subscriber(s).`
          : `${subSet.size} subscriber(s) ready (Currently switched OFF)`,
    },
    fcm: {
      enabled: Boolean(config.fcmPushEnabled),
      serverReady: fcmHealth.serverReady,
      registeredDevices: devices.length,
      detail: !fcmHealth.serverReady
        ? fcmHealth.reason
        : devices.length === 0
        ? 'No Android / Browser devices registered yet.'
        : config.fcmPushEnabled
        ? `Ready across ${devices.length} registered device(s).`
        : `${devices.length} device(s) registered (Currently switched OFF)`,
    },
  };
}

export async function sendTestOwnerNotification(params: {
  ownerUid: string;
  channel: 'telegram' | 'viber' | 'fcm' | 'all';
  baseUrl?: string;
  authHeader?: string;
}): Promise<{
  ok: boolean;
  results: Record<string, { ok: boolean; sentCount?: number; error?: string }>;
}> {
  const config = runtimeVault.getNotificationConfig(params.ownerUid);
  const nowIso = new Date().toISOString();
  const baseUrl =
    params.baseUrl || runtimeVault.getOwnerBaseUrl(params.ownerUid) || DEFAULT_FALLBACK_URL;
  const results: Record<string, { ok: boolean; sentCount?: number; error?: string }> = {};

  if (params.channel === 'telegram' || params.channel === 'all') {
    const perm = await isTelegramOwnerNotifyPermitted(params.ownerUid, params.authHeader);
    if (!perm.permitted) {
      results.telegram = {
        ok: false,
        error: perm.reason || 'Telegram Owner Notifications are disabled by Administrator.',
      };
    } else {
      results.telegram = await sendTelegramOwnerNotification({
        ownerUid: params.ownerUid,
        config,
        customerName: 'ForeverBot Test Verification',
        customerId: 'test_verification',
        botName: 'ForeverBot System',
        platform: 'telegram',
        messagePreview: 'Real-time Telegram owner notification test succeeded.',
        timestampIso: nowIso,
        baseUrl,
      });
    }
  }

  if (params.channel === 'viber' || params.channel === 'all') {
    results.viber = await sendViberOwnerNotification({
      ownerUid: params.ownerUid,
      config,
      customerName: 'ForeverBot Test Verification',
      customerId: 'test_verification',
      botName: 'ForeverBot System',
      platform: 'viber',
      messagePreview: 'Real-time Viber owner notification test succeeded.',
      timestampIso: nowIso,
      baseUrl,
    });
  }

  if (params.channel === 'fcm' || params.channel === 'all') {
    results.fcm = await sendFcmMulticast({
      ownerUid: params.ownerUid,
      title: 'ForeverBot · Test Push Alert',
      body: 'Android & Background Push Notifications are working on this device.',
      customerId: 'test_verification',
      botId: 'system_test',
      platform: 'telegram',
      messageId: `test_${Date.now()}`,
      baseUrl,
    });
  }

  const anySucceeded = Object.values(results).some((r) => r.ok);
  return { ok: anySucceeded, results };
}
