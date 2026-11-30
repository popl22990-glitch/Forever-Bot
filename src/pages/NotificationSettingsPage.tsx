import React, { useEffect, useMemo, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Bell,
  Play,
  CheckCircle2,
  ShieldAlert,
  Send,
  Smartphone,
  Link2,
  Copy,
  RefreshCw,
  Trash2,
  Plus,
  ExternalLink,
  AlertTriangle,
  Wifi,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  audioNotifier,
  type FacebookTone,
  type TelegramTone,
  type ViberTone,
} from '../lib/audioNotifier';
import { getFcmBrowserSupport, type FcmSupportResult } from '../lib/fcmClient';
import type { ViberSubscriberNotificationTarget } from '../types';

export const NotificationSettingsPage: React.FC = () => {
  const {
    bots,
    settings,
    customers,
    audioUnlocked,
    unlockAudio,
    saveSettings,
    notificationConfig,
    fcmDevices,
    notificationStatus,
    knownViberSubscribers,
    refreshNotificationConfig,
    saveNotificationConfig,
    generateNotificationLinkCode,
    registerFcmDevice,
    removeFcmDevice,
    sendTestNotification,
  } = useStore();

  const [browserPerm, setBrowserPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Real-time background notification form state
  const telegramBots = useMemo(
    () => bots.filter((b) => b.platform === 'telegram'),
    [bots]
  );
  const viberBots = useMemo(
    () => bots.filter((b) => b.platform === 'viber'),
    [bots]
  );

  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgBotId, setTgBotId] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [tgUsername, setTgUsername] = useState('');

  const [viberEnabled, setViberEnabled] = useState(false);
  const [viberBotId, setViberBotId] = useState('');
  const [viberSubscribers, setViberSubscribers] = useState<ViberSubscriberNotificationTarget[]>([]);
  const [manualViberId, setManualViberId] = useState('');
  const [manualViberLabel, setManualViberLabel] = useState('');

  const [fcmEnabled, setFcmEnabled] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState(() => {
    if (typeof navigator === 'undefined') return 'Web Browser';
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android Phone';
    if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad';
    return 'Desktop Browser';
  });
  const [fcmSupport, setFcmSupport] = useState<FcmSupportResult | null>(null);
  const [fcmRegistering, setFcmRegistering] = useState(false);

  const [savingConfig, setSavingConfig] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testingChannel, setTestingChannel] = useState<string | null>(null);
  const [channelNotice, setChannelNotice] = useState<{
    tone: 'emerald' | 'amber' | 'rose';
    text: string;
  } | null>(null);

  const [linkCodeBox, setLinkCodeBox] = useState<{
    channel: 'telegram' | 'viber';
    code: string;
    commandText: string;
    deepLinkUrl: string;
    botName: string;
    expiresAtIso: string;
  } | null>(null);
  const [copiedLinkCmd, setCopiedLinkCmd] = useState(false);

  // Sync local form state with server/Firestore notification config
  useEffect(() => {
    if (notificationConfig) {
      setTgEnabled(Boolean(notificationConfig.telegramEnabled));
      setTgChatId(notificationConfig.telegramChatId || '');
      setTgBotId(notificationConfig.telegramBotId || telegramBots[0]?.id || '');
      setTgUsername(notificationConfig.telegramUsername || '');

      setViberEnabled(Boolean(notificationConfig.viberEnabled));
      setViberBotId(notificationConfig.viberBotId || viberBots[0]?.id || '');
      setViberSubscribers(
        Array.isArray(notificationConfig.viberSubscribers)
          ? notificationConfig.viberSubscribers
          : []
      );
      setFcmEnabled(Boolean(notificationConfig.fcmPushEnabled));
    } else {
      setTgEnabled(Boolean(settings.telegramNotifyEnabled));
      setTgChatId(settings.telegramNotifyChatId || '');
      setTgBotId(settings.telegramNotifyBotId || telegramBots[0]?.id || '');
      setTgUsername(settings.telegramNotifyUsername || '');

      setViberEnabled(Boolean(settings.viberNotifyEnabled));
      setViberBotId(settings.viberNotifyBotId || viberBots[0]?.id || '');
      setViberSubscribers(
        Array.isArray(settings.viberNotifySubscribers) ? settings.viberNotifySubscribers : []
      );
      setFcmEnabled(Boolean(settings.fcmNotifyEnabled));
    }
  }, [notificationConfig, settings, telegramBots, viberBots]);

  useEffect(() => {
    void getFcmBrowserSupport().then(setFcmSupport);
  }, []);

  const totalUnread = customers.reduce((sum, c) => sum + (c.unreadCount || 0), 0);

  const handleEnableAudio = async () => {
    const ok = await unlockAudio();
    if (ok) {
      await audioNotifier.playNotification(
        'telegram',
        settings.volume,
        settings.telegramTone
      );
      setSavedNotice('Browser audio unlocked and ready for live alerts.');
    }
  };

  const handleTestSound = async (platform: 'viber' | 'telegram' | 'facebook') => {
    await unlockAudio();
    const tone =
      platform === 'viber'
        ? settings.viberTone
        : platform === 'facebook'
        ? settings.facebookTone || 'messenger_pop'
        : settings.telegramTone;
    const ok = await audioNotifier.playNotification(platform, settings.volume, tone);
    if (!ok) {
      setSavedNotice('Click "Enable Sound" first so your browser allows audio playback.');
    }
  };

  const handleToggleBrowserNotify = async () => {
    if (!settings.browserNotificationsEnabled) {
      const perm = await audioNotifier.requestBrowserPermission();
      setBrowserPerm(perm);
      if (perm === 'granted') {
        await saveSettings({ browserNotificationsEnabled: true });
        await audioNotifier.sendBrowserNotification(
          'ForeverBot',
          'Browser notifications are now active for incoming Viber, Telegram, and Facebook Messenger messages.'
        );
      } else {
        setSavedNotice(`Browser permission state: ${perm}`);
      }
    } else {
      await saveSettings({ browserNotificationsEnabled: false });
    }
  };

  const handleRefreshStatus = async () => {
    setRefreshing(true);
    try {
      await refreshNotificationConfig();
      const sup = await getFcmBrowserSupport();
      setFcmSupport(sup);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setBrowserPerm(Notification.permission);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveRealTimeSettings = async () => {
    setSavingConfig(true);
    setChannelNotice(null);
    try {
      await saveNotificationConfig({
        telegramEnabled: tgEnabled,
        telegramBotId: tgBotId || telegramBots[0]?.id || '',
        telegramChatId: tgChatId.trim(),
        telegramUsername: tgUsername.trim(),
        viberEnabled,
        viberBotId: viberBotId || viberBots[0]?.id || '',
        viberUserId: viberSubscribers[0]?.subscriberId || '',
        viberSubscribers,
        fcmPushEnabled: fcmEnabled,
      });
      setChannelNotice({
        tone: 'emerald',
        text: 'Real-time background notification settings saved permanently.',
      });
    } catch (err) {
      setChannelNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Failed to save notification settings.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleGenerateLinkCode = async (channel: 'telegram' | 'viber') => {
    setChannelNotice(null);
    try {
      const targetBotId =
        channel === 'telegram'
          ? tgBotId || telegramBots[0]?.id
          : viberBotId || viberBots[0]?.id;
      const res = await generateNotificationLinkCode(channel, targetBotId);
      setLinkCodeBox({
        channel,
        code: res.code,
        commandText: res.commandText,
        deepLinkUrl: res.deepLinkUrl,
        botName: res.botName,
        expiresAtIso: res.expiresAtIso,
      });
      setCopiedLinkCmd(false);
    } catch (err) {
      setChannelNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : `Could not generate ${channel} link code.`,
      });
    }
  };

  const handleAddViberSubscriber = (
    botIdToUse: string,
    subscriberId: string,
    label?: string
  ) => {
    const cleanId = subscriberId.trim();
    const resolvedBotId = botIdToUse || viberBotId || viberBots[0]?.id || '';
    if (!cleanId || !resolvedBotId) {
      setChannelNotice({
        tone: 'amber',
        text: 'Select a Viber bot and enter or pick a valid Viber Subscriber ID.',
      });
      return;
    }
    setViberSubscribers((prev) => {
      if (prev.some((s) => s.botId === resolvedBotId && s.subscriberId === cleanId)) {
        return prev;
      }
      return [
        ...prev,
        {
          botId: resolvedBotId,
          subscriberId: cleanId,
          label: (label || 'Owner Viber').trim().slice(0, 80),
          addedAtIso: new Date().toISOString(),
        },
      ];
    });
    setManualViberId('');
    setManualViberLabel('');
  };

  const handleRemoveViberSubscriber = (botIdToRemove: string, subscriberIdToRemove: string) => {
    setViberSubscribers((prev) =>
      prev.filter(
        (s) => !(s.botId === botIdToRemove && s.subscriberId === subscriberIdToRemove)
      )
    );
  };

  const handleRegisterThisDeviceFcm = async () => {
    setFcmRegistering(true);
    setChannelNotice(null);
    try {
      const res = await registerFcmDevice(deviceLabel);
      const sup = await getFcmBrowserSupport();
      setFcmSupport(sup);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setBrowserPerm(Notification.permission);
      }
      if (!res.ok) {
        setChannelNotice({
          tone: res.missingVapidKey ? 'amber' : 'rose',
          text: res.error || 'Could not register this device for push notifications.',
        });
      } else {
        setFcmEnabled(true);
        setChannelNotice({
          tone: 'emerald',
          text: 'This device is registered for Firebase Cloud Messaging push alerts.',
        });
      }
    } finally {
      setFcmRegistering(false);
    }
  };

  const handleRemoveDevice = async (deviceId: string) => {
    setChannelNotice(null);
    try {
      await removeFcmDevice(deviceId);
      setChannelNotice({
        tone: 'emerald',
        text: 'Push device removed.',
      });
    } catch (err) {
      setChannelNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Failed to remove device.',
      });
    }
  };

  const handleSendTest = async (channel: 'telegram' | 'viber' | 'fcm' | 'all') => {
    setTestingChannel(channel);
    setChannelNotice(null);
    try {
      // Save latest unsaved draft first so user tests what they see
      await saveNotificationConfig({
        telegramEnabled: tgEnabled,
        telegramBotId: tgBotId || telegramBots[0]?.id || '',
        telegramChatId: tgChatId.trim(),
        telegramUsername: tgUsername.trim(),
        viberEnabled,
        viberBotId: viberBotId || viberBots[0]?.id || '',
        viberUserId: viberSubscribers[0]?.subscriberId || '',
        viberSubscribers,
        fcmPushEnabled: fcmEnabled,
      });

      const res = await sendTestNotification(channel);
      const entries = Object.entries(res.results);
      if (entries.length === 0) {
        setChannelNotice({
          tone: 'amber',
          text: 'No enabled notification channels selected to test. Enable a channel and save settings first.',
        });
        return;
      }

      const summary = entries
        .map(([ch, r]) =>
          r.ok
            ? `${ch.toUpperCase()}: Delivered (${r.sentCount || 1})`
            : `${ch.toUpperCase()}: ${r.error || 'Failed'}`
        )
        .join(' · ');

      setChannelNotice({
        tone: res.ok ? 'emerald' : 'amber',
        text: summary,
      });
    } catch (err) {
      setChannelNotice({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Test notification failed.',
      });
    } finally {
      setTestingChannel(null);
    }
  };

  const tgConnected = Boolean(notificationStatus?.telegram.connected);
  const tgBlockedByUser = notificationStatus?.telegram.allowedByAdmin === false;
  const tgPausedGlobal = notificationStatus?.telegram.globalEnabled === false;
  const tgBlockedByAdmin = tgBlockedByUser || tgPausedGlobal;
  const viberConnected = Boolean(notificationStatus?.viber.connected);
  const fcmReady = Boolean(
    notificationStatus?.fcm.serverReady && (notificationStatus?.fcm.registeredDevices || 0) > 0
  );

  return (
    <div className="max-w-5xl space-y-6">
      {/* Existing Audio & Unread Notification Settings Card */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
              Audio & Unread Notification Settings
            </h2>
            <p className="text-xs text-[#9C8B86] mt-0.5 tabular-nums">
              Current unread messages across all bots:{' '}
              <strong className="text-[#FDE68A]">{totalUnread}</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={handleEnableAudio}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer transition ${
              audioUnlocked
                ? 'border border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                : 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white hover:brightness-110'
            }`}
          >
            <Volume2 className="w-4 h-4" />
            {audioUnlocked ? 'Audio Engine Unlocked' : 'Enable Sound'}
          </button>
        </div>

        {!audioUnlocked && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Modern browsers restrict autoplay until you interact with the page. Click{' '}
              <strong>Enable Sound</strong> above to guarantee loud audio alerts when new customer
              messages arrive.
            </span>
          </div>
        )}

        {savedNotice && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedNotice}</span>
          </div>
        )}

        {/* Master Enable & Volume */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              {settings.soundEnabled ? (
                <Volume2 className="w-5 h-5 text-[#FDE68A]" />
              ) : (
                <VolumeX className="w-5 h-5 text-[#9C8B86]" />
              )}
              <div>
                <p className="text-sm font-medium text-[#FAF7F2]">Sound Alerts</p>
                <p className="text-xs text-[#9C8B86]">Play loud alert on incoming messages</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => saveSettings({ soundEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#D4AF37] cursor-pointer"
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#FAF7F2]">Master Volume</span>
              <span className="font-mono text-[#FDE68A] tabular-nums">{settings.volume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.volume}
              onChange={(e) => saveSettings({ volume: Number(e.target.value) })}
              className="w-full accent-[#D4AF37] cursor-pointer"
            />
          </div>
        </div>

        {/* Platform-Specific Sounds */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="rounded-xl border border-[#D4AF37]/25 bg-[#0B0608] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                Viber Notification Sound
              </h3>
              <button
                type="button"
                onClick={() => handleTestSound('viber')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-2.5 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Test
              </button>
            </div>
            <select
              value={settings.viberTone}
              onChange={(e) => saveSettings({ viberTone: e.target.value as ViberTone })}
              className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white"
            >
              <option value="royal_chime">Royal Chime (Bright Ascending Triad)</option>
              <option value="crimson_bell">Crimson Bell (Resonant Double Bell)</option>
              <option value="crystal_ping">Crystal Ping (High Octave Alert)</option>
            </select>
          </div>

          <div className="rounded-xl border border-[#D4AF37]/25 bg-[#0B0608] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                Telegram Notification Sound
              </h3>
              <button
                type="button"
                onClick={() => handleTestSound('telegram')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-2.5 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Test
              </button>
            </div>
            <select
              value={settings.telegramTone}
              onChange={(e) => saveSettings({ telegramTone: e.target.value as TelegramTone })}
              className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white"
            >
              <option value="gold_pulse">Gold Pulse (Crisp Dual-Tone Arpeggio)</option>
              <option value="velvet_chord">Velvet Chord (Rich 3-Note Alert)</option>
              <option value="sharp_alert">Sharp Alert (Urgent Triple Signal)</option>
            </select>
          </div>

          <div className="rounded-xl border border-[#1877F2]/35 bg-[#0B0608] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                Facebook Messenger Sound
              </h3>
              <button
                type="button"
                onClick={() => handleTestSound('facebook')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1877F2]/50 px-2.5 py-1.5 text-xs font-medium text-[#93C5FD] hover:bg-white/5 cursor-pointer shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Test
              </button>
            </div>
            <select
              value={settings.facebookTone || 'messenger_pop'}
              onChange={(e) => saveSettings({ facebookTone: e.target.value as FacebookTone })}
              className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white"
            >
              <option value="messenger_pop">Messenger Pop (Crisp Dual Pop)</option>
              <option value="royal_duo">Royal Duo (Warm Two-Note Signal)</option>
              <option value="amber_chime">Amber Chime (Bright Three-Note Triad)</option>
            </select>
          </div>
        </div>

        {/* Browser Desktop Notifications */}
        <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Bell className="w-5 h-5 text-[#D4AF37]" />
            <div>
              <p className="text-sm font-medium text-[#FAF7F2]">Browser Desktop Notifications</p>
              <p className="text-xs text-[#9C8B86]">
                Permission: <span className="font-mono text-[#C7B7B2]">{browserPerm}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleBrowserNotify}
            className="rounded-lg border border-[#D4AF37]/40 px-4 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer"
          >
            {settings.browserNotificationsEnabled
              ? 'Disable Browser Alerts'
              : 'Enable Browser Alerts'}
          </button>
        </div>
      </div>

      {/* Real-Time Background Notifications & Android Push (FCM) */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
              Real-Time Background &amp; Mobile Notifications
            </h2>
            <p className="text-xs text-[#9C8B86] mt-0.5 leading-relaxed">
              Receive instant alerts on Telegram, Viber, and Android lock screens whenever real
              customers message any connected bot — even when the website tab is closed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshStatus}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs font-medium text-[#C7B7B2] hover:text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh Status</span>
            </button>

            <button
              type="button"
              onClick={() => handleSendTest('all')}
              disabled={testingChannel !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-3.5 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{testingChannel === 'all' ? 'Testing...' : 'Test Notification'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveRealTimeSettings}
              disabled={savingConfig}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </div>

        {/* Live Connection Status Overview */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#FAF7F2]">Telegram Status</span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  tgBlockedByAdmin
                    ? 'text-rose-400'
                    : tgConnected
                    ? 'text-emerald-400'
                    : notificationStatus?.telegram.enabled
                    ? 'text-amber-300'
                    : 'text-[#9C8B86]'
                }`}
              >
                {tgPausedGlobal
                  ? 'Paused Globally'
                  : tgBlockedByUser
                  ? 'Disabled by Admin'
                  : tgConnected
                  ? 'Connected'
                  : notificationStatus?.telegram.enabled
                  ? 'Needs Setup'
                  : 'Off'}
              </span>
            </div>
            <p className="text-[11px] text-[#9C8B86] leading-relaxed">
              {notificationStatus?.telegram.detail ||
                'Link your personal Telegram account to receive customer message alerts.'}
            </p>
            {(notificationStatus?.telegram.sentCount || 0) > 0 && (
              <p className="text-[10px] font-mono text-[#7D6C67] tabular-nums">
                Delivered: {notificationStatus?.telegram.sentCount}
                {notificationStatus?.telegram.lastSentAt
                  ? ` · Last: ${new Date(notificationStatus.telegram.lastSentAt).toLocaleString()}`
                  : ''}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#FAF7F2]">Viber Status</span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  viberConnected
                    ? 'text-emerald-400'
                    : notificationStatus?.viber.enabled
                    ? 'text-amber-300'
                    : 'text-[#9C8B86]'
                }`}
              >
                {viberConnected
                  ? `Connected (${notificationStatus?.viber.subscriberCount || 0})`
                  : notificationStatus?.viber.enabled
                  ? 'Needs Subscriber'
                  : 'Off'}
              </span>
            </div>
            <p className="text-[11px] text-[#9C8B86] leading-relaxed">
              {notificationStatus?.viber.detail ||
                'Select or link an authorized Viber subscriber to receive alerts.'}
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#FAF7F2]">Android Push (FCM)</span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  fcmReady
                    ? 'text-emerald-400'
                    : notificationStatus?.fcm.enabled
                    ? 'text-amber-300'
                    : 'text-[#9C8B86]'
                }`}
              >
                {fcmReady
                  ? `Ready (${notificationStatus?.fcm.registeredDevices || 0} device)`
                  : notificationStatus?.fcm.enabled
                  ? 'Setup Required'
                  : 'Off'}
              </span>
            </div>
            <p className="text-[11px] text-[#9C8B86] leading-relaxed">
              {notificationStatus?.fcm.detail ||
                'Register Android or desktop browsers for background & lock-screen push alerts.'}
            </p>
          </div>
        </div>

        {channelNotice && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
              channelNotice.tone === 'emerald'
                ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
                : channelNotice.tone === 'amber'
                ? 'border-amber-500/40 bg-amber-950/35 text-amber-200'
                : 'border-rose-500/40 bg-rose-950/35 text-rose-200'
            }`}
          >
            {channelNotice.tone === 'emerald' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{channelNotice.text}</span>
          </div>
        )}

        {/* Active One-Time Link Code Box */}
        {linkCodeBox && (
          <div className="rounded-xl border border-[#D4AF37]/45 bg-[#1B0D12] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#FDE68A]">
                  {linkCodeBox.channel === 'telegram' ? 'Telegram' : 'Viber'} Personal Link Code (
                  {linkCodeBox.botName})
                </p>
                <p className="text-[11px] text-[#C7B7B2] mt-0.5">
                  {linkCodeBox.channel === 'telegram'
                    ? 'Open your Telegram bot and press Start or send the command below from your personal Telegram account.'
                    : 'Send this exact message from your personal Viber account to your connected Viber bot.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleRefreshStatus}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Check Connection</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-[200px] rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs font-mono text-[#FDE68A]">
                {linkCodeBox.commandText}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(linkCodeBox.commandText);
                  setCopiedLinkCmd(true);
                  setTimeout(() => setCopiedLinkCmd(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white hover:border-[#D4AF37]/50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedLinkCmd ? 'Copied' : 'Copy'}</span>
              </button>
              {linkCodeBox.deepLinkUrl && (
                <a
                  href={linkCodeBox.deepLinkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Bot</span>
                </a>
              )}
            </div>
          </div>
        )}

        {/* 1. Telegram Notification Config */}
        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#0B0608] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#1B0D12] border border-[#D4AF37]/30 flex items-center justify-center">
                <Send className="w-4 h-4 text-[#FDE68A]" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                  Telegram Owner Notification
                </h3>
                <p className="text-xs text-[#9C8B86]">
                  Sends customer name, message preview, bot name, time &amp; direct chat link to
                  your personal Telegram. Supports all Telegram bots.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => handleSendTest('telegram')}
                disabled={testingChannel !== null || tgBlockedByAdmin}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{testingChannel === 'telegram' ? 'Sending...' : 'Test Telegram'}</span>
              </button>
              <label
                className={`inline-flex items-center gap-2 text-xs font-medium text-[#FAF7F2] ${
                  tgBlockedByAdmin ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  checked={tgBlockedByAdmin ? false : tgEnabled}
                  disabled={tgBlockedByAdmin}
                  onChange={(e) => setTgEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#D4AF37] cursor-pointer disabled:cursor-not-allowed"
                />
                <span>{tgBlockedByAdmin ? 'LOCKED' : tgEnabled ? 'ON' : 'OFF'}</span>
              </label>
            </div>
          </div>

          {tgBlockedByAdmin && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>
                {tgPausedGlobal
                  ? 'Telegram Owner Notification feature is currently paused globally by the Administrator (Admin မှ တစ်ကမ္ဘာလုံးအတွက် ခေတ္တပိတ်ထားပါသည်)။'
                  : 'Telegram Owner Notification access for your account has been disabled by the Administrator (သင့်အကောင့်အတွက် Admin မှ ပိတ်ထားပါသည်)။'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs text-[#C7B7B2]">Delivery Telegram Bot</label>
              <select
                value={tgBotId}
                disabled={tgBlockedByAdmin}
                onChange={(e) => setTgBotId(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none disabled:opacity-50"
              >
                {telegramBots.length === 0 ? (
                  <option value="">No Telegram bots connected yet</option>
                ) : (
                  telegramBots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} {b.botUsername ? `(@${b.botUsername})` : ''} · {b.status}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs text-[#C7B7B2]">
                  Personal Telegram Chat ID {tgUsername ? `(${tgUsername})` : ''}
                </label>
                {telegramBots.length > 0 && (
                  <button
                    type="button"
                    disabled={tgBlockedByAdmin}
                    onClick={() => handleGenerateLinkCode('telegram')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#FDE68A] hover:underline cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>Link My Telegram</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                value={tgChatId}
                disabled={tgBlockedByAdmin}
                onChange={(e) => setTgChatId(e.target.value)}
                placeholder="e.g. 5123456789 (or click Link My Telegram)"
                className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white font-mono placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {/* 2. Viber Notification Config */}
        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#0B0608] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#1B0D12] border border-[#D4AF37]/30 flex items-center justify-center">
                <Wifi className="w-4 h-4 text-[#FDE68A]" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                  Viber Owner &amp; Authorized Subscriber Notification
                </h3>
                <p className="text-xs text-[#9C8B86]">
                  Sends incoming customer message alerts to your personal Viber or multiple
                  authorized staff subscribers across connected Viber bots.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => handleSendTest('viber')}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{testingChannel === 'viber' ? 'Sending...' : 'Test Viber'}</span>
              </button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#FAF7F2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={viberEnabled}
                  onChange={(e) => setViberEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#D4AF37] cursor-pointer"
                />
                <span>{viberEnabled ? 'ON' : 'OFF'}</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs text-[#C7B7B2]">Viber Bot Channel</label>
                {viberBots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleGenerateLinkCode('viber')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#FDE68A] hover:underline cursor-pointer"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>Link My Viber</span>
                  </button>
                )}
              </div>
              <select
                value={viberBotId}
                onChange={(e) => setViberBotId(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
              >
                {viberBots.length === 0 ? (
                  <option value="">No Viber bots connected yet</option>
                ) : (
                  viberBots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} · {b.status}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-[#C7B7B2]">Viber Subscriber ID</label>
              <input
                type="text"
                value={manualViberId}
                onChange={(e) => setManualViberId(e.target.value)}
                placeholder="Viber user ID (or click Link My Viber)"
                className="w-full rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white font-mono placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualViberLabel}
                onChange={(e) => setManualViberLabel(e.target.value)}
                placeholder="Label (e.g. Owner)"
                className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  handleAddViberSubscriber(viberBotId, manualViberId, manualViberLabel)
                }
                className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/40 bg-[#140A0D] px-3 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Authorized Viber Subscribers */}
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-[#9C8B86]">
              Authorized Viber Alert Recipients ({viberSubscribers.length})
            </p>
            {viberSubscribers.length === 0 ? (
              <p className="text-xs text-[#7D6C67]">
                No authorized Viber subscribers added yet. Click &quot;Link My Viber&quot; above
                or select a discovered subscriber below.
              </p>
            ) : (
              <div className="space-y-1.5">
                {viberSubscribers.map((sub) => {
                  const botObj = viberBots.find((b) => b.id === sub.botId);
                  return (
                    <div
                      key={`${sub.botId}_${sub.subscriberId}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-[#FAF7F2]">
                          {sub.label || 'Authorized Subscriber'}
                        </span>
                        <span className="text-[#9C8B86] mx-2">·</span>
                        <span className="text-[#FDE68A]">{botObj?.name || sub.botId}</span>
                        <span className="text-[#7D6C67] font-mono text-[11px] ml-2">
                          ({sub.subscriberId})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleRemoveViberSubscriber(sub.botId, sub.subscriberId)
                        }
                        aria-label="Remove Viber subscriber"
                        className="text-rose-300 hover:text-rose-200 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Real Discovered Viber Subscribers from Webhook Events */}
          {knownViberSubscribers.length > 0 && (
            <div className="pt-2 border-t border-white/10 space-y-2">
              <p className="text-[11px] font-medium text-[#9C8B86]">
                Recently Seen Real Viber Subscribers (click to authorize for alerts)
              </p>
              <div className="flex flex-wrap gap-2">
                {knownViberSubscribers.map((k) => {
                  const alreadyAdded = viberSubscribers.some(
                    (s) => s.botId === k.botId && s.subscriberId === k.subscriberId
                  );
                  const botObj = viberBots.find((b) => b.id === k.botId);
                  return (
                    <button
                      key={`${k.botId}_${k.subscriberId}`}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() =>
                        handleAddViberSubscriber(k.botId, k.subscriberId, k.name)
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                        alreadyAdded
                          ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300 cursor-default'
                          : 'border-white/15 bg-[#140A0D] text-[#E5D5CF] hover:border-[#D4AF37]/50 cursor-pointer'
                      }`}
                    >
                      <span>{k.name || k.subscriberId}</span>
                      <span className="text-[#9C8B86]">
                        ({botObj?.name || k.botId})
                      </span>
                      {alreadyAdded ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Plus className="w-3 h-3 text-[#D4AF37]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 3. Android Push Notification (Firebase Cloud Messaging) */}
        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#0B0608] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#1B0D12] border border-[#D4AF37]/30 flex items-center justify-center">
                <Smartphone className="w-4 h-4 text-[#FDE68A]" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FAF7F2]">
                  Android Push Notification (Firebase Cloud Messaging)
                </h3>
                <p className="text-xs text-[#9C8B86]">
                  Delivers background push notifications when the app is closed or screen is locked.
                  Clicking opens the exact customer chat. Supports multiple devices.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => handleSendTest('fcm')}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{testingChannel === 'fcm' ? 'Sending...' : 'Test Android Push'}</span>
              </button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#FAF7F2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={fcmEnabled}
                  onChange={(e) => setFcmEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#D4AF37] cursor-pointer"
                />
                <span>{fcmEnabled ? 'ON' : 'OFF'}</span>
              </label>
            </div>
          </div>

          {/* Readiness & Setup Details */}
          {(!fcmSupport?.vapidConfigured || !notificationStatus?.fcm.serverReady) && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-200 space-y-1">
              <p className="font-semibold text-[#FDE68A]">FCM Configuration Check</p>
              {!fcmSupport?.vapidConfigured && (
                <p>
                  • Client Push Key missing: Set <code className="font-mono">VITE_FIREBASE_VAPID_KEY</code>{' '}
                  in your environment variables (Firebase Console → Project Settings → Cloud
                  Messaging → Web Push certificates).
                </p>
              )}
              {notificationStatus && !notificationStatus.fcm.serverReady && (
                <p>• Server Sender: {notificationStatus.fcm.detail}</p>
              )}
              {fcmSupport && !fcmSupport.supported && fcmSupport.reason && (
                <p>• Browser Support: {fcmSupport.reason}</p>
              )}
            </div>
          )}

          {/* Register Current Device */}
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder="Device Name (e.g. Samsung S24 / Work Chrome)"
              className="flex-1 min-w-[200px] rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs text-white placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleRegisterThisDeviceFcm}
              disabled={fcmRegistering}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-50"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>
                {fcmRegistering ? 'Registering...' : 'Enable Push on This Device'}
              </span>
            </button>
          </div>

          {/* Registered Devices List */}
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-[#9C8B86] tabular-nums">
              Registered Devices ({fcmDevices.length})
            </p>
            {fcmDevices.length === 0 ? (
              <p className="text-xs text-[#7D6C67]">
                No devices registered yet. Open ForeverBot on your Android phone (or Chrome) and
                click &quot;Enable Push on This Device&quot;.
              </p>
            ) : (
              <div className="space-y-1.5">
                {fcmDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#140A0D] px-3.5 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-medium text-[#FAF7F2]">
                        {dev.deviceLabel}{' '}
                        <span className="text-[11px] text-[#9C8B86] uppercase ml-1">
                          ({dev.platform})
                        </span>
                      </p>
                      <p className="text-[11px] font-mono text-[#7D6C67] truncate">
                        Token: {dev.tokenMasked} · Last active:{' '}
                        {new Date(dev.lastActiveAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDevice(dev.id)}
                      aria-label="Remove registered device"
                      className="text-rose-300 hover:text-rose-200 p-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

