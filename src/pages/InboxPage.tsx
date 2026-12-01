import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Send,
  Image as ImageIcon,
  Music,
  Paperclip,
  Edit3,
  Check,
  X,
  Copy,
  AlertCircle,
  MessageSquare,
  ChevronUp,
  Lock,
  RefreshCw,
  Bookmark,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { authFetch, parseApiJson, resolveApiUrl } from '../lib/apiClient';
import type { MessageRecord, MessageType, Platform } from '../types';

interface InboxPageProps {
  initialCustomerId?: string | null;
}

const PAGE_SIZE = 40;

export const InboxPage: React.FC<InboxPageProps> = ({ initialCustomerId }) => {
  const { t, tf, locale } = useLanguage();
  const {
    bots,
    customers,
    customerAliasMap,
    resolveCanonicalCustomerId,
    messages,
    subscriptionStatus,
    pricingConfig,
    apiReachable,
    apiStatusError,
    checkApiReachability,
    syncMessagesNow,
    renameCustomer,
    markCustomerRead,
    saveMessage,
    saveNoteFromMessage,
    logError,
  } = useStore();

  const subscriptionLockReason =
    subscriptionStatus.reasonCode === 'pending_activation'
      ? t.subscription.pendingActivationReason
      : subscriptionStatus.reasonCode === 'expired'
      ? t.subscription.expiredReason
      : subscriptionStatus.reason;

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialCustomerId ? resolveCanonicalCustomerId(initialCustomerId) : null
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [botFilter, setBotFilter] = useState<string>('all');

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [pendingAttachment, setPendingAttachment] = useState<{
    messageType: MessageType;
    url: string;
    localPath: string;
    fileBase64?: string;
    fileName: string;
    fileSize: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [savingNoteMsgId, setSavingNoteMsgId] = useState<string | null>(null);
  const [savedNoteMsgId, setSavedNoteMsgId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetTypeRef = useRef<MessageType>('image');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomerId(resolveCanonicalCustomerId(initialCustomerId));
    }
  }, [initialCustomerId, resolveCanonicalCustomerId]);

  const filteredCustomers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return customers.filter((c) => {
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (botFilter !== 'all' && c.botId !== botFilter) return false;
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        (c.platformName || '').toLowerCase().includes(q) ||
        c.platformUserId.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [customers, searchTerm, platformFilter, botFilter]);

  const [fallbackBotId, setFallbackBotId] = useState<string>('');

  const activeCustomer = useMemo(() => {
    if (!selectedCustomerId) return null;
    const canonId = resolveCanonicalCustomerId(selectedCustomerId);
    return customers.find((c) => c.id === canonId) || null;
  }, [customers, selectedCustomerId, resolveCanonicalCustomerId]);

  const exactBot = useMemo(
    () => (activeCustomer ? bots.find((b) => b.id === activeCustomer.botId) || null : null),
    [bots, activeCustomer]
  );

  const samePlatformBots = useMemo(
    () => (activeCustomer ? bots.filter((b) => b.platform === activeCustomer.platform) : []),
    [bots, activeCustomer]
  );

  const activeBot = useMemo(() => {
    if (!activeCustomer) return null;
    if (exactBot) return exactBot;
    if (fallbackBotId) {
      const chosen = samePlatformBots.find((b) => b.id === fallbackBotId);
      if (chosen) return chosen;
    }
    return (
      samePlatformBots.find((b) => b.status === 'connected') ||
      samePlatformBots[0] ||
      null
    );
  }, [activeCustomer, exactBot, fallbackBotId, samePlatformBots]);

  const customerMessages = useMemo(() => {
    if (!activeCustomer) return [];
    const aliasSet = new Set<string>([
      activeCustomer.id,
      ...(customerAliasMap[activeCustomer.id] || []),
    ]);
    const seenIds = new Set<string>();
    const list: MessageRecord[] = [];
    for (const m of messages) {
      if (!aliasSet.has(m.customerId) || seenIds.has(m.id)) continue;
      seenIds.add(m.id);
      list.push(m);
    }
    list.sort((a, b) => (a.timestampIso || '').localeCompare(b.timestampIso || ''));
    return list;
  }, [messages, activeCustomer, customerAliasMap]);

  const paginatedMessages = useMemo(() => {
    if (customerMessages.length <= visibleCount) return customerMessages;
    return customerMessages.slice(customerMessages.length - visibleCount);
  }, [customerMessages, visibleCount]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setEditingName(false);
    setSendError(null);
    setFallbackBotId('');
    if (activeCustomer && activeCustomer.unreadCount > 0) {
      markCustomerRead(activeCustomer.id).catch(() => {});
    }
  }, [activeCustomer?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [customerMessages.length, activeCustomer?.id]);

  const handleSaveName = async () => {
    if (!activeCustomer || !nameDraft.trim()) return;
    await renameCustomer(activeCustomer.id, nameDraft.trim());
    setEditingName(false);
  };

  const handleCopyId = () => {
    if (!activeCustomer) return;
    navigator.clipboard.writeText(activeCustomer.platformUserId);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleSaveMessageToNotes = async (msg: MessageRecord) => {
    if (!activeCustomer) return;
    setSavingNoteMsgId(msg.id);
    setSendError(null);
    try {
      await saveNoteFromMessage(msg, activeCustomer, activeBot?.name);
      setSavedNoteMsgId(msg.id);
      setTimeout(() => {
        setSavedNoteMsgId((prev) => (prev === msg.id ? null : prev));
      }, 2200);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : t.auth.errGenericSignIn);
    } finally {
      setSavingNoteMsgId((prev) => (prev === msg.id ? null : prev));
    }
  };

  const triggerFilePicker = (type: MessageType) => {
    if (!subscriptionStatus.active) {
      setSendError(subscriptionLockReason);
      return;
    }
    uploadTargetTypeRef.current = type;
    if (fileInputRef.current) {
      fileInputRef.current.accept =
        type === 'image'
          ? 'image/*'
          : type === 'audio'
          ? 'audio/*'
          : '*/*';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setSendError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await authFetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      const json = await parseApiJson<{
        ok?: boolean;
        url?: string;
        localPath?: string;
        fileBase64?: string;
        fileName?: string;
        fileSize?: number;
        error?: string;
      }>(res);
      if (!res.ok || !json.url) {
        throw new Error(json.error || t.inbox.failedUploadErr);
      }
      setPendingAttachment({
        messageType: uploadTargetTypeRef.current,
        url: json.url,
        localPath: json.localPath || '',
        fileBase64: json.fileBase64 || '',
        fileName: json.fileName || file.name,
        fileSize: json.fileSize || file.size,
      });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : t.inbox.failedUploadErr);
    } finally {
      setUploading(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer) {
      setSendError(t.inbox.selectFirstErr);
      return;
    }
    if (!subscriptionStatus.active) {
      setSendError(subscriptionLockReason);
      return;
    }
    if (!activeBot) {
      setSendError(t.inbox.noBotErr);
      return;
    }
    if (!replyText.trim() && !pendingAttachment) {
      setSendError(t.inbox.emptyMsgErr);
      return;
    }

    if (activeBot.status !== 'connected') {
      setSendError(
        tf(t.inbox.botNotConnectedErr, { name: activeBot.name, status: activeBot.status })
      );
      return;
    }

    if (pendingAttachment && activeBot.permissions?.allowMedia === false) {
      setSendError(tf(t.inbox.mediaDisabledErr, { name: activeBot.name }));
      return;
    }

    setSending(true);
    setSendError(null);

    const msgType: MessageType = pendingAttachment ? pendingAttachment.messageType : 'text';
    const textPayload = replyText.trim();

    try {
      const res = await authFetch('/api/messages/send', {
        method: 'POST',
        body: JSON.stringify({
          botId: activeBot.id,
          platform: activeBot.platform,
          botName: activeBot.name,
          encryptedToken: activeBot.encryptedToken,
          platformUserId: activeCustomer.platformUserId,
          messageType: msgType,
          text: textPayload,
          mediaUrl: pendingAttachment?.url,
          localFilePath: pendingAttachment?.localPath,
          fileBase64: pendingAttachment?.fileBase64,
          fileName: pendingAttachment?.fileName,
          fileSize: pendingAttachment?.fileSize,
        }),
      });
      const json = await parseApiJson<{
        ok: boolean;
        platformMessageId?: string;
        error?: string;
      }>(res);

      const delivered = Boolean(res.ok && json.ok);
      const errMsg = !delivered
        ? json.error || `Message failed to deliver (HTTP ${res.status}).`
        : '';

      const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const record: MessageRecord = {
        id: msgId,
        ownerUid: activeCustomer.ownerUid,
        customerId: activeCustomer.id,
        botId: activeBot.id,
        platform: activeCustomer.platform,
        platformUserId: activeCustomer.platformUserId,
        platformMessageId: json.platformMessageId || '',
        direction: 'outgoing',
        senderType: 'admin',
        messageType: msgType,
        text: textPayload || (pendingAttachment ? `[${msgType}: ${pendingAttachment.fileName}]` : ''),
        mediaUrl: pendingAttachment?.url || '',
        fileName: pendingAttachment?.fileName || '',
        status: delivered ? 'sent' : 'failed',
        errorMessage: errMsg,
        timestampIso: new Date().toISOString(),
      };

      if (!delivered) {
        setSendError(errMsg);
        void saveMessage(record).catch((saveErr) => {
          console.warn('Could not persist failed outgoing message record:', saveErr);
        });
        void logError(
          activeBot.platform === 'viber'
            ? 'viber_api'
            : activeBot.platform === 'facebook'
            ? 'facebook_api'
            : 'telegram_api',
          `Failed reply to ${activeCustomer.displayName}`,
          errMsg,
          activeBot.id
        ).catch(() => {});
      } else {
        setReplyText('');
        setPendingAttachment(null);
        try {
          await saveMessage(record);
        } catch (saveErr) {
          console.warn('Message sent, but failed saving chat history to Firestore:', saveErr);
          setSendError(
            tf(t.inbox.historySaveWarn, {
              detail: saveErr instanceof Error ? saveErr.message : t.common.error,
            })
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : t.auth.errGenericSignIn;
      setSendError(message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="h-[calc(100dvh-130px)] min-h-[420px] rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
      {/* Left Conversation Directory */}
      <div
        className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-white/10 flex flex-col min-h-0 ${
          activeCustomer ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-white/10 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#9C8B86] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t.inbox.searchPlaceholder}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] pl-9 pr-3 py-2 text-xs text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true);
                setSyncError(null);
                try {
                  await syncMessagesNow();
                  await checkApiReachability();
                } catch (err) {
                  setSyncError(
                    err instanceof Error ? err.message : t.auth.errGenericSignIn
                  );
                } finally {
                  setSyncing(false);
                }
              }}
              title={t.inbox.syncTitle}
              aria-label={t.inbox.syncTitle}
              className="p-2 rounded-lg border border-white/10 bg-[#0B0608] text-[#FDE68A] hover:border-[#D4AF37]/50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {(apiReachable === false || syncError) && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-[11px] text-rose-200 flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">
                  {tf(t.inbox.backendUnreachable, {
                    detail: syncError || apiStatusError || t.common.offline,
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void checkApiReachability()}
                className="shrink-0 rounded border border-rose-400/40 px-2 py-0.5 text-[10px] font-semibold text-rose-100 hover:bg-rose-900/40 cursor-pointer"
              >
                {t.common.retry}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0608] border border-white/10">
              {(['all', 'viber', 'telegram', 'facebook'] as const).map((plat) => (
                <button
                  key={plat}
                  type="button"
                  onClick={() => setPlatformFilter(plat)}
                  className={`px-2 py-1 rounded-md text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                    platformFilter === plat
                      ? 'bg-gradient-to-r from-[#991B1B] to-[#B45309] text-white'
                      : 'text-[#B8A8A3] hover:text-white'
                  }`}
                >
                  {plat === 'all'
                    ? t.common.all
                    : plat === 'viber'
                    ? t.common.viber
                    : plat === 'facebook'
                    ? t.common.facebook
                    : t.common.telegram}
                </button>
              ))}
            </div>

            <select
              value={botFilter}
              onChange={(e) => setBotFilter(e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#0B0608] px-2.5 py-1.5 text-xs text-[#FAF7F2] focus:border-[#D4AF37] focus:outline-none"
            >
              <option value="all">{t.inbox.allChannels}</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/5">
          {filteredCustomers.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-7 h-7 text-[#D4AF37]/50 mx-auto" />
              <p className="text-xs font-medium text-[#FAF7F2]">{t.inbox.noConversations}</p>
              <p className="text-xs text-[#9C8B86]">
                {t.inbox.noConversationsDesc}
              </p>
            </div>
          ) : (
            filteredCustomers.map((c) => {
              const bot = bots.find((b) => b.id === c.botId);
              const selected = c.id === activeCustomer?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCustomerId(c.id)}
                  className={`w-full p-3.5 text-left transition flex items-start justify-between gap-3 cursor-pointer ${
                    selected
                      ? 'bg-gradient-to-r from-[#7F1D1D]/45 to-[#B45309]/20'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {c.avatarUrl ? (
                      <img
                        src={c.avatarUrl}
                        alt={c.displayName}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover border border-[#D4AF37]/30 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-xs font-bold text-white shrink-0">
                        {c.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#FAF7F2] truncate">
                        {c.displayName}
                      </p>
                      <p className="text-[11px] text-[#9C8B86] truncate">
                        {c.platform === 'viber'
                          ? t.common.viber
                          : c.platform === 'facebook'
                          ? t.common.facebook
                          : t.common.telegram}{' '}
                        · {bot?.name || c.botId}
                      </p>
                      <p className="text-xs text-[#C7B7B2] truncate mt-1">
                        {c.lastMessageText || t.inbox.noMessages}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    {c.lastMessageAt && (
                      <p className="text-[11px] font-mono text-[#7D6C67] tabular-nums">
                        {new Date(c.lastMessageAt).toLocaleTimeString(locale, {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    )}
                    {c.unreadCount > 0 && (
                      <span className="inline-block text-[11px] font-bold text-[#FDE68A] bg-[#991B1B] px-1.5 py-0.5 rounded tabular-nums">
                        {c.unreadCount}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Chat Thread */}
      <div
        className={`lg:col-span-8 flex flex-col min-h-0 bg-[#0E0709] ${
          activeCustomer ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!activeCustomer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <MessageSquare className="w-10 h-10 text-[#D4AF37]/40" />
            <h3 className="font-display text-lg font-semibold text-[#FAF7F2]">
              {t.inbox.selectConversation}
            </h3>
            <p className="text-xs text-[#9C8B86] max-w-sm">
              {t.inbox.selectConversationDesc}
            </p>
          </div>
        ) : (
          <>
            {/* Customer Profile Header */}
            <div className="p-3 sm:p-4 border-b border-white/10 bg-[#140A0D] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedCustomerId(null)}
                  className="lg:hidden text-xs text-[#FDE68A] border border-[#D4AF37]/30 px-2.5 py-1 rounded-lg"
                >
                  {t.common.back}
                </button>
                {activeCustomer.avatarUrl ? (
                  <img
                    src={activeCustomer.avatarUrl}
                    alt={activeCustomer.displayName}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-[#D4AF37]/40 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-xs font-bold text-white shrink-0">
                    {activeCustomer.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0">
                  {editingName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        className="rounded border border-[#D4AF37]/50 bg-[#0B0608] px-2.5 py-1 text-sm text-white focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={handleSaveName}
                        aria-label={t.common.save}
                        className="p-1.5 rounded bg-emerald-700/80 text-white hover:bg-emerald-600 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingName(false)}
                        aria-label={t.common.cancel}
                        className="p-1.5 rounded bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-semibold text-[#FAF7F2] truncate">
                        {activeCustomer.displayName}
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setNameDraft(activeCustomer.displayName);
                          setEditingName(true);
                        }}
                        title={t.customers.editNameTitle}
                        className="text-[#D4AF37] hover:text-[#FDE68A] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#9C8B86] mt-0.5">
                    <span>
                      {activeCustomer.platform === 'viber'
                        ? t.common.viber
                        : activeCustomer.platform === 'facebook'
                        ? t.common.facebook
                        : t.common.telegram}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeBot?.name || activeCustomer.botId}</span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={handleCopyId}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-[#C7B7B2] hover:text-[#FDE68A] cursor-pointer"
                    >
                      <span>ID: {activeCustomer.platformUserId}</span>
                      <Copy className="w-3 h-3" />
                      {copiedId && <span className="text-emerald-400">{t.common.copied}</span>}
                    </button>
                  </div>
                </div>
              </div>

              <div className="text-right text-xs text-[#9C8B86] tabular-nums space-y-0.5">
                {activeCustomer.platform === 'facebook' && (() => {
                  const ms = activeCustomer.lastIncomingAt ? Date.parse(activeCustomer.lastIncomingAt) : NaN;
                  const diff = Number.isFinite(ms) ? Date.now() - ms : Infinity;
                  const within24h = diff >= 0 && diff <= 24 * 60 * 60 * 1000;
                  const hrsLeft = within24h ? Math.max(1, Math.ceil((24 * 60 * 60 * 1000 - diff) / 3600_000)) : 0;
                  return (
                    <p
                      className={`text-[11px] font-medium ${
                        within24h ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {within24h
                        ? `${t.inbox.metaWindowActive} (${hrsLeft}h)`
                        : t.inbox.metaWindowClosed}
                    </p>
                  );
                })()}
                {activeCustomer.username && (
                  <p className="text-[#FDE68A] font-mono">{activeCustomer.username}</p>
                )}
                <p>
                  {t.inbox.firstContact}{' '}
                  {activeCustomer.firstContactAt
                    ? new Date(activeCustomer.firstContactAt).toLocaleDateString(locale)
                    : '—'}
                </p>
              </div>
            </div>

            {/* Messages Timeline */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6 space-y-4">
              {customerMessages.length > visibleCount && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                    className="inline-flex items-center gap-1.5 text-xs text-[#FDE68A] border border-[#D4AF37]/30 px-3 py-1.5 rounded-lg hover:bg-white/5 cursor-pointer"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                    {tf(t.inbox.loadEarlier, { count: customerMessages.length - visibleCount })}
                  </button>
                </div>
              )}

              {paginatedMessages.map((m) => {
                const isOut = m.direction === 'outgoing';
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-4 py-3 text-sm space-y-2 ${
                        isOut
                          ? 'bg-gradient-to-br from-[#7F1D1D] to-[#991B1B] text-white border border-[#D4AF37]/30'
                          : 'bg-[#190D11] text-[#FAF7F2] border border-white/10'
                      }`}
                    >
                      {m.messageType === 'image' && m.mediaUrl && (
                        <a
                          href={resolveApiUrl(m.mediaUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="block overflow-hidden rounded-lg border border-white/10"
                        >
                          <img
                            src={resolveApiUrl(m.mediaUrl)}
                            alt={m.fileName || t.inbox.attachmentLabel}
                            referrerPolicy="no-referrer"
                            className="max-h-64 w-auto object-contain"
                          />
                        </a>
                      )}

                      {m.messageType === 'audio' && m.mediaUrl && (
                        <audio controls src={resolveApiUrl(m.mediaUrl)} className="max-w-full h-9" />
                      )}

                      {m.messageType === 'file' && m.mediaUrl && (
                        <a
                          href={resolveApiUrl(m.mediaUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 text-xs text-[#FDE68A] underline"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          <span>{m.fileName || t.inbox.downloadAttachment}</span>
                        </a>
                      )}

                      {m.text && <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>}

                      {m.status === 'failed' && m.errorMessage && (
                        <p className="text-[11px] text-red-200 flex items-center gap-1">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span>{m.errorMessage}</span>
                        </p>
                      )}
                    </div>

                    <div className="mt-1 flex items-center gap-2 text-[11px] text-[#7D6C67] font-mono tabular-nums px-1">
                      <span>{m.senderType}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {m.timestampIso
                          ? new Date(m.timestampIso).toLocaleTimeString(locale, {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </span>
                      {isOut && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={m.status === 'failed' ? 'text-red-400' : 'text-[#D4AF37]'}>
                            {m.status}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        disabled={savingNoteMsgId === m.id}
                        onClick={() => void handleSaveMessageToNotes(m)}
                        title={t.inbox.saveNote}
                        className={`inline-flex items-center gap-1 transition cursor-pointer ${
                          savedNoteMsgId === m.id
                            ? 'text-emerald-400'
                            : 'text-[#9C8B86] hover:text-[#FDE68A]'
                        }`}
                      >
                        {savedNoteMsgId === m.id ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>{t.inbox.savedNote}</span>
                          </>
                        ) : (
                          <>
                            <Bookmark className="w-3 h-3" />
                            <span>
                              {savingNoteMsgId === m.id ? t.inbox.savingNote : t.inbox.saveNote}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Reply Composer */}
            <form
              onSubmit={handleSendReply}
              className="p-3 sm:p-4 border-t border-white/10 bg-[#140A0D] space-y-2.5 sm:space-y-3 shrink-0"
            >
              {!subscriptionStatus.active && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-100 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-[#FDE68A]">
                    <Lock className="w-4 h-4 shrink-0 text-red-300" />
                    <span>{tf(t.inbox.replyLockedTitle, { reason: subscriptionLockReason })}</span>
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

              {!exactBot && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                    <span>
                      {activeBot
                        ? tf(t.inbox.originalBotReplaced, {
                            name: activeCustomer.botId,
                            active: activeBot.name,
                          })
                        : t.inbox.originalBotRemoved}
                    </span>
                  </div>
                  {samePlatformBots.length > 1 && (
                    <select
                      value={activeBot?.id || ''}
                      onChange={(e) => setFallbackBotId(e.target.value)}
                      className="rounded border border-amber-400/40 bg-[#0B0608] px-2 py-1 text-xs text-[#FDE68A] focus:outline-none"
                    >
                      {samePlatformBots.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.status})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {activeBot && activeBot.status !== 'connected' && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>{tf(t.inbox.botDisconnectedWarn, { name: activeBot.name })}</span>
                </div>
              )}

              {activeCustomer.platform === 'facebook' && (() => {
                const ms = activeCustomer.lastIncomingAt ? Date.parse(activeCustomer.lastIncomingAt) : NaN;
                const within24h = Number.isFinite(ms) && (Date.now() - ms) <= 24 * 60 * 60 * 1000 && ms <= Date.now();
                if (within24h) return null;
                return (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                    <span>{t.inbox.meta24hWarning}</span>
                  </div>
                );
              })()}

              {apiReachable === false && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                    <span className="truncate">{t.inbox.apiUnavailableWarn}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void checkApiReachability()}
                    className="shrink-0 rounded border border-amber-400/40 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-900/40 cursor-pointer"
                  >
                    {t.common.retry}
                  </button>
                </div>
              )}

              {sendError && (
                <div className="rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{sendError}</span>
                </div>
              )}

              {pendingAttachment && (
                <div className="flex items-center justify-between rounded-lg border border-[#D4AF37]/30 bg-[#0B0608] px-3 py-2 text-xs">
                  <span className="text-[#FDE68A] truncate">
                    {tf(t.inbox.attachedPrefix, {
                      type: pendingAttachment.messageType,
                      name: pendingAttachment.fileName,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingAttachment(null)}
                    className="text-[#B8A8A3] hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={handleFileChange}
              />

              <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!subscriptionStatus.active || uploading}
                    onClick={() => triggerFilePicker('image')}
                    title={t.inbox.attachImage}
                    aria-label={t.inbox.attachImage}
                    className="p-2 sm:p-2.5 rounded-lg border border-white/10 bg-[#0B0608] text-[#D4AF37] hover:border-[#D4AF37]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!subscriptionStatus.active || uploading}
                    onClick={() => triggerFilePicker('audio')}
                    title={t.inbox.attachAudio}
                    aria-label={t.inbox.attachAudio}
                    className="p-2 sm:p-2.5 rounded-lg border border-white/10 bg-[#0B0608] text-[#D4AF37] hover:border-[#D4AF37]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Music className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!subscriptionStatus.active || uploading}
                    onClick={() => triggerFilePicker('file')}
                    title={t.inbox.attachFile}
                    aria-label={t.inbox.attachFile}
                    className="p-2 sm:p-2.5 rounded-lg border border-white/10 bg-[#0B0608] text-[#D4AF37] hover:border-[#D4AF37]/50 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-end gap-2 flex-1 min-w-0">
                  <textarea
                    rows={1}
                    disabled={!subscriptionStatus.active}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSendReply(e);
                      }
                    }}
                    placeholder={
                      !subscriptionStatus.active
                        ? t.inbox.expiredPlaceholder
                        : uploading
                        ? t.inbox.uploadingPlaceholder
                        : tf(t.inbox.replyPlaceholder, {
                            name: activeCustomer.displayName,
                            bot: activeBot?.name || activeCustomer.platform,
                          })
                    }
                    className="flex-1 min-w-0 w-full resize-none rounded-lg border border-white/10 bg-[#0B0608] px-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none disabled:opacity-50"
                  />

                  <button
                    type="submit"
                    disabled={
                      !subscriptionStatus.active ||
                      sending ||
                      uploading ||
                      (!replyText.trim() && !pendingAttachment)
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2.5 text-sm font-semibold text-white hover:brightness-110 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Send className="w-4 h-4" />
                    <span>{sending ? t.inbox.sending : t.inbox.send}</span>
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
