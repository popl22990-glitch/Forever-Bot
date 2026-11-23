import crypto from 'crypto';
import type {
  BotHealthStatus,
  BotRecord,
  BroadcastMessagingTag,
  MessageType,
} from '../types.ts';
import { getEncryptionSecret } from './cryptoVault.ts';
import { isSafeMediaUrl } from './botApis.ts';

export const REQUIRED_META_SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
] as const;

export interface MetaAppConfig {
  configured: boolean;
  appId: string;
  appSecret: string;
  graphVersion: string;
  verifyToken: string;
  missingEnvVars: string[];
}

export function getMetaAppConfig(): MetaAppConfig {
  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  const rawVersion = (process.env.META_GRAPH_VERSION || 'v21.0').trim();
  const graphVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v21.0';
  const customVerifyToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
  const verifyToken =
    customVerifyToken ||
    `fb_${crypto
      .createHmac('sha256', getEncryptionSecret())
      .update('forever-bot-meta-webhook-v1')
      .digest('hex')
      .slice(0, 32)}`;

  const missingEnvVars: string[] = [];
  if (!appId) missingEnvVars.push('META_APP_ID');
  if (!appSecret) missingEnvVars.push('META_APP_SECRET');

  return {
    configured: Boolean(appId && appSecret),
    appId,
    appSecret,
    graphVersion,
    verifyToken,
    missingEnvVars,
  };
}

function getGraphBase(): string {
  return `https://graph.facebook.com/${getMetaAppConfig().graphVersion}`;
}

export interface SignedOAuthStatePayload {
  uid: string;
  origin: string;
  nonce: string;
  exp: number;
}

export function signFacebookOAuthState(payload: SignedOAuthStatePayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getEncryptionSecret())
    .update(`fb-oauth-state:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyFacebookOAuthState(stateToken: string): SignedOAuthStatePayload | null {
  if (!stateToken || !stateToken.includes('.')) return null;
  const parts = stateToken.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getEncryptionSecret())
    .update(`fb-oauth-state:${encoded}`)
    .digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SignedOAuthStatePayload;
    if (!decoded?.uid || !decoded?.exp || Date.now() > decoded.exp) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function buildFacebookOAuthUrl(params: {
  redirectUri: string;
  state: string;
}): { ok: true; url: string } | { ok: false; error: string } {
  const cfg = getMetaAppConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      error: `Missing Meta App credentials: ${cfg.missingEnvVars.join(', ')}`,
    };
  }
  const url = new URL(`https://www.facebook.com/${cfg.graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', cfg.appId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('state', params.state);
  url.searchParams.set('scope', REQUIRED_META_SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('auth_type', 'rerequest');
  return { ok: true, url: url.toString() };
}

export interface RealFacebookPageRaw {
  id: string;
  name: string;
  category?: string;
  pictureUrl?: string;
  accessToken: string;
  tasks: string[];
}

export interface RealFacebookAccountFetchResult {
  ok: boolean;
  fbUserId?: string;
  name?: string;
  avatarUrl?: string;
  grantedScopes?: string[];
  missingScopes?: string[];
  pages?: RealFacebookPageRaw[];
  error?: string;
}

export async function exchangeFacebookCodeForLongLivedToken(params: {
  code: string;
  redirectUri: string;
}): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  const cfg = getMetaAppConfig();
  if (!cfg.configured) {
    return { ok: false, error: `Missing Meta credentials (${cfg.missingEnvVars.join(', ')})` };
  }

  try {
    const tokenUrl = new URL(`${getGraphBase()}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', cfg.appId);
    tokenUrl.searchParams.set('redirect_uri', params.redirectUri);
    tokenUrl.searchParams.set('client_secret', cfg.appSecret);
    tokenUrl.searchParams.set('code', params.code);

    const shortRes = await fetch(tokenUrl.toString(), { signal: AbortSignal.timeout(12000) });
    const shortJson = (await shortRes.json()) as {
      access_token?: string;
      error?: { message?: string };
    };
    if (!shortRes.ok || !shortJson.access_token) {
      return {
        ok: false,
        error: shortJson.error?.message || 'Facebook failed to exchange authorization code.',
      };
    }

    // Attempt exchange for long-lived user access token (gracefully fallback to short token if Graph returns same)
    try {
      const longUrl = new URL(`${getGraphBase()}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', cfg.appId);
      longUrl.searchParams.set('client_secret', cfg.appSecret);
      longUrl.searchParams.set('fb_exchange_token', shortJson.access_token);
      const longRes = await fetch(longUrl.toString(), { signal: AbortSignal.timeout(12000) });
      const longJson = (await longRes.json()) as { access_token?: string };
      if (longRes.ok && longJson.access_token) {
        return { ok: true, accessToken: longJson.access_token };
      }
    } catch {
      // ignore long-lived exchange fallback error
    }

    return { ok: true, accessToken: shortJson.access_token };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to connect to Meta Graph OAuth API.',
    };
  }
}

export async function fetchFacebookUserAndPages(
  userAccessToken: string
): Promise<RealFacebookAccountFetchResult> {
  if (!userAccessToken) {
    return { ok: false, error: 'Missing Facebook user access token.' };
  }
  const base = getGraphBase();
  try {
    const [meRes, permRes] = await Promise.all([
      fetch(
        `${base}/me?fields=id,name,picture.type(normal){url}&access_token=${encodeURIComponent(
          userAccessToken
        )}`,
        { signal: AbortSignal.timeout(10000) }
      ),
      fetch(
        `${base}/me/permissions?access_token=${encodeURIComponent(userAccessToken)}`,
        { signal: AbortSignal.timeout(10000) }
      ),
    ]);

    const meJson = (await meRes.json()) as {
      id?: string;
      name?: string;
      picture?: { data?: { url?: string } };
      error?: { message?: string };
    };
    if (!meRes.ok || !meJson.id) {
      return {
        ok: false,
        error: meJson.error?.message || 'Facebook user token rejected or expired.',
      };
    }

    const grantedScopes: string[] = [];
    try {
      const permJson = (await permRes.json()) as {
        data?: Array<{ permission?: string; status?: string }>;
      };
      for (const item of permJson.data || []) {
        if (item.status === 'granted' && item.permission) {
          grantedScopes.push(item.permission);
        }
      }
    } catch {
      // ignore permissions lookup failure
    }

    const missingScopes = REQUIRED_META_SCOPES.filter((s) => !grantedScopes.includes(s));

    // Fetch ALL pages with Graph API pagination
    const pages: RealFacebookPageRaw[] = [];
    let nextUrl: string | null =
      `${base}/me/accounts?fields=id,name,category,picture{url},access_token,tasks&limit=50&access_token=${encodeURIComponent(
        userAccessToken
      )}`;

    let pageIterations = 0;
    while (nextUrl && pageIterations < 10) {
      pageIterations++;
      const pagesRes = await fetch(nextUrl, { signal: AbortSignal.timeout(12000) });
      const pagesJson = (await pagesRes.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          category?: string;
          picture?: { data?: { url?: string } };
          access_token?: string;
          tasks?: string[];
        }>;
        paging?: { next?: string };
        error?: { message?: string };
      };

      if (!pagesRes.ok) {
        return {
          ok: false,
          error: pagesJson.error?.message || 'Failed to fetch Facebook Pages (/me/accounts).',
        };
      }

      for (const row of pagesJson.data || []) {
        if (!row.id || !row.name || !row.access_token) continue;
        pages.push({
          id: String(row.id),
          name: String(row.name),
          category: row.category || '',
          pictureUrl: row.picture?.data?.url || '',
          accessToken: String(row.access_token),
          tasks: Array.isArray(row.tasks) ? row.tasks : [],
        });
      }

      nextUrl = pagesJson.paging?.next || null;
    }

    return {
      ok: true,
      fbUserId: String(meJson.id),
      name: meJson.name || 'Facebook Account',
      avatarUrl: meJson.picture?.data?.url || '',
      grantedScopes,
      missingScopes,
      pages,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error calling Meta Graph API.',
    };
  }
}

export async function subscribeFacebookPageWebhook(
  pageId: string,
  pageAccessToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const url = new URL(`${getGraphBase()}/${encodeURIComponent(pageId)}/subscribed_apps`);
    url.searchParams.set('subscribed_fields', 'messages,messaging_postbacks,messaging_optins');
    url.searchParams.set('access_token', pageAccessToken);

    const res = await fetch(url.toString(), {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json()) as {
      success?: boolean;
      error?: { message?: string };
    };
    if (!res.ok || !json.success) {
      return {
        ok: false,
        error: json.error?.message || 'Meta declined webhook subscription on this Page.',
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to subscribe Facebook Page webhook.',
    };
  }
}

export async function unsubscribeFacebookPageWebhook(
  pageId: string,
  pageAccessToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const url = new URL(`${getGraphBase()}/${encodeURIComponent(pageId)}/subscribed_apps`);
    url.searchParams.set('access_token', pageAccessToken);
    const res = await fetch(url.toString(), {
      method: 'DELETE',
      signal: AbortSignal.timeout(10000),
    });
    const json = (await res.json()) as {
      success?: boolean;
      error?: { message?: string };
    };
    if (!res.ok && json.error) {
      return { ok: false, error: json.error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to unsubscribe Page webhook.',
    };
  }
}

export async function verifyFacebookPageTokenAndSubscription(
  pageId: string,
  pageAccessToken: string
): Promise<{
  ok: boolean;
  pageName?: string;
  avatarUrl?: string;
  subscribed?: boolean;
  error?: string;
}> {
  const base = getGraphBase();
  try {
    const [pageRes, subRes] = await Promise.all([
      fetch(
        `${base}/${encodeURIComponent(pageId)}?fields=id,name,picture{url}&access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        { signal: AbortSignal.timeout(10000) }
      ),
      fetch(
        `${base}/${encodeURIComponent(pageId)}/subscribed_apps?access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        { signal: AbortSignal.timeout(10000) }
      ),
    ]);

    const pageJson = (await pageRes.json()) as {
      id?: string;
      name?: string;
      picture?: { data?: { url?: string } };
      error?: { message?: string; code?: number };
    };
    if (!pageRes.ok || !pageJson.id) {
      return {
        ok: false,
        error: pageJson.error?.message || 'Facebook Page Access Token is invalid or expired.',
      };
    }

    let subscribed = false;
    try {
      const cfg = getMetaAppConfig();
      const subJson = (await subRes.json()) as {
        data?: Array<{ id?: string; subscribed_fields?: string[] }>;
      };
      const rows = subJson.data || [];
      subscribed = cfg.appId
        ? rows.some(
            (r) =>
              String(r.id) === cfg.appId &&
              (r.subscribed_fields || []).includes('messages')
          )
        : rows.some((r) => (r.subscribed_fields || []).includes('messages'));
    } catch {
      subscribed = false;
    }

    return {
      ok: true,
      pageName: pageJson.name || 'Facebook Page',
      avatarUrl: pageJson.picture?.data?.url || '',
      subscribed,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to reach Meta Graph API.',
    };
  }
}

export async function fetchFacebookPsidProfile(
  psid: string,
  pageAccessToken: string
): Promise<{ name: string; avatarUrl: string }> {
  try {
    const res = await fetch(
      `${getGraphBase()}/${encodeURIComponent(
        psid
      )}?fields=first_name,last_name,name,profile_pic&access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      { signal: AbortSignal.timeout(6000) }
    );
    const json = (await res.json()) as {
      first_name?: string;
      last_name?: string;
      name?: string;
      profile_pic?: string;
    };
    if (!res.ok) {
      return { name: `Messenger User ${psid.slice(-6)}`, avatarUrl: '' };
    }
    const fullName =
      json.name ||
      [json.first_name, json.last_name].filter(Boolean).join(' ').trim() ||
      `Messenger User ${psid.slice(-6)}`;
    return {
      name: fullName,
      avatarUrl: json.profile_pic || '',
    };
  } catch {
    return { name: `Messenger User ${psid.slice(-6)}`, avatarUrl: '' };
  }
}

export async function sendFacebookMessage(
  pageId: string,
  pageAccessToken: string,
  recipientPsid: string,
  payload: {
    messageType: MessageType;
    text?: string;
    mediaUrl?: string;
    messagingTag?: BroadcastMessagingTag;
  }
): Promise<{ ok: boolean; platformMessageId?: string; error?: string }> {
  try {
    const tag = payload.messagingTag && payload.messagingTag !== 'RESPONSE'
      ? payload.messagingTag
      : undefined;

    const messagingType = tag ? 'MESSAGE_TAG' : 'RESPONSE';

    let messageObj: Record<string, unknown>;
    if (payload.messageType === 'text') {
      if (!payload.text?.trim()) {
        return { ok: false, error: 'Message text is required.' };
      }
      messageObj = { text: payload.text.trim() };
    } else {
      if (!payload.mediaUrl || !isSafeMediaUrl(payload.mediaUrl)) {
        return {
          ok: false,
          error: 'Publicly accessible HTTPS media URL is required for Messenger attachment.',
        };
      }
      const fbAttachType =
        payload.messageType === 'image'
          ? 'image'
          : payload.messageType === 'audio'
          ? 'audio'
          : 'file';

      messageObj = {
        attachment: {
          type: fbAttachType,
          payload: {
            url: payload.mediaUrl,
            is_reusable: true,
          },
        },
      };
    }

    const body: Record<string, unknown> = {
      recipient: { id: recipientPsid },
      messaging_type: messagingType,
      message: messageObj,
      ...(tag ? { tag } : {}),
    };

    const res = await fetch(
      `${getGraphBase()}/${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      }
    );

    const json = (await res.json()) as {
      message_id?: string;
      error?: { message?: string; code?: number; error_subcode?: number };
    };

    if (!res.ok || json.error) {
      const codePrefix = json.error?.code ? `[Meta #${json.error.code}] ` : '';
      return {
        ok: false,
        error: `${codePrefix}${json.error?.message || `Messenger API returned HTTP ${res.status}`}`,
      };
    }

    // If caption text accompanied media, optionally send text follow-up cleanly
    if (payload.messageType !== 'text' && payload.text?.trim()) {
      await fetch(
        `${getGraphBase()}/${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(
          pageAccessToken
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipient: { id: recipientPsid },
            messaging_type: messagingType,
            message: { text: payload.text.trim() },
            ...(tag ? { tag } : {}),
          }),
          signal: AbortSignal.timeout(10000),
        }
      ).catch(() => {});
    }

    return {
      ok: true,
      platformMessageId: json.message_id || undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to send Facebook Messenger message.',
    };
  }
}

export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret) return true; // Only reached if META_APP_SECRET unset; caller explicitly checks config
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const providedHex = signatureHeader.slice(7).trim();
  const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(providedHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function checkFacebook24HourWindow(lastIncomingAt?: string): {
  within24h: boolean;
  hoursElapsed?: number;
  expiresAtIso?: string;
} {
  if (!lastIncomingAt) {
    return { within24h: false };
  }
  const ts = Date.parse(lastIncomingAt);
  if (!Number.isFinite(ts)) {
    return { within24h: false };
  }
  const elapsedMs = Date.now() - ts;
  const twentyFourHoursMs = 24 * 60 * 60 * 1000;
  return {
    within24h: elapsedMs >= -60_000 && elapsedMs <= twentyFourHoursMs,
    hoursElapsed: Math.max(0, Math.round((elapsedMs / (60 * 60 * 1000)) * 10) / 10),
    expiresAtIso: new Date(ts + twentyFourHoursMs).toISOString(),
  };
}

export async function runFacebookPageTechnicalHealthCheck(bot: BotRecord, plainToken: string): Promise<{
  healthStatus: BotHealthStatus;
  errorDetails: string;
  webhookSubscribed: boolean;
}> {
  if (bot.status === 'disconnected') {
    return {
      healthStatus: 'disconnected',
      errorDetails: 'Facebook Page is currently disconnected by owner.',
      webhookSubscribed: false,
    };
  }
  const pageId = bot.botPlatformId || '';
  if (!pageId || !plainToken) {
    return {
      healthStatus: 'invalid_token',
      errorDetails: 'Missing Facebook Page ID or encrypted Page Access Token.',
      webhookSubscribed: false,
    };
  }
  const res = await verifyFacebookPageTokenAndSubscription(pageId, plainToken);
  if (!res.ok) {
    const lower = (res.error || '').toLowerCase();
    const healthStatus: BotHealthStatus =
      lower.includes('permission') || lower.includes('200') || lower.includes('10)')
        ? 'permission_error'
        : lower.includes('oauth') || lower.includes('token') || lower.includes('190')
        ? 'invalid_token'
        : 'api_error';
    return {
      healthStatus,
      errorDetails: res.error || 'Facebook Graph API check failed.',
      webhookSubscribed: false,
    };
  }
  if (!res.subscribed) {
    return {
      healthStatus: 'webhook_error',
      errorDetails:
        'Page token is valid, but Meta Messenger webhook subscription (messages) is not active on this Page.',
      webhookSubscribed: false,
    };
  }
  return {
    healthStatus: 'connected',
    errorDetails: `Facebook Page "${res.pageName || bot.name}" and Messenger Webhook subscription verified healthy.`,
    webhookSubscribed: true,
  };
}
