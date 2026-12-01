import React, { useEffect, useState } from 'react';
import {
  Plus,
  Bot,
  Trash2,
  Edit3,
  Power,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
  Facebook,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { authFetch, getApiBaseUrl, parseApiJson } from '../lib/apiClient';
import type { BotPermissions, BotRecord, Platform, SyncMode } from '../types';

const DEFAULT_PERMISSIONS: BotPermissions = {
  allowBroadcast: true,
  allowFlows: true,
  allowMedia: true,
  autoCreateCustomer: true,
};

export const BotManagementPage: React.FC = () => {
  const { t, tf, locale } = useLanguage();
  const {
    workspaceUid,
    bots,
    settings,
    subscriptionStatus,
    facebookStatus,
    facebookStatusLoading,
    apiReachable,
    apiStatusError,
    checkApiReachability,
    syncMessagesNow,
    upsertBot,
    deleteBot,
    refreshFacebookStatus,
    getFacebookOAuthUrl,
    syncFacebookPages,
    connectFacebookPage,
    disconnectFacebookPage,
    reconnectFacebookPage,
    disconnectFacebookAccount,
    logError,
  } = useStore();

  const viberCount = bots.filter((b) => b.platform === 'viber').length;
  const telegramCount = bots.filter((b) => b.platform === 'telegram').length;
  const facebookCount = bots.filter((b) => b.platform === 'facebook').length;
  const maxBots = subscriptionStatus.isAdmin ? 999 : subscriptionStatus.maxBots;
  const maxViberBots = subscriptionStatus.isAdmin ? 999 : subscriptionStatus.maxViberBots;
  const maxTelegramBots = subscriptionStatus.isAdmin ? 999 : subscriptionStatus.maxTelegramBots;
  const maxFacebookPages = subscriptionStatus.isAdmin ? 999 : subscriptionStatus.maxFacebookPages;
  const atViberLimit =
    !subscriptionStatus.isAdmin && (viberCount >= maxViberBots || bots.length >= maxBots);
  const atTelegramLimit =
    !subscriptionStatus.isAdmin && (telegramCount >= maxTelegramBots || bots.length >= maxBots);
  const atFacebookLimit =
    !subscriptionStatus.isAdmin && (facebookCount >= maxFacebookPages || bots.length >= maxBots);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBot, setEditingBot] = useState<BotRecord | null>(null);

  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<Platform>('telegram');
  const [token, setToken] = useState('');
  const [syncMode, setSyncMode] = useState<SyncMode>('polling');
  const [permissions, setPermissions] = useState<BotPermissions>(DEFAULT_PERMISSIONS);

  const [submitting, setSubmitting] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [fbBusy, setFbBusy] = useState(false);
  const [fbPageBusyId, setFbPageBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Handle Meta OAuth popup callback message
  useEffect(() => {
    const allowedOrigins = new Set<string>([window.location.origin]);
    const apiBase = getApiBaseUrl();
    if (apiBase) {
      try {
        allowedOrigins.add(new URL(apiBase).origin);
      } catch {
        // ignore invalid base url
      }
    }

    const handleOAuthMessage = async (event: MessageEvent) => {
      if (!allowedOrigins.has(event.origin)) return;
      const data = event.data as {
        type?: string;
        ok?: boolean;
        error?: string;
        fbUserName?: string;
        pageCount?: number;
      } | null;
      if (!data || data.type !== 'FB_OAUTH_RESULT') return;

      setFbBusy(false);
      if (data.ok) {
        try {
          await syncFacebookPages();
        } catch {
          await refreshFacebookStatus();
        }
        setStatusMsg({
          type: 'ok',
          text: tf(t.bots.fbConnectedToast, {
            name: data.fbUserName || t.bots.authorizedBadge,
            count: data.pageCount ?? 0,
          }),
        });
      } else {
        setStatusMsg({
          type: 'err',
          text: data.error || t.common.error,
        });
      }
    };

    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [syncFacebookPages, refreshFacebookStatus, t, tf]);

  const handleCopyText = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleStartFacebookOAuth = async () => {
    setFbBusy(true);
    setStatusMsg(null);
    try {
      const { url } = await getFacebookOAuthUrl();
      const popup = window.open(
        url,
        'foreverbot_fb_oauth',
        'width=640,height=740,scrollbars=yes,resizable=yes'
      );
      if (!popup) {
        setFbBusy(false);
        setStatusMsg({
          type: 'err',
          text: t.bots.fbOAuthPopupBlocked,
        });
        return;
      }
      // Poll until popup closes in case user closes window manually
      const pollTimer = setInterval(() => {
        if (popup.closed) {
          clearInterval(pollTimer);
          setFbBusy(false);
          void refreshFacebookStatus();
        }
      }, 700);
    } catch (err) {
      setFbBusy(false);
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.common.error,
      });
    }
  };

  const handleSyncFacebookPages = async () => {
    setFbBusy(true);
    setStatusMsg(null);
    try {
      const st = await syncFacebookPages();
      setStatusMsg({
        type: 'ok',
        text: tf(t.bots.fbSyncedToast, { count: st?.pages.length ?? 0 }),
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.common.error,
      });
    } finally {
      setFbBusy(false);
    }
  };

  const handleConnectFacebookPage = async (pageId: string, pageName: string) => {
    if (atFacebookLimit) {
      setStatusMsg({
        type: 'err',
        text: tf(t.bots.quotaReachedErr, { max: maxFacebookPages }),
      });
      return;
    }
    setFbPageBusyId(pageId);
    setStatusMsg(null);
    try {
      const result = await connectFacebookPage(pageId);
      setStatusMsg({
        type: result.webhookSubscribed ? 'ok' : 'err',
        text: result.webhookSubscribed
          ? tf(t.bots.fbPageConnectedOk, { name: pageName })
          : tf(t.bots.fbPageWebhookWarn, {
              name: pageName,
              warning: result.warning || '',
            }),
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.common.error,
      });
    } finally {
      setFbPageBusyId(null);
    }
  };

  const handleDisconnectFbAccount = async () => {
    setFbBusy(true);
    setStatusMsg(null);
    try {
      await disconnectFacebookAccount();
      setStatusMsg({
        type: 'ok',
        text: t.bots.fbAccountRemoved,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.common.error,
      });
    } finally {
      setFbBusy(false);
    }
  };

  const openAddModal = (defaultPlat: Platform) => {
    setEditingBot(null);
    setName('');
    setPlatform(defaultPlat);
    setToken('');
    setSyncMode(defaultPlat === 'telegram' ? 'polling' : 'webhook');
    setPermissions({
      ...DEFAULT_PERMISSIONS,
      allowFlows: defaultPlat === 'facebook' ? false : true,
    });
    setStatusMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (bot: BotRecord) => {
    setEditingBot(bot);
    setName(bot.name);
    setPlatform(bot.platform);
    setToken('');
    setSyncMode(bot.syncMode || (bot.platform === 'telegram' ? 'polling' : 'webhook'));
    setPermissions(
      bot.permissions || {
        ...DEFAULT_PERMISSIONS,
        allowFlows: bot.platform === 'facebook' ? false : true,
      }
    );
    setStatusMsg(null);
    setModalOpen(true);
  };

  const handleSaveBot = async (e: React.FormEvent) => {
    e.preventDefault();

    if (editingBot && editingBot.platform === 'facebook') {
      setSubmitting(true);
      setStatusMsg(null);
      try {
        await upsertBot(
          {
            ...editingBot,
            name: name.trim() || editingBot.name,
            permissions,
          },
          false
        );
        setModalOpen(false);
        setStatusMsg({
          type: 'ok',
          text: `Saved settings for Facebook Page "${name.trim() || editingBot.name}".`,
        });
      } catch (err) {
        setStatusMsg({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to update Page settings.',
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const platformAtLimit = platform === 'viber' ? atViberLimit : atTelegramLimit;
    if (!editingBot && platformAtLimit) {
      const platMax = platform === 'viber' ? maxViberBots : maxTelegramBots;
      setStatusMsg({
        type: 'err',
        text: tf(t.bots.quotaReachedErr, { max: platMax }),
      });
      return;
    }

    const botId =
      editingBot?.id || `bot_${platform}_${Date.now().toString(36)}`;

    setSubmitting(true);
    setStatusMsg(null);

    try {
      const hasTokenToVerify = Boolean(token.trim() || editingBot?.encryptedToken);

      if (!hasTokenToVerify) {
        const botRecord: BotRecord = {
          id: botId,
          ownerUid: workspaceUid,
          name: name.trim() || `${platform} Bot`,
          platform,
          status: 'awaiting_config',
          encryptedToken: '',
          tokenMasked: '',
          botUsername: '',
          botPlatformId: '',
          webhookUrl: '',
          webhookStatus: 'unset',
          syncMode,
          lastSyncAt: '',
          lastError: 'Awaiting valid API token configuration.',
          permissions,
        };
        await upsertBot(botRecord, !editingBot);
        setModalOpen(false);
        return;
      }

      const res = await authFetch('/api/bots/verify', {
        method: 'POST',
        body: JSON.stringify({
          botId,
          name: name.trim(),
          platform,
          token: token.trim() || undefined,
          encryptedToken: !token.trim() ? editingBot?.encryptedToken : undefined,
          syncMode,
          webhookBaseUrl:
            settings.defaultWebhookBaseUrl || getApiBaseUrl() || window.location.origin,
        }),
      });
      const json = await parseApiJson<{
        ok: boolean;
        resolvedBotId?: string;
        reusedExistingBot?: boolean;
        encryptedToken?: string;
        tokenMasked?: string;
        botPlatformId?: string;
        botUsername?: string;
        displayName?: string;
        webhookUrl?: string;
        webhookStatus?: BotRecord['webhookStatus'];
        syncMode?: SyncMode;
        lastSyncAt?: string;
        lastError?: string;
        error?: string;
      }>(res);

      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Bot API rejected the credentials.');
      }

      const finalBotId = json.resolvedBotId || botId;
      const isNewRecord = !editingBot && !json.reusedExistingBot;

      const botRecord: BotRecord = {
        id: finalBotId,
        ownerUid: workspaceUid,
        name: name.trim() || json.displayName || `${platform} Bot`,
        platform,
        status: 'connected',
        encryptedToken: json.encryptedToken,
        tokenMasked: json.tokenMasked,
        botUsername: json.botUsername || '',
        botPlatformId: json.botPlatformId || '',
        webhookUrl: json.webhookUrl || '',
        webhookStatus: json.webhookStatus || 'unset',
        syncMode: json.syncMode || syncMode,
        lastSyncAt: json.lastSyncAt || new Date().toISOString(),
        lastError: json.lastError || '',
        permissions,
      };

      await upsertBot(botRecord, isNewRecord);
      setModalOpen(false);
      if (json.lastError) {
        setStatusMsg({
          type: 'err',
          text: `${botRecord.name}: ${json.lastError}`,
        });
      } else {
        setStatusMsg({
          type: 'ok',
          text: `${botRecord.name} — ${t.bots.verifySuccessMsg}`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.common.error;
      setStatusMsg({ type: 'err', text: msg });
      await logError(
        platform === 'viber' ? 'viber_api' : platform === 'facebook' ? 'facebook_api' : 'telegram_api',
        `Bot connection failed (${name || botId})`,
        msg,
        botId
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncingNow(true);
    setStatusMsg(null);
    try {
      const res = await syncMessagesNow();
      setStatusMsg({
        type: 'ok',
        text: tf(t.bots.syncCheckedMsg, {
          processed: res.processedCount,
          pending: res.pendingCount,
        }),
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.common.error,
      });
    } finally {
      setSyncingNow(false);
    }
  };

  const handleTestConnection = async (bot: BotRecord) => {
    if (bot.platform === 'facebook') {
      setTestingId(bot.id);
      setStatusMsg(null);
      try {
        const res = await reconnectFacebookPage(bot.id);
        setStatusMsg({
          type: res.webhookSubscribed ? 'ok' : 'err',
          text: res.webhookSubscribed
            ? `Facebook Page "${bot.name}" verified & Messenger webhook active.`
            : `Page "${bot.name}" verified, webhook notice: ${res.warning || 'Check Meta App webhook settings.'}`,
        });
      } catch (err) {
        setStatusMsg({
          type: 'err',
          text: err instanceof Error ? err.message : 'Facebook Page reconnection failed',
        });
      } finally {
        setTestingId(null);
      }
      return;
    }

    if (!bot.encryptedToken) {
      setStatusMsg({
        type: 'err',
        text: `Bot "${bot.name}" is awaiting API token configuration.`,
      });
      return;
    }
    setTestingId(bot.id);
    setStatusMsg(null);
    try {
      const res = await authFetch('/api/bots/verify', {
        method: 'POST',
        body: JSON.stringify({
          botId: bot.id,
          name: bot.name,
          platform: bot.platform,
          encryptedToken: bot.encryptedToken,
          syncMode: bot.syncMode || (bot.platform === 'telegram' ? 'polling' : 'webhook'),
          webhookBaseUrl:
            settings.defaultWebhookBaseUrl || getApiBaseUrl() || window.location.origin,
        }),
      });
      const json = await parseApiJson<{
        ok: boolean;
        lastSyncAt?: string;
        webhookStatus?: BotRecord['webhookStatus'];
        webhookUrl?: string;
        botUsername?: string;
        lastError?: string;
        error?: string;
      }>(res);

      if (!res.ok || !json.ok) {
        await upsertBot(
          {
            ...bot,
            status: 'error',
            lastError: json.error || 'Connection test failed',
          },
          false
        );
        throw new Error(json.error || 'Connection test failed');
      }

      await upsertBot(
        {
          ...bot,
          status: 'connected',
          botUsername: json.botUsername || bot.botUsername,
          webhookStatus: json.webhookStatus || bot.webhookStatus,
          webhookUrl: json.webhookUrl || bot.webhookUrl,
          lastSyncAt: json.lastSyncAt || new Date().toISOString(),
          lastError: json.lastError || '',
        },
        false
      );
      if (json.lastError) {
        setStatusMsg({
          type: 'err',
          text: `"${bot.name}" connected, webhook alert: ${json.lastError}`,
        });
      } else {
        setStatusMsg({
          type: 'ok',
          text: `Live connection verified for "${bot.name}" (${json.botUsername || bot.platform}).`,
        });
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Test connection failed',
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleConnect = async (bot: BotRecord) => {
    if (bot.platform === 'facebook') {
      setTestingId(bot.id);
      setStatusMsg(null);
      try {
        if (bot.status === 'connected') {
          await disconnectFacebookPage(bot.id);
          setStatusMsg({ type: 'ok', text: `Disconnected Facebook Page "${bot.name}".` });
        } else {
          const r = await reconnectFacebookPage(bot.id);
          setStatusMsg({
            type: r.webhookSubscribed ? 'ok' : 'err',
            text: r.webhookSubscribed
              ? `Reconnected Facebook Page "${bot.name}".`
              : `Page "${bot.name}" connected, webhook note: ${r.warning || ''}`,
          });
        }
      } catch (err) {
        setStatusMsg({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to toggle Facebook Page status.',
        });
      } finally {
        setTestingId(null);
      }
      return;
    }

    if (bot.status === 'connected') {
      await authFetch(`/api/bots/${encodeURIComponent(bot.id)}/disconnect`, {
        method: 'POST',
      }).catch(() => {});
      await upsertBot({ ...bot, status: 'disconnected' }, false);
    } else {
      await handleTestConnection(bot);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Quota Strip */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#FAF7F2] tabular-nums">
            {tf(t.bots.slotsUsedTitle, {
              used: bots.length,
              max: subscriptionStatus.isAdmin ? t.common.unlimited : maxBots,
            })}
          </h2>
          <p className="text-xs text-[#9C8B86] mt-1 tabular-nums">
            {tf(t.bots.quotaLine, {
              v: viberCount,
              vmax: subscriptionStatus.isAdmin ? '∞' : maxViberBots,
              t: telegramCount,
              tmax: subscriptionStatus.isAdmin ? '∞' : maxTelegramBots,
              fb: facebookCount,
              fbmax: subscriptionStatus.isAdmin ? '∞' : maxFacebookPages,
              plan: subscriptionStatus.planName,
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncingNow}
            onClick={handleSyncNow}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#0B0608] px-3.5 py-2 text-xs font-medium text-[#FAF7F2] hover:border-[#D4AF37]/50 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
            {syncingNow ? t.bots.syncingBtn : t.bots.syncNowBtn}
          </button>
          <button
            type="button"
            disabled={atViberLimit}
            onClick={() => openAddModal('viber')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D4AF37]/40 bg-[#1D0D13] px-3.5 py-2 text-xs font-semibold text-[#FDE68A] hover:bg-[#7F1D1D]/40 transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t.bots.addViberBtn}
          </button>
          <button
            type="button"
            disabled={atTelegramLimit}
            onClick={() => openAddModal('telegram')}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t.bots.addTelegramBtn}
          </button>
        </div>
      </div>

      {apiReachable === false && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="leading-relaxed">
              {apiStatusError || t.common.error}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void checkApiReachability()}
            className="shrink-0 rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-900/40 cursor-pointer"
          >
            {t.common.retry}
          </button>
        </div>
      )}

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center gap-2 ${
            statusMsg.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
              : 'border-red-500/40 bg-red-950/40 text-red-200'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Official Facebook Pages & Meta Graph API Connection Panel */}
      <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140A0D] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1877F2]/20 border border-[#1877F2]/40 flex items-center justify-center text-[#60A5FA] shrink-0">
              <Facebook className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                {t.bots.fbSectionTitle}
              </h3>
              <p className="text-xs text-[#9C8B86]">
                {t.bots.fbSectionSubtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {facebookStatus?.accountConnected && (
              <>
                <button
                  type="button"
                  disabled={fbBusy || facebookStatusLoading}
                  onClick={handleSyncFacebookPages}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs font-medium text-[#FAF7F2] hover:border-[#D4AF37]/50 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fbBusy ? 'animate-spin' : ''}`} />
                  {t.bots.syncPagesBtn}
                </button>
                <button
                  type="button"
                  disabled={fbBusy}
                  onClick={handleDisconnectFbAccount}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/25 px-3 py-2 text-xs font-medium text-red-200 hover:bg-red-950/45 cursor-pointer disabled:opacity-50"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  {t.bots.disconnectAccountBtn}
                </button>
              </>
            )}

            <button
              type="button"
              disabled={fbBusy || !facebookStatus?.metaConfigured}
              onClick={handleStartFacebookOAuth}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1877F2] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Facebook className="w-4 h-4" />
              {fbBusy
                ? t.bots.connectingFbBtn
                : facebookStatus?.accountConnected
                ? t.bots.reauthorizeFbBtn
                : t.bots.connectFacebookBtn}
            </button>
          </div>
        </div>

        {/* If Server Meta Env Credentials Missing -> Clear Real Setup Instructions */}
        {facebookStatus && !facebookStatus.metaConfigured ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-5 space-y-3 text-xs">
            <div className="flex items-start gap-2.5 text-amber-200 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <div>
                <p>{t.bots.metaCredsRequiredTitle}</p>
                <p className="font-normal text-amber-200/80 mt-0.5">
                  {t.bots.missingEnvPrefix}{' '}
                  <span className="font-mono text-[#FDE68A]">
                    {facebookStatus.missingEnvVars.join(', ')}
                  </span>
                  {' — '}
                  {t.bots.fbNotConfiguredBanner}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="rounded-lg border border-white/10 bg-[#0B0608] p-3 space-y-1">
                <p className="text-[11px] text-[#9C8B86]">{t.bots.oauthRedirectLabel}</p>
                <div className="flex items-center gap-2">
                  <code className="text-[11px] font-mono text-[#FAF7F2] truncate flex-1">
                    {facebookStatus.oauthRedirectUri}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyText('oauth', facebookStatus.oauthRedirectUri)}
                    className="text-[#D4AF37] hover:text-white shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'oauth' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-white/10 bg-[#0B0608] p-3 space-y-1">
                <p className="text-[11px] text-[#9C8B86]">{t.bots.webhookCallbackLabel}</p>
                <div className="flex items-center gap-2">
                  <code className="text-[11px] font-mono text-[#FAF7F2] truncate flex-1">
                    {facebookStatus.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyText('webhook', facebookStatus.webhookUrl)}
                    className="text-[#D4AF37] hover:text-white shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'webhook' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : facebookStatus && !facebookStatus.accountConnected ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0608]/70 p-6 text-center space-y-3">
            <p className="text-sm font-medium text-[#FAF7F2]">
              {t.bots.fbNotConnectedStatus}
            </p>
            <p className="text-xs text-[#9C8B86] max-w-lg mx-auto leading-relaxed">
              {tf(t.bots.grantPermissionsHint, {
                scopes: facebookStatus.requiredScopes.join(', '),
              })}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-[#9C8B86] pt-1">
              <span>{t.bots.webhookCallbackLabel}: <code className="font-mono text-[#C7B7B2]">{facebookStatus.webhookUrl}</code></span>
              <span>Verify Token: <code className="font-mono text-[#FDE68A]">{facebookStatus.verifyToken}</code></span>
            </div>
          </div>
        ) : facebookStatus?.accountConnected && facebookStatus.account ? (
          <div className="space-y-4">
            {/* Connected Account Card */}
            <div className="rounded-xl border border-emerald-500/25 bg-[#0B0608] p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {facebookStatus.account.avatarUrl ? (
                  <img
                    src={facebookStatus.account.avatarUrl}
                    alt={facebookStatus.account.name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-[#1877F2]/50 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#1877F2]/30 flex items-center justify-center text-sm font-bold text-white shrink-0">
                    {facebookStatus.account.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-[#FAF7F2] truncate">
                      {facebookStatus.account.name}
                    </p>
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" /> {t.bots.authorizedBadge}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9C8B86] mt-0.5 truncate">
                    {t.bots.scopesPrefix} {facebookStatus.account.grantedScopes.join(', ') || t.common.none}
                    {facebookStatus.account.lastSyncedAt &&
                      ` · ${t.bots.lastSyncPrefix} ${new Date(facebookStatus.account.lastSyncedAt).toLocaleString(locale)}`}
                  </p>
                </div>
              </div>

              <div className="text-[11px] text-[#9C8B86] space-y-0.5 text-right">
                <p>{t.bots.webhookCallbackLabel}: <span className="font-mono text-[#C7B7B2]">{facebookStatus.webhookUrl}</span></p>
                <p>{t.bots.graphApiLabel} <span className="font-mono text-[#FDE68A]">{facebookStatus.graphVersion}</span></p>
              </div>
            </div>

            {facebookStatus.account.missingScopes.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  {tf(t.bots.missingMetaPerms, {
                    scopes: facebookStatus.account.missingScopes.join(', '),
                  })}
                </span>
              </div>
            )}

            {/* Authorized Facebook Pages Grid */}
            {facebookStatus.pages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0608]/50 p-6 text-center text-xs text-[#9C8B86]">
                {t.bots.noManageablePages}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {facebookStatus.pages.map((page) => {
                  const busyThis = fbPageBusyId === page.pageId;
                  return (
                    <div
                      key={page.pageId}
                      className="rounded-xl border border-white/10 bg-[#0B0608] p-4 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {page.avatarUrl ? (
                          <img
                            src={page.avatarUrl}
                            alt={page.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-[#1877F2]/25 border border-[#1877F2]/40 flex items-center justify-center text-xs font-bold text-[#93C5FD] shrink-0">
                            {page.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#FAF7F2] truncate">{page.name}</p>
                          <p className="text-[11px] text-[#9C8B86] truncate">
                            {page.category || t.common.facebook} · ID {page.pageId}
                          </p>
                          <div className="flex items-center gap-2 mt-1 text-[11px]">
                            <span
                              className={
                                page.isConnected && page.botStatus === 'connected'
                                  ? 'text-emerald-400 font-medium'
                                  : page.isConnected
                                  ? 'text-amber-400 font-medium'
                                  : 'text-[#7D6C67]'
                              }
                            >
                              {page.isConnected
                                ? page.botStatus === 'connected'
                                  ? t.common.connected
                                  : `${t.common.connected} (${page.botStatus})`
                                : t.bots.pageDisconnectedBadge}
                            </span>
                            {!page.hasMessagingPermission && (
                              <span className="text-amber-300">· {t.bots.needsMsgPerm}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {page.isConnected && page.botId ? (
                          page.botStatus === 'connected' ? (
                            <button
                              type="button"
                              disabled={busyThis || testingId === page.botId}
                              onClick={async () => {
                                setFbPageBusyId(page.pageId);
                                try {
                                  await disconnectFacebookPage(page.botId!);
                                  setStatusMsg({ type: 'ok', text: `${t.bots.disconnectPageBtn}: ${page.name}` });
                                } catch (err) {
                                  setStatusMsg({
                                    type: 'err',
                                    text: err instanceof Error ? err.message : t.common.error,
                                  });
                                } finally {
                                  setFbPageBusyId(null);
                                }
                              }}
                              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#FAF7F2] hover:bg-white/5 cursor-pointer disabled:opacity-50"
                            >
                              {busyThis ? t.bots.updatingBtn : t.bots.disconnectBtn}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyThis || testingId === page.botId}
                              onClick={async () => {
                                setFbPageBusyId(page.pageId);
                                try {
                                  const r = await reconnectFacebookPage(page.botId!);
                                  setStatusMsg({
                                    type: r.webhookSubscribed ? 'ok' : 'err',
                                    text: r.webhookSubscribed
                                      ? tf(t.bots.fbPageConnectedOk, { name: page.name })
                                      : tf(t.bots.fbPageWebhookWarn, { name: page.name, warning: r.warning || '' }),
                                  });
                                } catch (err) {
                                  setStatusMsg({
                                    type: 'err',
                                    text: err instanceof Error ? err.message : t.common.error,
                                  });
                                } finally {
                                  setFbPageBusyId(null);
                                }
                              }}
                              className="rounded-lg bg-[#1877F2] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-50"
                            >
                              {busyThis ? t.bots.connectingFbBtn : t.bots.reconnectBtn}
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={busyThis || atFacebookLimit}
                            onClick={() => handleConnectFacebookPage(page.pageId, page.name)}
                            className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-40"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {busyThis ? t.bots.connectingFbBtn : t.bots.connectPageBtn}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="py-4 text-xs text-[#9C8B86]">
            {t.common.loading}
          </div>
        )}
      </div>

      {/* Connected Bots & Pages Fleet Cards */}
      {bots.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#D4AF37]/30 bg-[#140A0D] p-12 text-center space-y-3">
          <Bot className="w-10 h-10 text-[#D4AF37]/50 mx-auto" />
          <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
            {t.bots.noBotsTitle}
          </h3>
          <p className="text-xs text-[#9C8B86] max-w-lg mx-auto">
            {t.bots.noBotsDesc}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {bots.map((bot) => {
            const isFb = bot.platform === 'facebook';
            return (
              <div
                key={bot.id}
                className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {isFb && bot.avatarUrl ? (
                      <img
                        src={bot.avatarUrl}
                        alt={bot.name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-full object-cover border border-[#1877F2]/40 shrink-0"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-semibold text-[#FAF7F2] truncate">
                        {bot.name}
                      </h3>
                      <p className="text-xs text-[#9C8B86] mt-0.5 truncate">
                        {bot.platform === 'viber'
                          ? t.common.viber
                          : isFb
                          ? `${t.common.facebook} · ${bot.pageCategory || 'Messenger'}`
                          : t.common.telegram}{' '}
                        · {isFb ? `ID ${bot.botPlatformId || '—'}` : bot.botUsername || '—'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right space-y-0.5 shrink-0">
                    <span
                      className={`block text-xs font-semibold ${
                        bot.status === 'connected'
                          ? 'text-emerald-400'
                          : bot.status === 'error'
                          ? 'text-red-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {bot.status === 'connected'
                        ? t.common.connected
                        : bot.status === 'disconnected'
                        ? t.common.disconnected
                        : bot.status}
                    </span>
                    {bot.healthStatus && (
                      <span className="block text-[10px] text-[#9C8B86] capitalize">
                        {bot.healthStatus.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs border-t border-b border-white/10 py-3">
                  <div>
                    <p className="text-[#7D6C67]">{isFb ? t.bots.pageTokenCol : t.channels.credentialsTitle}</p>
                    <p className="font-mono text-[#FAF7F2] mt-0.5">
                      {bot.tokenMasked || t.common.notSet}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7D6C67]">{t.bots.webhookCol}</p>
                    <p className="text-[#FAF7F2] mt-0.5">
                      {bot.syncMode === 'polling' ? t.bots.syncModeLivePolling : t.bots.syncModeWebhook} (
                      {bot.webhookStatus || t.common.notSet})
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7D6C67]">{t.bots.lastSyncCol}</p>
                    <p className="font-mono text-[#C7B7B2] mt-0.5 tabular-nums">
                      {bot.lastSyncAt
                        ? new Date(bot.lastSyncAt).toLocaleString(locale, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : t.common.never}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#7D6C67]">{t.bots.replyModeCol}</p>
                    <p className="text-[#C7B7B2] mt-0.5">
                      {isFb
                        ? bot.permissions?.allowFlows === true
                          ? t.bots.manualPlusFlows
                          : t.bots.manualHumanOnly
                        : [
                            bot.permissions?.allowBroadcast !== false && t.nav.broadcast,
                            bot.permissions?.allowFlows !== false && t.nav.flows,
                            bot.permissions?.allowMedia !== false && 'Media',
                          ]
                            .filter(Boolean)
                            .join(' · ') || t.bots.restricted}
                    </p>
                  </div>
                </div>

                {bot.lastError && (
                  <p className="text-xs text-red-300 bg-red-950/40 border border-red-500/30 rounded-lg px-3 py-2">
                    {bot.lastError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testingId === bot.id}
                      onClick={() => handleTestConnection(bot)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/35 px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${testingId === bot.id ? 'animate-spin' : ''}`}
                      />
                      {isFb ? t.bots.verifySyncWebhook : t.bots.testConnection}
                    </button>
                    <button
                      type="button"
                      disabled={testingId === bot.id}
                      onClick={() => handleToggleConnect(bot)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#FAF7F2] hover:bg-white/5 cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                      {bot.status === 'connected' ? t.bots.disconnectBtn : isFb ? t.bots.reconnectBtn : t.bots.connectBtn}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(bot)}
                      aria-label={t.common.edit}
                      className="p-2 rounded-lg border border-white/10 text-[#C7B7B2] hover:text-white cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteBot(bot.id)}
                      aria-label={t.common.delete}
                      className="p-2 rounded-lg border border-white/10 text-red-400 hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add/Edit Bot or Page Settings Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBot}
            className="max-w-lg w-full rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                {editingBot
                  ? tf(t.bots.modalEditTitle, { name: editingBot.name })
                  : tf(t.bots.modalConnectTitle, {
                      platform: platform === 'viber' ? t.common.viber : t.common.telegram,
                    })}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {statusMsg && statusMsg.type === 'err' && (
              <div className="rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                {statusMsg.text}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                {editingBot?.platform === 'facebook' ? t.bots.pageLabelField : t.bots.botNameField}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.bots.customBotNamePlaceholder}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            {editingBot?.platform !== 'facebook' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#C7B7B2]">
                  {platform === 'viber'
                    ? t.bots.viberTokenLabel
                    : t.bots.telegramTokenLabel}
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    editingBot?.tokenMasked
                      ? `${editingBot.tokenMasked} — ${t.bots.tokenPlaceholderKeep}`
                      : t.bots.tokenPlaceholderNew
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm font-mono text-white focus:border-[#D4AF37] focus:outline-none"
                />
                <p className="text-[11px] text-[#7D6C67]">
                  {t.bots.tokenSecurityNote}
                </p>
              </div>
            )}

            {platform === 'telegram' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#C7B7B2]">
                  {t.bots.incomingModeLabel}
                </label>
                <select
                  value={syncMode}
                  onChange={(e) => setSyncMode(e.target.value as SyncMode)}
                  className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="polling">
                    {t.bots.modePolling}
                  </option>
                  <option value="webhook">
                    {t.bots.modeWebhook}
                  </option>
                </select>
              </div>
            )}

            <div className="space-y-2 border-t border-white/10 pt-3">
              <p className="text-xs font-medium text-[#C7B7B2]">
                {editingBot?.platform === 'facebook' ? t.bots.fbPermissionsTitle : t.bots.botPermissionsTitle}
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs text-[#FAF7F2]">
                {(
                  [
                    ['allowBroadcast', t.bots.permBroadcast],
                    ['allowFlows', t.bots.permFlows],
                    ['allowMedia', t.bots.permMedia],
                    ['autoCreateCustomer', t.bots.permAutoCustomer],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permissions[key]}
                      onChange={(e) =>
                        setPermissions((p) => ({ ...p, [key]: e.target.checked }))
                      }
                      className="accent-[#D4AF37]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              {editingBot?.platform === 'facebook' && (
                <p className="text-[11px] text-[#9C8B86]">
                  {t.bots.fbFlowsDefaultNote}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-white/10 text-xs text-[#C7B7B2] hover:bg-white/5 cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? t.common.saving
                  : editingBot?.platform === 'facebook'
                  ? t.bots.savePageSettingsBtn
                  : t.bots.verifySaveBotBtn}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

