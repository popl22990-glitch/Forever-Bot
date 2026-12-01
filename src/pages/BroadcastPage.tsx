import React, { useMemo, useRef, useState } from 'react';
import {
  Send,
  Image as ImageIcon,
  Music,
  Paperclip,
  StopCircle,
  AlertCircle,
  CheckCircle2,
  Users,
  X,
  Lock,
  FileText,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { authFetch, parseApiJson, resolveApiUrl } from '../lib/apiClient';
import type { BroadcastMessagingTag, BroadcastRecord, CustomerRecord, MessageType } from '../types';

function isWithinMeta24h(customer: CustomerRecord): boolean {
  if (!customer.lastIncomingAt) return false;
  const ms = Date.parse(customer.lastIncomingAt);
  if (!Number.isFinite(ms)) return false;
  const diff = Date.now() - ms;
  return diff >= 0 && diff <= 24 * 60 * 60 * 1000;
}

export const BroadcastPage: React.FC = () => {
  const { t, tf } = useLanguage();
  const {
    workspaceUid,
    bots,
    customers,
    broadcasts,
    settings,
    subscriptionStatus,
    pricingConfig,
    createBroadcast,
  } = useStore();

  const subscriptionLockReason =
    subscriptionStatus.reasonCode === 'pending_activation'
      ? t.subscription.pendingActivationReason
      : subscriptionStatus.reasonCode === 'expired'
      ? t.subscription.expiredReason
      : subscriptionStatus.reason;

  const connectedBots = useMemo(
    () => bots.filter((b) => b.status === 'connected'),
    [bots]
  );

  const [selectedBotId, setSelectedBotId] = useState<string>('');
  const activeBot = useMemo(
    () =>
      connectedBots.find((b) => b.id === selectedBotId) ||
      connectedBots[0] ||
      null,
    [connectedBots, selectedBotId]
  );

  const eligibleCustomers = useMemo(() => {
    if (!activeBot) return [];
    return customers.filter(
      (c) => c.botId === activeBot.id && c.isSubscribed
    );
  }, [customers, activeBot]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [messageType, setMessageType] = useState<MessageType>('text');
  const [messagingTag, setMessagingTag] = useState<BroadcastMessagingTag>('RESPONSE');
  const [text, setText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [localFilePath, setLocalFilePath] = useState('');
  const [fileBase64, setFileBase64] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);

  const [uploading, setUploading] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reportBroadcast, setReportBroadcast] = useState<BroadcastRecord | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );

  const fileRef = useRef<HTMLInputElement>(null);

  const effectiveSelected = useMemo(() => {
    const validIds = new Set(eligibleCustomers.map((c) => c.id));
    return Array.from(selectedIds).filter((id) => validIds.has(id));
  }, [selectedIds, eligibleCustomers]);

  const fbOutside24hCount = useMemo(() => {
    if (activeBot?.platform !== 'facebook') return 0;
    return eligibleCustomers.filter(
      (c) => effectiveSelected.includes(c.id) && !isWithinMeta24h(c)
    ).length;
  }, [activeBot?.platform, eligibleCustomers, effectiveSelected]);

  const toggleRecipient = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(eligibleCustomers.map((c) => c.id)));
  };

  const clearAll = () => {
    setSelectedIds(new Set());
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await authFetch('/api/upload', { method: 'POST', body: fd });
      const json = await parseApiJson<{
        ok?: boolean;
        url?: string;
        localPath?: string;
        fileBase64?: string;
        fileName?: string;
        fileSize?: number;
        error?: string;
      }>(res);
      if (!res.ok || !json.url) throw new Error(json.error || t.broadcast.uploadFailedErr);
      setMediaUrl(json.url);
      setLocalFilePath(json.localPath || '');
      setFileBase64(json.fileBase64 || '');
      setFileName(json.fileName || file.name);
      setFileSize(json.fileSize || file.size);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : t.broadcast.uploadFailedErr,
      });
    } finally {
      setUploading(false);
    }
  };

  const launchBroadcast = async () => {
    if (!activeBot) return;
    if (!subscriptionStatus.active) {
      setFeedback({ type: 'err', msg: subscriptionLockReason });
      return;
    }
    if (effectiveSelected.length === 0) {
      setFeedback({ type: 'err', msg: t.broadcast.noTargetsErr });
      return;
    }
    if (messageType === 'text' && !text.trim()) {
      setFeedback({ type: 'err', msg: t.broadcast.emptyPayloadErr });
      return;
    }
    if (messageType !== 'text' && !mediaUrl.trim()) {
      setFeedback({ type: 'err', msg: t.broadcast.emptyPayloadErr });
      return;
    }

    setLaunching(true);
    setConfirmOpen(false);
    setFeedback(null);

    const recipients = eligibleCustomers
      .filter((c) => effectiveSelected.includes(c.id))
      .map((c) => ({
        customerId: c.id,
        platformUserId: c.platformUserId,
        displayName: c.displayName,
        lastIncomingAt: c.lastIncomingAt || '',
      }));

    const broadcastId = `bc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const dedupeKey = `${activeBot.id}:${messageType}:${text.trim()}:${mediaUrl.trim()}:${recipients
      .map((r) => r.platformUserId)
      .sort()
      .join(',')}`;

    try {
      const res = await authFetch('/api/broadcasts/send', {
        method: 'POST',
        body: JSON.stringify({
          broadcastId,
          botId: activeBot.id,
          platform: activeBot.platform,
          botName: activeBot.name,
          encryptedToken: activeBot.encryptedToken,
          recipients,
          messageType,
          messagingTag: activeBot.platform === 'facebook' ? messagingTag : undefined,
          text: text.trim(),
          mediaUrl: mediaUrl.trim(),
          localFilePath,
          fileBase64,
          fileName,
          fileSize,
          dedupeKey,
          rateLimitMs: settings.broadcastRateLimitMs,
        }),
      });
      const json = await parseApiJson<{ ok: boolean; error?: string }>(res);
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Broadcast failed to start');
      }

      const record: BroadcastRecord = {
        id: broadcastId,
        ownerUid: workspaceUid,
        title: title.trim() || `${activeBot.name} Campaign`,
        botId: activeBot.id,
        platform: activeBot.platform,
        messageType,
        messagingTag: activeBot.platform === 'facebook' ? messagingTag : 'RESPONSE',
        text: text.trim(),
        mediaUrl: mediaUrl.trim(),
        dedupeKey: dedupeKey.slice(0, 120),
        totalTargets: recipients.length,
        successCount: 0,
        failedCount: 0,
        deliveryReport: [],
        status: 'running',
        startedAt: new Date().toISOString(),
        completedAt: '',
      };
      await createBroadcast(record);
      setFeedback({
        type: 'ok',
        msg: tf(t.broadcast.queuedSuccess, { count: recipients.length }),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : t.auth.errGenericSignIn,
      });
    } finally {
      setLaunching(false);
    }
  };

  const handleCancelBroadcast = async (broadcastId: string) => {
    await authFetch(`/api/broadcasts/${encodeURIComponent(broadcastId)}/cancel`, {
      method: 'POST',
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Composer */}
        <div className="xl:col-span-7 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-white/10 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
                {t.broadcast.title}
              </h2>
              <p className="text-xs text-[#9C8B86]">
                {t.broadcast.subtitle}
              </p>
            </div>
          </div>

          {!subscriptionStatus.active && (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-4 space-y-1.5 text-xs text-red-100">
              <div className="flex items-center gap-2 font-semibold text-[#FDE68A]">
                <Lock className="w-4 h-4 shrink-0 text-red-300" />
                <span>{t.broadcast.lockedTitle}</span>
              </div>
              <p className="text-red-200/90 leading-relaxed">{subscriptionLockReason}</p>
              <p className="text-[11px] text-[#FDE68A]/90">
                {pricingConfig.contactText}
                {pricingConfig.plans.length > 0 &&
                  ` (${pricingConfig.plans
                    .map((p) => `${p.name}: ${p.priceText}`)
                    .join(' · ')})`}
              </p>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                  : 'border-red-500/40 bg-red-950/40 text-red-200'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.msg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                {t.broadcast.targetChannelLabel}
              </label>
              <select
                value={activeBot?.id || ''}
                onChange={(e) => {
                  setSelectedBotId(e.target.value);
                  setSelectedIds(new Set());
                  setMessagingTag('RESPONSE');
                }}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm text-[#FAF7F2] focus:border-[#D4AF37] focus:outline-none"
              >
                {connectedBots.length === 0 ? (
                  <option value="">{t.broadcast.noConnectedBots}</option>
                ) : (
                  connectedBots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} (
                      {b.platform === 'viber'
                        ? t.common.viber
                        : b.platform === 'facebook'
                        ? t.common.facebook
                        : t.common.telegram}
                      )
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                {t.broadcast.campaignTitleLabel}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.broadcast.campaignTitlePlaceholder}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
          </div>

          {activeBot?.platform === 'facebook' && (
            <div className="rounded-xl border border-[#1877F2]/35 bg-[#0B0608] p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-semibold text-[#93C5FD]">
                  {t.broadcast.metaPolicyTitle}
                </label>
                <span className="text-[11px] text-[#9C8B86]">{t.broadcast.msgTagLabel}</span>
              </div>
              <select
                value={messagingTag}
                onChange={(e) => setMessagingTag(e.target.value as BroadcastMessagingTag)}
                className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white focus:border-[#1877F2] focus:outline-none"
              >
                <option value="RESPONSE">{t.broadcast.msgTagStandard}</option>
                <option value="CONFIRMED_EVENT_UPDATE">{t.broadcast.msgTagEventUpdate}</option>
                <option value="POST_PURCHASE_UPDATE">{t.broadcast.msgTagOrderUpdate}</option>
                <option value="ACCOUNT_UPDATE">{t.broadcast.msgTagAccountUpdate}</option>
              </select>
              <p className="text-[11px] text-[#9C8B86] leading-relaxed">
                {t.broadcast.metaPolicyDesc}
              </p>
              {messagingTag === 'RESPONSE' && fbOutside24hCount > 0 && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-amber-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>
                    {tf(t.broadcast.fbOutside24hWarn, {
                      outside: fbOutside24hCount,
                      total: effectiveSelected.length,
                    })}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              {t.broadcast.msgTypeLabel}
            </label>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'text', label: t.broadcast.typeText, icon: Send },
                  { id: 'image', label: t.broadcast.typeImage, icon: ImageIcon },
                  { id: 'audio', label: t.broadcast.typeAudio, icon: Music },
                  { id: 'file', label: t.broadcast.typeFile, icon: Paperclip },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMessageType(item.id)}
                    className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium border transition cursor-pointer ${
                      messageType === item.id
                        ? 'border-[#D4AF37] bg-gradient-to-r from-[#991B1B]/60 to-[#B45309]/40 text-white'
                        : 'border-white/10 bg-[#0B0608] text-[#B8A8A3] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {messageType !== 'text' && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                {t.broadcast.mediaHttpsLabel}
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={mediaUrl}
                  onChange={(e) => {
                    setMediaUrl(e.target.value);
                    setLocalFilePath('');
                    setFileBase64('');
                  }}
                  placeholder={t.broadcast.mediaHttpsPlaceholder}
                  className="flex-1 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                />
                <input
                  ref={fileRef}
                  type="file"
                  className="hidden"
                  accept={
                    messageType === 'image'
                      ? 'image/*'
                      : messageType === 'audio'
                      ? 'audio/*'
                      : '*/*'
                  }
                  onChange={handleUpload}
                />
                <button
                  type="button"
                  disabled={!subscriptionStatus.active || uploading}
                  onClick={() => fileRef.current?.click()}
                  className="rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3.5 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {uploading ? t.common.uploading : t.broadcast.uploadFileBtn}
                </button>
              </div>
              {fileName && (
                <p className="text-[11px] text-[#9C8B86]">
                  {tf(t.broadcast.uploadedPrefix, { name: fileName })}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              {messageType === 'text' ? t.broadcast.messageTextLabel : t.broadcast.captionOptionalLabel}
            </label>
            <textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t.broadcast.messagePlaceholder}
              className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          {/* Recipient Selector */}
          <div className="space-y-2 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#FAF7F2] tabular-nums">
                {tf(t.broadcast.recipientListTitle, { count: eligibleCustomers.length })} ({effectiveSelected.length}/{eligibleCustomers.length})
              </span>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectAll}
                  className="text-[#FDE68A] hover:underline cursor-pointer"
                >
                  {t.broadcast.selectAll}
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-[#9C8B86] hover:text-white cursor-pointer"
                >
                  {t.common.clear}
                </button>
              </div>
            </div>

            {eligibleCustomers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/15 p-4 text-center text-xs text-[#9C8B86]">
                {t.broadcast.noEligibleEmpty}
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0608] divide-y divide-white/5">
                {eligibleCustomers.map((c) => {
                  const checked = effectiveSelected.includes(c.id);
                  const within24 = activeBot?.platform === 'facebook' ? isWithinMeta24h(c) : true;
                  return (
                    <label
                      key={c.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-white/[0.03] cursor-pointer gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRecipient(c.id)}
                          className="accent-[#D4AF37]"
                        />
                        <span className="text-[#FAF7F2] truncate">{c.displayName}</span>
                        {activeBot?.platform === 'facebook' && (
                          <span
                            className={`text-[10px] font-medium shrink-0 ${
                              within24 ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {within24 ? t.broadcast.within24hBadge : t.broadcast.outside24hBadge}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[#7D6C67] shrink-0">
                        {c.platformUserId}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={
                !subscriptionStatus.active ||
                launching ||
                !activeBot ||
                effectiveSelected.length === 0
              }
              onClick={() => {
                if (!subscriptionStatus.active) {
                  setFeedback({ type: 'err', msg: subscriptionLockReason });
                  return;
                }
                if (settings.broadcastRequireConfirm) setConfirmOpen(true);
                else launchBroadcast();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] px-5 py-2.5 text-sm font-semibold text-white hover:brightness-110 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>
                {!subscriptionStatus.active
                  ? t.broadcast.broadcastLockedExpired
                  : launching
                  ? t.broadcast.sendingBtn
                  : `${t.broadcast.sendBroadcastBtn} (${effectiveSelected.length})`}
              </span>
            </button>
          </div>
        </div>

        {/* Live Preview */}
        <div className="xl:col-span-5 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
            {t.broadcast.previewTitle}
          </h3>
          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-5 space-y-3">
            <div className="flex items-center justify-between text-xs text-[#9C8B86] border-b border-white/5 pb-2">
              <span>{activeBot ? activeBot.name : t.broadcast.selectBotPrompt}</span>
              <span>{activeBot ? activeBot.platform.toUpperCase() : '—'}</span>
            </div>
            <div className="rounded-xl bg-gradient-to-br from-[#7F1D1D] to-[#991B1B] border border-[#D4AF37]/30 p-4 space-y-2.5 text-sm text-white">
              {messageType === 'image' && mediaUrl && (
                <img
                  src={resolveApiUrl(mediaUrl)}
                  alt={t.broadcast.previewTitle}
                  referrerPolicy="no-referrer"
                  className="rounded-lg max-h-48 w-auto object-contain"
                />
              )}
              {messageType === 'audio' && mediaUrl && (
                <audio controls src={resolveApiUrl(mediaUrl)} className="w-full h-9" />
              )}
              {messageType === 'file' && mediaUrl && (
                <div className="flex items-center gap-2 text-xs text-[#FDE68A]">
                  <Paperclip className="w-4 h-4" />
                  <span>{fileName || t.broadcast.typeFile}</span>
                </div>
              )}
              <p className="whitespace-pre-wrap break-words">
                {text || (messageType === 'text' ? t.broadcast.previewPlaceholder : '')}
              </p>
            </div>
            <div className="flex items-center justify-between text-xs text-[#9C8B86] tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#D4AF37]" />
                {tf(t.broadcast.recipientsLabel, { count: effectiveSelected.length })}
              </span>
              <span>{tf(t.broadcast.rateLimitInfo, { ms: settings.broadcastRateLimitMs })}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Broadcast History */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
          {tf(t.broadcast.historyTitle, { count: broadcasts.length })}
        </h3>
        {broadcasts.length === 0 ? (
          <p className="text-xs text-[#9C8B86]">{t.broadcast.noBroadcasts}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[#9C8B86]">
                  <th className="py-2.5 pr-4 font-medium">{t.broadcast.campaignCol}</th>
                  <th className="py-2.5 pr-4 font-medium">{t.broadcast.channelCol}</th>
                  <th className="py-2.5 pr-4 font-medium">{t.broadcast.progressCol}</th>
                  <th className="py-2.5 pr-4 font-medium text-right">{t.broadcast.sentCount}</th>
                  <th className="py-2.5 pr-4 font-medium text-right">{t.broadcast.failedCount}</th>
                  <th className="py-2.5 pr-4 font-medium">{t.broadcast.statusCol}</th>
                  <th className="py-2.5 font-medium text-right">{t.broadcast.actionCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {broadcasts.map((bc) => {
                  const done = bc.successCount + bc.failedCount;
                  const pct =
                    bc.totalTargets > 0
                      ? Math.round((done / bc.totalTargets) * 100)
                      : 0;
                  const bcStatusLabel =
                    bc.status === 'completed'
                      ? t.broadcast.statusCompleted
                      : bc.status === 'running'
                      ? t.broadcast.statusRunning
                      : bc.status === 'cancelled'
                      ? t.broadcast.statusCancelled
                      : t.broadcast.statusFailed;
                  return (
                    <tr key={bc.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pr-4 font-medium text-[#FAF7F2]">
                        {bc.title}
                      </td>
                      <td className="py-3 pr-4 text-[#C7B7B2]">
                        {bc.platform} · {bc.messageType}
                      </td>
                      <td className="py-3 pr-4 w-44">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[#DC2626] to-[#F59E0B]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-[#B8A8A3]">
                            {pct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-emerald-400">
                        {bc.successCount}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-red-400">
                        {bc.failedCount}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`font-medium ${
                            bc.status === 'completed'
                              ? 'text-emerald-400'
                              : bc.status === 'running'
                              ? 'text-[#FDE68A]'
                              : bc.status === 'cancelled'
                              ? 'text-amber-400'
                              : 'text-red-400'
                          }`}
                        >
                          {bcStatusLabel}
                        </span>
                      </td>
                      <td className="py-3 text-right space-x-2">
                        {bc.status === 'running' && (
                          <button
                            type="button"
                            onClick={() => handleCancelBroadcast(bc.id)}
                            className="inline-flex items-center gap-1 rounded border border-red-500/40 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-950/50 cursor-pointer"
                          >
                            <StopCircle className="w-3.5 h-3.5" />
                            {t.broadcast.stopBtn}
                          </button>
                        )}
                        {bc.deliveryReport && bc.deliveryReport.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setReportBroadcast(bc)}
                            className="inline-flex items-center gap-1 rounded border border-[#D4AF37]/35 px-2.5 py-1 text-[11px] text-[#FDE68A] hover:bg-white/5 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {t.broadcast.reportBtn}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-display text-base font-semibold text-[#FAF7F2]">
                {t.broadcast.confirmModalTitle}
              </h4>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#C7B7B2] leading-relaxed">
              {tf(t.broadcast.confirmSendDesc, {
                count: effectiveSelected.length,
                bot: activeBot?.name || '',
              })}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 rounded-lg border border-white/10 text-xs text-[#C7B7B2] hover:bg-white/5 cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={launchBroadcast}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
              >
                {t.broadcast.confirmProceedBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delivery Report Modal */}
      {reportBroadcast && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h4 className="font-display text-base font-semibold text-[#FAF7F2]">
                  {reportBroadcast.title} — {t.broadcast.reportModalTitle}
                </h4>
                <p className="text-xs text-[#9C8B86] mt-0.5 tabular-nums">
                  {reportBroadcast.platform.toUpperCase()} · {t.broadcast.sentCount}: {reportBroadcast.successCount} · {t.broadcast.failedCount}: {reportBroadcast.failedCount}
                  {reportBroadcast.messagingTag ? ` · ${reportBroadcast.messagingTag}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportBroadcast(null)}
                className="text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/5 border border-white/10 rounded-xl bg-[#0B0608]">
              {(reportBroadcast.deliveryReport || []).map((item, idx) => (
                <div
                  key={`${item.customerId}_${idx}`}
                  className="px-4 py-2.5 text-xs flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#FAF7F2] truncate">{item.displayName}</p>
                    {item.error && (
                      <p className="text-[11px] text-red-300 mt-0.5 break-words">{item.error}</p>
                    )}
                  </div>
                  <span
                    className={`font-semibold shrink-0 ${
                      item.status === 'sent' ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {item.status === 'sent'
                      ? t.broadcast.deliveredStatus
                      : t.broadcast.failedStatus}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
