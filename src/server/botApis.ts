import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import net from 'net';
import type { BotHealthStatus, BotRecord, MessageType } from '../types.ts';
import { getEncryptionSecret } from './cryptoVault.ts';
import { runFacebookPageTechnicalHealthCheck } from './facebookApi.ts';

export function maskSensitiveText(input: string): string {
  return String(input || '')
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, '***REDACTED_TG_TOKEN***')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer ***REDACTED***')
    .replace(/\bEAA[A-Za-z0-9]{25,}\b/g, '***REDACTED_META_TOKEN***')
    .replace(/\b[0-9a-f]{12,}-[0-9a-f]{12,}-[0-9a-f]{12,}\b/gi, '***REDACTED_VIBER_TOKEN***');
}

export interface BotConnectionTestResult {
  ok: boolean;
  platformId?: string;
  username?: string;
  displayName?: string;
  subscribersCount?: number;
  webhookUrl?: string;
  pendingUpdateCount?: number;
  lastTelegramWebhookError?: string;
  error?: string;
}

export interface BotTechnicalHealthReport {
  botId: string;
  healthStatus: BotHealthStatus;
  lastCheckedAt: string;
  errorDetails: string;
  webhookUrl?: string;
  pendingUpdateCount?: number;
}

export interface SendMessageResult {
  ok: boolean;
  platformMessageId?: string;
  error?: string;
}

export interface WebhookReachabilityResult {
  reachable: boolean;
  blockedByAuthProxy: boolean;
  statusCode: number;
  reason?: string;
}

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const VIBER_API_BASE = 'https://chatapi.viber.com/pa';

/**
 * Deterministic HMAC-based secret token (1-64 chars matching Telegram [A-Za-z0-9_-])
 * used to verify X-Telegram-Bot-Api-Secret-Token on incoming webhooks.
 */
export function deriveTelegramSecretToken(botId: string): string {
  return crypto
    .createHmac('sha256', getEncryptionSecret())
    .update(`tg-wh:${botId}`)
    .digest('base64url')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48);
}

export function verifyTelegramSecretToken(
  botId: string,
  headerToken: string | undefined
): boolean {
  if (!headerToken) return false;
  const expected = deriveTelegramSecretToken(botId);
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(headerToken.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * SSRF guard for user-provided media URLs. Blocks loopback, private, link-local,
 * metadata IPs, and non-HTTP(S) schemes. Allows relative `/uploads/...` paths.
 */
export function isSafeMediaUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/api/uploads/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    const ipType = net.isIP(host);
    if (ipType === 4) {
      const octets = host.split('.').map(Number);
      const [a, b] = octets;
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    } else if (ipType === 6) {
      if (
        host === '::1' ||
        host.startsWith('fe80:') ||
        host.startsWith('fc') ||
        host.startsWith('fd')
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes whether external platforms (Viber & Telegram servers) can actually reach `{baseUrl}/api/health`
 * without hitting a login wall (like AI Studio private preview `ais-dev-*` HTTP 302 Google IAP).
 */
export async function diagnoseWebhookReachability(
  baseUrl: string
): Promise<WebhookReachabilityResult> {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('https://')) {
    return {
      reachable: false,
      blockedByAuthProxy: false,
      statusCode: 0,
      reason:
        'Webhook URL သည် Public HTTPS Domain ဖြစ်ရန်လိုအပ်ပါသည် (localhost / http မရပါ)။ Telegram အတွက် Polling Mode ကိုသုံးနိုင်ပါသည်။',
    };
  }

  try {
    const parsed = new URL(clean);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return {
        reachable: false,
        blockedByAuthProxy: false,
        statusCode: 0,
        reason: 'Localhost URL ကို Viber/Telegram Webhook အဖြစ် သုံး၍မရပါ။',
      };
    }

    const res = await fetch(`${clean}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(4500),
    });

    if (
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308 ||
      res.status === 401 ||
      res.status === 403
    ) {
      return {
        reachable: false,
        blockedByAuthProxy: true,
        statusCode: res.status,
        reason:
          'လက်ရှိ Preview URL (ais-dev) သည် Login Proxy (HTTP ' +
          res.status +
          ') ဖြင့် ပိတ်ထားသောကြောင့် Viber နှင့် Telegram Server များမှ Webhook စာမပို့နိုင်ပါ။ Telegram ကို Polling Mode ဖြင့် ချိတ်ပါ သို့မဟုတ် Public HTTPS / Share URL ကို Channel Settings တွင် ထည့်ပါ။',
      };
    }

    if (!res.ok) {
      return {
        reachable: false,
        blockedByAuthProxy: false,
        statusCode: res.status,
        reason: `Public API health check returned HTTP ${res.status}.`,
      };
    }

    return {
      reachable: true,
      blockedByAuthProxy: false,
      statusCode: res.status,
    };
  } catch (error) {
    return {
      reachable: false,
      blockedByAuthProxy: false,
      statusCode: 0,
      reason: error instanceof Error ? error.message : 'Unable to reach webhook host.',
    };
  }
}

export async function testTelegramBot(token: string): Promise<BotConnectionTestResult> {
  try {
    const [meRes, whRes] = await Promise.all([
      fetch(`${TELEGRAM_API_BASE}/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${TELEGRAM_API_BASE}/bot${token}/getWebhookInfo`, {
        signal: AbortSignal.timeout(8000),
      }),
    ]);
    const meJson = (await meRes.json()) as {
      ok: boolean;
      description?: string;
      result?: { id: number; username?: string; first_name?: string };
    };
    if (!meJson.ok || !meJson.result) {
      return {
        ok: false,
        error: meJson.description || 'Telegram API rejected the bot token.',
      };
    }

    let webhookUrl = '';
    let pendingUpdateCount = 0;
    let lastTelegramWebhookError = '';
    try {
      const whJson = (await whRes.json()) as {
        ok: boolean;
        result?: {
          url?: string;
          pending_update_count?: number;
          last_error_message?: string;
        };
      };
      if (whJson.ok && whJson.result) {
        webhookUrl = whJson.result.url || '';
        pendingUpdateCount = whJson.result.pending_update_count || 0;
        lastTelegramWebhookError = whJson.result.last_error_message || '';
      }
    } catch {
      // ignore webhook info error
    }

    return {
      ok: true,
      platformId: String(meJson.result.id),
      username: meJson.result.username ? `@${meJson.result.username}` : '',
      displayName: meJson.result.first_name || meJson.result.username || 'Telegram Bot',
      webhookUrl,
      pendingUpdateCount,
      lastTelegramWebhookError,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Failed to reach Telegram API.',
    };
  }
}

export async function setTelegramWebhook(
  token: string,
  webhookUrl: string,
  secretToken?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        ...(secretToken ? { secret_token: secretToken } : {}),
        allowed_updates: ['message', 'edited_message', 'callback_query'],
      }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { ok: boolean; description?: string };
    if (!json.ok) {
      return { ok: false, error: json.description || 'Failed to set Telegram webhook.' };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Network error setting Telegram webhook.',
    };
  }
}

export async function deleteTelegramWebhook(
  token: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/deleteWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { ok: boolean; description?: string };
    if (!json.ok) {
      return { ok: false, error: json.description || 'Failed to clear Telegram webhook.' };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Network error clearing Telegram webhook.',
    };
  }
}

export async function fetchTelegramUpdates(token: string, offset?: number) {
  const params = new URLSearchParams({
    limit: '50',
    timeout: '0',
    allowed_updates: JSON.stringify(['message', 'edited_message', 'callback_query']),
  });
  if (offset !== undefined) {
    params.set('offset', String(offset));
  }
  const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/getUpdates?${params.toString()}`, {
    signal: AbortSignal.timeout(10000),
  });
  const json = (await res.json()) as {
    ok: boolean;
    description?: string;
    result?: Array<Record<string, unknown>>;
  };
  if (!json.ok) {
    throw new Error(json.description || 'Telegram getUpdates failed');
  }
  return json.result || [];
}

export async function getTelegramFileStreamUrl(token: string, fileId: string): Promise<string | null> {
  const res = await fetch(
    `${TELEGRAM_API_BASE}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(8000) }
  );
  const json = (await res.json()) as { ok: boolean; result?: { file_path?: string } };
  if (!json.ok || !json.result?.file_path) return null;
  return `${TELEGRAM_API_BASE}/file/bot${token}/${json.result.file_path}`;
}

export async function sendTelegramMessage(
  token: string,
  chatId: string,
  payload: {
    messageType: MessageType;
    text?: string;
    mediaUrl?: string;
    fileName?: string;
    localFilePath?: string;
    fileBase64?: string;
  }
): Promise<SendMessageResult> {
  try {
    const { messageType, text, mediaUrl, fileName, localFilePath, fileBase64 } = payload;

    if (messageType === 'text') {
      const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: text || '',
        }),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json()) as {
        ok: boolean;
        description?: string;
        result?: { message_id: number };
      };
      if (!json.ok) {
        return { ok: false, error: json.description || 'Telegram sendMessage failed.' };
      }
      return {
        ok: true,
        platformMessageId: json.result ? String(json.result.message_id) : undefined,
      };
    }

    const endpoint =
      messageType === 'image'
        ? 'sendPhoto'
        : messageType === 'audio'
        ? 'sendAudio'
        : 'sendDocument';
    const fieldName =
      messageType === 'image'
        ? 'photo'
        : messageType === 'audio'
        ? 'audio'
        : 'document';

    if ((localFilePath && fs.existsSync(localFilePath)) || fileBase64) {
      const fileBuffer =
        localFilePath && fs.existsSync(localFilePath)
          ? fs.readFileSync(localFilePath)
          : Buffer.from(fileBase64!, 'base64');
      const blob = new Blob([fileBuffer]);
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append(fieldName, blob, fileName || (localFilePath ? path.basename(localFilePath) : 'attachment'));
      if (text) form.append('caption', text);

      const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${endpoint}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      const json = (await res.json()) as {
        ok: boolean;
        description?: string;
        result?: { message_id: number };
      };
      if (!json.ok) {
        return { ok: false, error: json.description || `Telegram ${endpoint} failed.` };
      }
      return {
        ok: true,
        platformMessageId: json.result ? String(json.result.message_id) : undefined,
      };
    }

    if (!mediaUrl || !isSafeMediaUrl(mediaUrl)) {
      return { ok: false, error: 'Valid public HTTPS media URL or uploaded file is required.' };
    }

    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        [fieldName]: mediaUrl,
        ...(text ? { caption: text } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id: number };
    };
    if (!json.ok) {
      return { ok: false, error: json.description || `Telegram ${endpoint} failed.` };
    }
    return {
      ok: true,
      platformMessageId: json.result ? String(json.result.message_id) : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Telegram send failed.',
    };
  }
}

export async function testViberBot(token: string): Promise<BotConnectionTestResult> {
  try {
    const res = await fetch(`${VIBER_API_BASE}/get_account_info`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Viber-Auth-Token': token,
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as {
      status: number;
      status_message?: string;
      id?: string;
      name?: string;
      uri?: string;
      subscribers_count?: number;
      webhook?: string;
    };
    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber API error (status ${json.status})`,
      };
    }
    return {
      ok: true,
      platformId: json.id || '',
      username: json.uri ? `@${json.uri}` : json.name || '',
      displayName: json.name || 'Viber Bot',
      subscribersCount: json.subscribers_count ?? 0,
      webhookUrl: json.webhook || '',
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Failed to reach Viber Bot API.',
    };
  }
}

export async function setViberWebhook(
  token: string,
  webhookUrl: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${VIBER_API_BASE}/set_webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Viber-Auth-Token': token,
      },
      body: JSON.stringify({
        url: webhookUrl,
        event_types: [
          'delivered',
          'seen',
          'failed',
          'subscribed',
          'unsubscribed',
          'conversation_started',
        ],
        send_name: true,
        send_photo: true,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json()) as { status: number; status_message?: string };
    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber set_webhook failed (status ${json.status})`,
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Network error setting Viber webhook.',
    };
  }
}

export async function removeViberWebhook(token: string): Promise<{ ok: boolean; error?: string }> {
  return setViberWebhook(token, '');
}

export async function sendViberMessage(
  token: string,
  receiverId: string,
  payload: {
    messageType: MessageType;
    text?: string;
    mediaUrl?: string;
    fileName?: string;
    fileSize?: number;
    senderName?: string;
  }
): Promise<SendMessageResult> {
  try {
    const sender = { name: (payload.senderName || 'FOREVER BOT').slice(0, 28) };
    let body: Record<string, unknown>;

    if (payload.messageType === 'text') {
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: 'text',
        text: payload.text || '',
      };
    } else if (payload.messageType === 'image') {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return { ok: false, error: 'Publicly accessible HTTPS image URL is required for Viber.' };
      }
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: 'picture',
        text: payload.text || '',
        media: payload.mediaUrl,
      };
    } else {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return { ok: false, error: 'Publicly accessible HTTPS media URL is required for Viber.' };
      }
      body = {
        receiver: receiverId,
        min_api_version: 1,
        sender,
        type: 'file',
        media: payload.mediaUrl,
        size: payload.fileSize || 102400,
        file_name: payload.fileName || (payload.messageType === 'audio' ? 'audio.mp3' : 'attachment'),
      };
    }

    const res = await fetch(`${VIBER_API_BASE}/send_message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Viber-Auth-Token': token,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });

    const json = (await res.json()) as {
      status: number;
      status_message?: string;
      message_token?: number;
    };

    if (json.status !== 0) {
      return {
        ok: false,
        error: json.status_message || `Viber send_message failed (status ${json.status})`,
      };
    }

    return {
      ok: true,
      platformMessageId: json.message_token ? String(json.message_token) : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Viber send_message failed.',
    };
  }
}

export function verifyViberSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  token: string
): boolean {
  if (!signatureHeader) return false;
  const expected = crypto.createHmac('sha256', token).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function classifyTechnicalError(rawError: string): BotHealthStatus {
  const lower = rawError.toLowerCase();
  if (
    lower.includes('unauthorized') ||
    lower.includes('notfound') ||
    lower.includes('invalid') ||
    lower.includes('token') ||
    lower.includes('401') ||
    lower.includes('bad auth')
  ) {
    return 'invalid_token';
  }
  if (lower.includes('forbidden') || lower.includes('permission') || lower.includes('403') || lower.includes('rights')) {
    return 'permission_error';
  }
  if (lower.includes('webhook') || lower.includes('ssl') || lower.includes('certificate') || lower.includes('302')) {
    return 'webhook_error';
  }
  return 'api_error';
}

export async function runBotTechnicalHealthCheck(
  bot: BotRecord,
  plainToken: string,
  baseUrl?: string
): Promise<BotTechnicalHealthReport> {
  const checkedAt = new Date().toISOString();

  if (bot.status === 'disconnected') {
    return {
      botId: bot.id,
      healthStatus: 'disconnected',
      lastCheckedAt: checkedAt,
      errorDetails: 'Bot is currently switched off / disconnected by owner.',
    };
  }

  if (!plainToken || plainToken.trim().length < 10) {
    return {
      botId: bot.id,
      healthStatus: 'invalid_token',
      lastCheckedAt: checkedAt,
      errorDetails: 'Encrypted API token missing or malformed.',
    };
  }

  if (bot.platform === 'facebook') {
    const fbRes = await runFacebookPageTechnicalHealthCheck(bot, plainToken);
    return {
      botId: bot.id,
      healthStatus: fbRes.healthStatus,
      lastCheckedAt: checkedAt,
      errorDetails: maskSensitiveText(fbRes.errorDetails),
      webhookUrl: bot.webhookUrl || '',
    };
  }

  if (bot.platform === 'telegram') {
    const res = await testTelegramBot(plainToken);
    if (!res.ok) {
      const errText = maskSensitiveText(res.error || 'Telegram API check failed.');
      return {
        botId: bot.id,
        healthStatus: classifyTechnicalError(errText),
        lastCheckedAt: checkedAt,
        errorDetails: errText,
      };
    }

    if (bot.syncMode === 'webhook' && (!res.webhookUrl || res.lastTelegramWebhookError)) {
      const detail = res.lastTelegramWebhookError
        ? maskSensitiveText(res.lastTelegramWebhookError)
        : 'Webhook mode is selected, but no active webhook URL is registered on Telegram.';
      return {
        botId: bot.id,
        healthStatus: 'webhook_error',
        lastCheckedAt: checkedAt,
        errorDetails: detail,
        webhookUrl: res.webhookUrl || '',
        pendingUpdateCount: res.pendingUpdateCount || 0,
      };
    }

    return {
      botId: bot.id,
      healthStatus: 'connected',
      lastCheckedAt: checkedAt,
      errorDetails:
        bot.syncMode === 'polling'
          ? 'Telegram Bot API verified (Live Polling mode healthy).'
          : 'Telegram Bot API and webhook verified healthy.',
      webhookUrl: res.webhookUrl || '',
      pendingUpdateCount: res.pendingUpdateCount || 0,
    };
  }

  // Viber technical check
  const vRes = await testViberBot(plainToken);
  if (!vRes.ok) {
    const errText = maskSensitiveText(vRes.error || 'Viber API check failed.');
    return {
      botId: bot.id,
      healthStatus: classifyTechnicalError(errText),
      lastCheckedAt: checkedAt,
      errorDetails: errText,
    };
  }

  if (!vRes.webhookUrl) {
    return {
      botId: bot.id,
      healthStatus: 'webhook_error',
      lastCheckedAt: checkedAt,
      errorDetails: 'Viber API token is valid, but no webhook URL is currently registered.',
      webhookUrl: '',
    };
  }

  if (baseUrl && vRes.webhookUrl.startsWith(baseUrl)) {
    const reach = await diagnoseWebhookReachability(baseUrl);
    if (!reach.reachable) {
      return {
        botId: bot.id,
        healthStatus: 'webhook_error',
        lastCheckedAt: checkedAt,
        errorDetails: maskSensitiveText(reach.reason || 'Webhook host unreachable from public internet.'),
        webhookUrl: vRes.webhookUrl,
      };
    }
  }

  return {
    botId: bot.id,
    healthStatus: 'connected',
    lastCheckedAt: checkedAt,
    errorDetails: 'Viber Bot API and webhook connection verified healthy.',
    webhookUrl: vRes.webhookUrl,
  };
}
