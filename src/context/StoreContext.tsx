import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  authFetch,
  checkApiHealth,
  parseApiJson,
  prepareImageForAssetUpload,
  resetClientSessionId,
  resolveApiUrl,
  resolveWsUrl,
} from '../lib/apiClient';
import { audioNotifier } from '../lib/audioNotifier';
import { registerBrowserFcmToken, subscribeForegroundFcmMessages } from '../lib/fcmClient';
import {
  addDaysIso,
  DEFAULT_MAINTENANCE_CONFIG,
  DEFAULT_MAX_BOTS,
  DEFAULT_MAX_FACEBOOK_PAGES,
  DEFAULT_MAX_TELEGRAM_BOTS,
  DEFAULT_MAX_VIBER_BOTS,
  DEFAULT_PRICING_CONFIG,
  emailToInviteId,
  evaluateSubscription,
  normalizeMaxBots,
  normalizePlatformBots,
  parsePriceAmount,
  SUPER_ADMIN_EMAIL,
  type SubscriptionEvaluation,
} from '../lib/subscription';
import type {
  AdminAuditLogRecord,
  AdminContactRecord,
  AdminTechnicalBotView,
  AdminTelegramNotificationOverview,
  AppSettingsRecord,
  BankAccountRecord,
  BotRecord,
  BotTechnicalHealthReport,
  BroadcastRecord,
  CustomerRecord,
  ErrorLogRecord,
  FacebookConnectionStatus,
  FcmDeviceRecord,
  FlowRecord,
  KnownViberSubscriberRecord,
  MaintenanceConfigRecord,
  MediaAssetPurpose,
  MessageRecord,
  NotificationChannelStatus,
  OwnerNotificationConfig,
  PaymentRequestRecord,
  Platform,
  PreassignedUserRecord,
  PricingConfigRecord,
  SavedNoteContentType,
  SavedNotePlatform,
  SavedNoteRecord,
  SecurityEventRecord,
  UserProfileRecord,
  UserRole,
  UserSessionRecord,
} from '../types';

interface PendingSyncEvent {
  id: string;
  type: 'incoming_message' | 'outgoing_message' | 'customer_upsert' | 'error_log' | 'flow_executed';
  payload: Record<string, unknown>;
  createdAtIso: string;
}

export interface ToastAlertItem {
  id: string;
  title: string;
  message: string;
  tone: 'gold' | 'emerald' | 'crimson';
  createdAtIso: string;
}

interface StoreContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  workspaceUid: string;
  userProfile: UserProfileRecord | null;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  subscriptionStatus: SubscriptionEvaluation;
  pricingConfig: PricingConfigRecord;
  maintenanceConfig: MaintenanceConfigRecord;
  allUsers: UserProfileRecord[];
  preassignedUsers: PreassignedUserRecord[];
  bankAccounts: BankAccountRecord[];
  paymentRequests: PaymentRequestRecord[];
  adminContacts: AdminContactRecord[];
  adminTechnicalBots: AdminTechnicalBotView[];
  securityEvents: SecurityEventRecord[];
  userSessions: UserSessionRecord[];
  adminAuditLogs: AdminAuditLogRecord[];
  toastAlerts: ToastAlertItem[];
  sessionRevokedNotice: string;
  clearSessionRevokedNotice: () => void;
  unverifiedEmail: string;
  clearUnverifiedEmail: () => void;
  dismissToastAlert: (id: string) => void;
  bots: BotRecord[];
  customers: CustomerRecord[];
  customerAliasMap: Record<string, string[]>;
  resolveCanonicalCustomerId: (customerId: string) => string;
  messages: MessageRecord[];
  broadcasts: BroadcastRecord[];
  flows: FlowRecord[];
  savedNotes: SavedNoteRecord[];
  settings: AppSettingsRecord;
  errorLogs: ErrorLogRecord[];
  facebookStatus: FacebookConnectionStatus | null;
  facebookStatusLoading: boolean;
  notificationConfig: OwnerNotificationConfig | null;
  fcmDevices: FcmDeviceRecord[];
  notificationStatus: NotificationChannelStatus | null;
  knownViberSubscribers: KnownViberSubscriberRecord[];
  wsConnected: boolean;
  audioUnlocked: boolean;
  apiReachable: boolean | null;
  apiStatusError: string;
  checkApiReachability: () => Promise<boolean>;
  adminTelegramNotifications: AdminTelegramNotificationOverview | null;
  refreshAdminTelegramNotifications: () => Promise<AdminTelegramNotificationOverview | null>;
  setGlobalTelegramNotifyEnabled: (enabled: boolean) => Promise<void>;
  setUserTelegramNotifyAllowed: (uid: string, allowed: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  unlockAudio: () => Promise<boolean>;
  syncMessagesNow: () => Promise<{ processedCount: number; pendingCount: number }>;
  uploadImageAsset: (file: File, purpose: MediaAssetPurpose) => Promise<string>;
  upsertBot: (bot: BotRecord, isNew: boolean) => Promise<void>;
  deleteBot: (botId: string) => Promise<void>;
  refreshFacebookStatus: () => Promise<FacebookConnectionStatus | null>;
  getFacebookOAuthUrl: () => Promise<{ url: string; redirectUri: string }>;
  syncFacebookPages: () => Promise<FacebookConnectionStatus | null>;
  connectFacebookPage: (pageId: string) => Promise<{ bot: BotRecord; webhookSubscribed: boolean; warning?: string }>;
  disconnectFacebookPage: (botId: string) => Promise<BotRecord>;
  reconnectFacebookPage: (botId: string) => Promise<{ bot: BotRecord; webhookSubscribed: boolean; warning?: string }>;
  disconnectFacebookAccount: () => Promise<void>;
  renameCustomer: (customerId: string, displayName: string) => Promise<void>;
  markCustomerRead: (customerId: string) => Promise<void>;
  saveMessage: (msg: MessageRecord) => Promise<void>;
  saveNoteFromMessage: (
    msg: MessageRecord,
    customer?: CustomerRecord | null,
    botName?: string
  ) => Promise<SavedNoteRecord>;
  createSavedNote: (payload: {
    text: string;
    contentType?: SavedNoteContentType;
    mediaUrl?: string;
    fileName?: string;
    mimeType?: string;
    pinned?: boolean;
    customerId?: string;
    customerName?: string;
    platform?: SavedNotePlatform;
    botId?: string;
    botName?: string;
  }) => Promise<SavedNoteRecord>;
  updateSavedNote: (
    noteId: string,
    updates: {
      text: string;
      contentType?: SavedNoteContentType;
      mediaUrl?: string;
      fileName?: string;
      mimeType?: string;
    }
  ) => Promise<void>;
  togglePinSavedNote: (noteId: string, pinned: boolean) => Promise<void>;
  deleteSavedNote: (noteId: string) => Promise<void>;
  refreshNotificationConfig: () => Promise<void>;
  saveNotificationConfig: (
    partial: Partial<OwnerNotificationConfig>
  ) => Promise<{ ok: boolean; status?: NotificationChannelStatus }>;
  generateNotificationLinkCode: (
    channel: 'telegram' | 'viber',
    botId?: string
  ) => Promise<{
    code: string;
    commandText: string;
    deepLinkUrl: string;
    expiresAtIso: string;
    botName: string;
  }>;
  registerFcmDevice: (
    deviceLabel?: string
  ) => Promise<{ ok: boolean; missingVapidKey?: boolean; error?: string }>;
  removeFcmDevice: (deviceId: string) => Promise<void>;
  sendTestNotification: (
    channel: 'telegram' | 'viber' | 'fcm' | 'all'
  ) => Promise<{
    ok: boolean;
    results: Record<string, { ok: boolean; sentCount?: number; error?: string }>;
  }>;
  createBroadcast: (bc: BroadcastRecord) => Promise<void>;
  saveFlow: (flow: FlowRecord, isNew: boolean) => Promise<void>;
  toggleFlowActive: (flowId: string, isActive: boolean) => Promise<void>;
  deleteFlow: (flowId: string) => Promise<void>;
  saveSettings: (partial: Partial<AppSettingsRecord>) => Promise<void>;
  savePricingConfig: (config: PricingConfigRecord) => Promise<void>;
  saveMaintenanceConfig: (config: MaintenanceConfigRecord) => Promise<void>;
  saveBankAccount: (bank: BankAccountRecord, isNew: boolean) => Promise<void>;
  toggleBankAccount: (bankId: string, isActive: boolean) => Promise<void>;
  deleteBankAccount: (bankId: string) => Promise<void>;
  submitPaymentRequest: (payload: {
    accountId: string;
    amount: number;
    bankId?: string;
    bankType: string;
    transactionId: string;
    screenshotUrl: string;
    subscriptionLevelId?: string;
    subscriptionLevel: string;
  }) => Promise<void>;
  reviewPaymentRequest: (
    paymentId: string,
    decision: 'approved' | 'rejected',
    adminNote?: string
  ) => Promise<void>;
  saveAdminContact: (contact: AdminContactRecord, isNew: boolean) => Promise<void>;
  toggleAdminContact: (contactId: string, isActive: boolean) => Promise<void>;
  deleteAdminContact: (contactId: string) => Promise<void>;
  refreshAdminBots: () => Promise<void>;
  runBotHealthCheck: (botId: string) => Promise<BotTechnicalHealthReport>;
  runAllBotsHealthCheck: () => Promise<BotTechnicalHealthReport[]>;
  refreshAdminSecurityData: () => Promise<void>;
  revokeUserSession: (sessionId: string, targetUid?: string) => Promise<void>;
  updateUserSubscription: (
    targetUid: string,
    updates: {
      expiresAt?: string;
      isLifetime?: boolean;
      maxBots?: number;
      maxViberBots?: number;
      maxTelegramBots?: number;
      maxFacebookPages?: number;
      planName?: string;
      planStartDate?: string;
      role?: UserRole;
      note?: string;
    }
  ) => Promise<void>;
  preassignUserByEmail: (payload: {
    email: string;
    planName: string;
    durationDays: number;
    expiresAt: string;
    isLifetime: boolean;
    maxBots?: number;
    maxViberBots?: number;
    maxTelegramBots?: number;
    maxFacebookPages?: number;
    note?: string;
  }) => Promise<void>;
  deletePreassignedUser: (inviteId: string) => Promise<void>;
  logError: (
    source: ErrorLogRecord['source'],
    message: string,
    details?: string,
    botId?: string,
    severity?: ErrorLogRecord['severity']
  ) => Promise<void>;
  clearErrorLog: (logId: string) => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettingsRecord = {
  id: 'settings_default',
  ownerUid: '',
  soundEnabled: true,
  volume: 90,
  viberTone: 'royal_chime',
  telegramTone: 'gold_pulse',
  facebookTone: 'messenger_pop',
  browserNotificationsEnabled: false,
  platformName: 'FOREVER BOT',
  defaultWebhookBaseUrl: typeof window !== 'undefined' ? window.location.origin : '',
  broadcastRateLimitMs: 180,
  broadcastRequireConfirm: true,
};

const StoreContext = createContext<StoreContextValue | null>(null);

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);

  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [pricingConfig, setPricingConfig] = useState<PricingConfigRecord>(DEFAULT_PRICING_CONFIG);
  const [maintenanceConfig, setMaintenanceConfig] = useState<MaintenanceConfigRecord>(
    DEFAULT_MAINTENANCE_CONFIG
  );
  const [allUsers, setAllUsers] = useState<UserProfileRecord[]>([]);
  const [preassignedUsers, setPreassignedUsers] = useState<PreassignedUserRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccountRecord[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRecord[]>([]);
  const [adminContacts, setAdminContacts] = useState<AdminContactRecord[]>([]);
  const [adminTechnicalBots, setAdminTechnicalBots] = useState<AdminTechnicalBotView[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventRecord[]>([]);
  const [userSessions, setUserSessions] = useState<UserSessionRecord[]>([]);
  const [adminAuditLogs, setAdminAuditLogs] = useState<AdminAuditLogRecord[]>([]);
  const [toastAlerts, setToastAlerts] = useState<ToastAlertItem[]>([]);
  const [sessionRevokedNotice, setSessionRevokedNotice] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState('');

  const [bots, setBots] = useState<BotRecord[]>([]);
  const [rawCustomers, setRawCustomers] = useState<CustomerRecord[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [broadcasts, setBroadcasts] = useState<BroadcastRecord[]>([]);
  const [flows, setFlows] = useState<FlowRecord[]>([]);
  const [savedNotes, setSavedNotes] = useState<SavedNoteRecord[]>([]);
  const [settings, setSettings] = useState<AppSettingsRecord>(DEFAULT_SETTINGS);
  const [errorLogs, setErrorLogs] = useState<ErrorLogRecord[]>([]);
  const [facebookStatus, setFacebookStatus] = useState<FacebookConnectionStatus | null>(null);
  const [facebookStatusLoading, setFacebookStatusLoading] = useState(false);
  const [notificationConfig, setNotificationConfig] = useState<OwnerNotificationConfig | null>(null);
  const [fcmDevices, setFcmDevices] = useState<FcmDeviceRecord[]>([]);
  const [notificationStatus, setNotificationStatus] = useState<NotificationChannelStatus | null>(null);
  const [knownViberSubscribers, setKnownViberSubscribers] = useState<KnownViberSubscriberRecord[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [apiReachable, setApiReachable] = useState<boolean | null>(null);
  const [apiStatusError, setApiStatusError] = useState('');
  const [adminTelegramNotifications, setAdminTelegramNotifications] =
    useState<AdminTelegramNotificationOverview | null>(null);

  const { customers, customerAliasMap, rawToCanonicalMap } = useMemo(() => {
    const botsByPlatform = new Map<Platform, BotRecord[]>();
    const activeBotById = new Map<string, BotRecord>();
    for (const b of bots) {
      activeBotById.set(b.id, b);
      const list = botsByPlatform.get(b.platform) || [];
      list.push(b);
      botsByPlatform.set(b.platform, list);
    }

    const primaryBotForPlatform = (plat: Platform): BotRecord | undefined => {
      const list = botsByPlatform.get(plat) || [];
      return list.find((b) => b.status === 'connected') || list[0];
    };

    const userGroups = new Map<string, CustomerRecord[]>();
    for (const c of rawCustomers) {
      const gk = `${c.platform}:${c.platformUserId}`;
      const arr = userGroups.get(gk) || [];
      arr.push(c);
      userGroups.set(gk, arr);
    }

    const canonicalList: CustomerRecord[] = [];
    const aliasMap: Record<string, string[]> = {};
    const reverseMap: Record<string, string> = {};

    for (const group of userGroups.values()) {
      const plat = group[0].platform;
      const platformBots = botsByPlatform.get(plat) || [];
      const fallbackBot = primaryBotForPlatform(plat);

      const buckets = new Map<string, { targetBot?: BotRecord; docs: CustomerRecord[] }>();
      for (const c of group) {
        const matchedBot = activeBotById.get(c.botId);
        let bucketKey: string;
        let targetBot: BotRecord | undefined;
        if (matchedBot) {
          const canonBotKey = matchedBot.botPlatformId || matchedBot.id;
          bucketKey = `active:${canonBotKey}`;
          targetBot =
            platformBots.find(
              (b) => (b.botPlatformId || b.id) === canonBotKey && b.status === 'connected'
            ) || matchedBot;
        } else if (fallbackBot) {
          const canonBotKey = fallbackBot.botPlatformId || fallbackBot.id;
          bucketKey = `active:${canonBotKey}`;
          targetBot = fallbackBot;
        } else {
          bucketKey = 'orphaned:single';
          targetBot = undefined;
        }
        const entry = buckets.get(bucketKey) || { targetBot, docs: [] };
        if (!entry.targetBot && targetBot) entry.targetBot = targetBot;
        entry.docs.push(c);
        buckets.set(bucketKey, entry);
      }

      for (const bucket of buckets.values()) {
        const docs = [...bucket.docs].sort((a, b) => {
          const aActive = bucket.targetBot && a.botId === bucket.targetBot.id ? 1 : 0;
          const bActive = bucket.targetBot && b.botId === bucket.targetBot.id ? 1 : 0;
          if (aActive !== bActive) return bActive - aActive;
          return (b.lastMessageAt || b.firstContactAt || '').localeCompare(
            a.lastMessageAt || a.firstContactAt || ''
          );
        });

        const primary = docs[0];
        let latestMsgDoc = primary;
        let earliestContact = primary.firstContactAt || '';
        let latestIncoming = primary.lastIncomingAt || '';
        let bestAvatar = primary.avatarUrl || '';
        let bestUsername = primary.username || '';
        let bestPlatformName = primary.platformName || '';
        let customDisplayName =
          primary.displayName && primary.displayName !== primary.platformName
            ? primary.displayName
            : '';
        let totalUnread = 0;

        for (const d of docs) {
          totalUnread += Math.max(0, Number(d.unreadCount || 0));
          if ((d.lastMessageAt || '') > (latestMsgDoc.lastMessageAt || '')) {
            latestMsgDoc = d;
          }
          if (d.firstContactAt && (!earliestContact || d.firstContactAt < earliestContact)) {
            earliestContact = d.firstContactAt;
          }
          if (d.lastIncomingAt && (!latestIncoming || d.lastIncomingAt > latestIncoming)) {
            latestIncoming = d.lastIncomingAt;
          }
          if (!bestAvatar && d.avatarUrl) bestAvatar = d.avatarUrl;
          if (!bestUsername && d.username) bestUsername = d.username;
          if (!bestPlatformName && d.platformName) bestPlatformName = d.platformName;
          if (!customDisplayName && d.displayName && d.displayName !== d.platformName) {
            customDisplayName = d.displayName;
          }
        }

        const canonical: CustomerRecord = {
          ...primary,
          botId: bucket.targetBot ? bucket.targetBot.id : primary.botId,
          platformName: bestPlatformName || primary.displayName,
          displayName: customDisplayName || bestPlatformName || primary.displayName,
          avatarUrl: bestAvatar,
          username: bestUsername,
          isSubscribed: docs.some((d) => d.isSubscribed),
          lastMessageText: latestMsgDoc.lastMessageText || primary.lastMessageText,
          lastMessageAt: latestMsgDoc.lastMessageAt || primary.lastMessageAt,
          lastIncomingAt: latestIncoming || undefined,
          firstContactAt: earliestContact || primary.firstContactAt,
          unreadCount: totalUnread,
        };

        const ids = docs.map((d) => d.id);
        aliasMap[canonical.id] = ids;
        for (const rawId of ids) {
          reverseMap[rawId] = canonical.id;
        }
        canonicalList.push(canonical);
      }
    }

    canonicalList.sort((a, b) =>
      (b.lastMessageAt || b.firstContactAt || '').localeCompare(
        a.lastMessageAt || a.firstContactAt || ''
      )
    );

    return {
      customers: canonicalList,
      customerAliasMap: aliasMap,
      rawToCanonicalMap: reverseMap,
    };
  }, [bots, rawCustomers]);

  const workspaceUid = user?.uid || '';
  const isSuperAdmin = user?.email?.toLowerCase() === SUPER_ADMIN_EMAIL;
  const isAdmin =
    isSuperAdmin ||
    hasAdminDoc ||
    userProfile?.role === 'super_admin' ||
    userProfile?.role === 'admin';

  const subscriptionStatus = useMemo(
    () => evaluateSubscription(userProfile, user?.email),
    [userProfile, user?.email]
  );

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const customersRef = useRef(customers);
  customersRef.current = customers;
  const rawCustomersRef = useRef(rawCustomers);
  rawCustomersRef.current = rawCustomers;
  const customerAliasMapRef = useRef(customerAliasMap);
  customerAliasMapRef.current = customerAliasMap;
  const rawToCanonicalMapRef = useRef(rawToCanonicalMap);
  rawToCanonicalMapRef.current = rawToCanonicalMap;
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const flowsRef = useRef(flows);
  flowsRef.current = flows;
  const pricingRef = useRef(pricingConfig);
  pricingRef.current = pricingConfig;
  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;
  const workspaceUidRef = useRef(workspaceUid);
  workspaceUidRef.current = workspaceUid;
  const [botsLoaded, setBotsLoaded] = useState(false);
  const botsLoadedRef = useRef(false);
  const initialMessagesLoadedRef = useRef(false);
  const initialPaymentsLoadedRef = useRef(false);
  const prevPaymentStatusMapRef = useRef<Map<string, string>>(new Map());
  const soundedMessageIdsRef = useRef<Set<string>>(new Set());
  const telegramOffsetsRef = useRef<Record<string, number>>({});
  const isAdminRef = useRef(isAdmin);
  isAdminRef.current = isAdmin;

  const pushToast = useCallback((alert: Omit<ToastAlertItem, 'id' | 'createdAtIso'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToastAlerts((prev) => [
      { ...alert, id, createdAtIso: new Date().toISOString() },
      ...prev.slice(0, 4),
    ]);
    setTimeout(() => {
      setToastAlerts((prev) => prev.filter((t) => t.id !== id));
    }, 6500);
  }, []);

  const dismissToastAlert = useCallback((id: string) => {
    setToastAlerts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearSessionRevokedNotice = useCallback(() => {
    setSessionRevokedNotice('');
  }, []);

  const clearUnverifiedEmail = useCallback(() => {
    setUnverifiedEmail('');
  }, []);

  const resolveCanonicalCustomerId = useCallback(
    (customerId: string) => rawToCanonicalMap[customerId] || customerId,
    [rawToCanonicalMap]
  );

  const unlockAudio = useCallback(async () => {
    const ok = await audioNotifier.unlockAudio();
    setAudioUnlocked(ok);
    return ok;
  }, []);

  const signOut = useCallback(async () => {
    resetClientSessionId();
    await firebaseSignOut(auth);
  }, []);

  const postAdminAudit = useCallback(
    async (
      action: string,
      targetType: AdminAuditLogRecord['targetType'],
      summary: string,
      targetId?: string
    ) => {
      await authFetch('/api/admin/audit', {
        method: 'POST',
        body: JSON.stringify({ action, targetType, targetId, summary }),
      }).catch(() => {});
    },
    []
  );

  // Auto-unlock Web Audio on first user interaction anywhere in app
  useEffect(() => {
    const handlePointer = () => {
      if (!audioNotifier.isUnlocked()) {
        audioNotifier.unlockAudio().then((ok) => {
          if (ok) setAudioUnlocked(true);
        });
      }
    };
    window.addEventListener('pointerdown', handlePointer, { passive: true });
    return () => window.removeEventListener('pointerdown', handlePointer);
  }, []);

  // Listen for session revocation or server maintenance enforcement events from apiClient
  useEffect(() => {
    const handleRevoked = (e: Event) => {
      const detail = (e as CustomEvent<{ message?: string }>).detail;
      setSessionRevokedNotice(
        detail?.message || 'Your session was terminated by an Administrator. Please sign in again.'
      );
      resetClientSessionId();
      firebaseSignOut(auth).catch(() => {});
    };

    const handleMaintenance = () => {
      fetch(resolveApiUrl('/api/public/maintenance'))
        .then((r) => r.json())
        .then((data: { ok?: boolean; maintenance?: MaintenanceConfigRecord }) => {
          if (data?.maintenance) {
            setMaintenanceConfig({
              ...DEFAULT_MAINTENANCE_CONFIG,
              ...data.maintenance,
            });
          }
        })
        .catch(() => {});
    };

    window.addEventListener('foreverbot:session-revoked', handleRevoked);
    window.addEventListener('foreverbot:maintenance', handleMaintenance);
    return () => {
      window.removeEventListener('foreverbot:session-revoked', handleRevoked);
      window.removeEventListener('foreverbot:maintenance', handleMaintenance);
    };
  }, []);

  // Auth listener (strictly blocks unverified email accounts from opening workspace)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u && !u.emailVerified) {
        const pendingEmail = u.email || '';
        setUnverifiedEmail(pendingEmail);
        setUser(null);
        setAuthReady(true);
        setUserProfile(null);
        setHasAdminDoc(false);
        setProfileReady(true);
        firebaseSignOut(auth).catch(() => {});
        return;
      }

      setUser(u);
      setAuthReady(true);
      if (!u) {
        setUserProfile(null);
        setHasAdminDoc(false);
        setProfileReady(true);
        setAllUsers([]);
        setPreassignedUsers([]);
        setBankAccounts([]);
        setPaymentRequests([]);
        setAdminTechnicalBots([]);
        setSecurityEvents([]);
        setUserSessions([]);
        setAdminAuditLogs([]);
        setBots([]);
        setBotsLoaded(false);
        botsLoadedRef.current = false;
        setRawCustomers([]);
        setMessages([]);
        setBroadcasts([]);
        setFlows([]);
        setSavedNotes([]);
        setErrorLogs([]);
        setFacebookStatus(null);
        setNotificationConfig(null);
        setFcmDevices([]);
        setNotificationStatus(null);
        setKnownViberSubscribers([]);
        setAdminTelegramNotifications(null);
        initialMessagesLoadedRef.current = false;
        initialPaymentsLoadedRef.current = false;
        prevPaymentStatusMapRef.current.clear();
      } else {
        setUnverifiedEmail('');
        setSessionRevokedNotice('');
        setProfileReady(false);
      }
    });
    return () => unsub();
  }, []);

  // Publicly readable Pricing, Maintenance Config & Active Contacts
  useEffect(() => {
    const unsubPricing = onSnapshot(
      doc(db, 'platform_config', 'pricing'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as PricingConfigRecord;
          setPricingConfig({
            ...DEFAULT_PRICING_CONFIG,
            ...data,
            plans: Array.isArray(data.plans) ? data.plans : DEFAULT_PRICING_CONFIG.plans,
          });
        } else {
          setPricingConfig(DEFAULT_PRICING_CONFIG);
        }
      },
      () => {
        setPricingConfig(DEFAULT_PRICING_CONFIG);
      }
    );

    const unsubMaint = onSnapshot(
      doc(db, 'platform_config', 'maintenance'),
      (snap) => {
        if (snap.exists()) {
          setMaintenanceConfig({
            ...DEFAULT_MAINTENANCE_CONFIG,
            ...(snap.data() as MaintenanceConfigRecord),
          });
        } else {
          setMaintenanceConfig(DEFAULT_MAINTENANCE_CONFIG);
        }
      },
      () => {
        fetch(resolveApiUrl('/api/public/maintenance'))
          .then((r) => r.json())
          .then((d: { maintenance?: MaintenanceConfigRecord }) => {
            if (d?.maintenance) {
              setMaintenanceConfig({ ...DEFAULT_MAINTENANCE_CONFIG, ...d.maintenance });
            }
          })
          .catch(() => {});
      }
    );

    // Fetch backend maintenance fallback on initial load too
    fetch(resolveApiUrl('/api/public/maintenance'))
      .then((r) => r.json())
      .then((d: { maintenance?: MaintenanceConfigRecord }) => {
        if (d?.maintenance) {
          setMaintenanceConfig({ ...DEFAULT_MAINTENANCE_CONFIG, ...d.maintenance });
        }
      })
      .catch(() => {});

    return () => {
      unsubPricing();
      unsubMaint();
    };
  }, []);

  // Active Admin Contacts (all for Super Admin, active-only for Users/Public Login)
  useEffect(() => {
    const q = isSuperAdmin
      ? query(collection(db, 'admin_contacts'))
      : query(collection(db, 'admin_contacts'), where('isActive', '==', true));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AdminContactRecord)
          .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
        setAdminContacts(list);
      },
      () => {
        setAdminContacts([]);
      }
    );
    return () => unsub();
  }, [isSuperAdmin]);

  // Ensure user profile + admin record exists on sign-in, then subscribe in real time
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    const ensureProfileAndListen = async () => {
      const uid = user.uid;
      const email = (user.email || '').trim().toLowerCase();
      const superAdmin = email === SUPER_ADMIN_EMAIL;
      const nowIso = new Date().toISOString();

      try {
        const adminSnap = await getDoc(doc(db, 'admins', uid));
        if (!cancelled) {
          setHasAdminDoc(adminSnap.exists());
        }
        if (superAdmin && !adminSnap.exists()) {
          await setDoc(doc(db, 'admins', uid), {
            uid,
            email,
            displayName: (user.displayName || 'Super Admin').slice(0, 120),
            role: 'super_admin',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (!cancelled) setHasAdminDoc(true);
        }

        const userRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userRef);

        if (!userSnap.exists()) {
          let initialExpiresAt = '';
          let initialPlanName = superAdmin ? 'Super Admin' : 'Unactivated';
          let initialMaxBots = DEFAULT_MAX_BOTS;
          let initialViber = DEFAULT_MAX_VIBER_BOTS;
          let initialTelegram = DEFAULT_MAX_TELEGRAM_BOTS;
          let initialFacebook = DEFAULT_MAX_FACEBOOK_PAGES;

          if (!superAdmin && email) {
            const inviteId = emailToInviteId(email);
            try {
              const inviteSnap = await getDoc(doc(db, 'preassigned_users', inviteId));
              if (inviteSnap.exists()) {
                const inv = inviteSnap.data() as PreassignedUserRecord;
                initialExpiresAt =
                  inv.expiresAt || (inv.durationDays > 0 ? addDaysIso(inv.durationDays) : '');
                initialPlanName = inv.planName || 'Preassigned Plan';
                initialViber = normalizePlatformBots(inv.maxViberBots, DEFAULT_MAX_VIBER_BOTS);
                initialTelegram = normalizePlatformBots(
                  inv.maxTelegramBots,
                  DEFAULT_MAX_TELEGRAM_BOTS
                );
                initialFacebook = normalizePlatformBots(
                  inv.maxFacebookPages,
                  DEFAULT_MAX_FACEBOOK_PAGES
                );
                initialMaxBots = normalizeMaxBots(inv.maxBots, initialViber + initialTelegram);
              }
            } catch {
              // No preassigned plan
            }
          }

          await setDoc(userRef, {
            uid,
            email,
            displayName: (user.displayName || email.split('@')[0] || 'User').slice(0, 120),
            photoURL: (user.photoURL || '').slice(0, 1024),
            role: superAdmin ? 'super_admin' : adminSnap.exists() ? 'admin' : 'user',
            planName: initialPlanName,
            planStartDate: nowIso,
            expiresAt: initialExpiresAt,
            isLifetime: superAdmin || adminSnap.exists(),
            maxBots: initialMaxBots,
            maxViberBots: initialViber,
            maxTelegramBots: initialTelegram,
            maxFacebookPages: initialFacebook,
            note: '',
            lastLoginAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(userRef, {
            displayName: (user.displayName || email.split('@')[0] || 'User').slice(0, 120),
            photoURL: (user.photoURL || '').slice(0, 1024),
            lastLoginAt: nowIso,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('User profile init warning:', err);
      }
    };

    ensureProfileAndListen();

    const unsubProfile = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          const prof = snap.data() as UserProfileRecord;
          setUserProfile(prof);
          authFetch('/api/sync/user-profile', {
            method: 'POST',
            body: JSON.stringify({ profile: prof }),
          }).catch(() => {});
        } else {
          setUserProfile(null);
        }
        setProfileReady(true);
      },
      (err) => {
        setProfileReady(true);
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    return () => {
      cancelled = true;
      unsubProfile();
    };
  }, [authReady, user]);

  // Session Heartbeat (records Active Sessions & enforces immediate Admin Session Revoke)
  useEffect(() => {
    if (!authReady || !user) return;
    let disposed = false;

    const sendHeartbeat = async (isNewLogin: boolean) => {
      if (disposed) return;
      try {
        await authFetch('/api/auth/session-heartbeat', {
          method: 'POST',
          body: JSON.stringify({
            displayName: user.displayName || user.email || '',
            isNewLogin,
          }),
        });
      } catch {
        // Ignore transient network errors
      }
    };

    void sendHeartbeat(true);
    const timer = setInterval(() => {
      void sendHeartbeat(false);
    }, 45_000);

    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [authReady, user]);

  // Bank Accounts & Payment Requests Listeners (Respects Admin vs User permissions + Real-time Alerts)
  useEffect(() => {
    if (!authReady || !user) return;

    const bankQuery = isSuperAdmin
      ? query(collection(db, 'bank_accounts'))
      : query(collection(db, 'bank_accounts'), where('isActive', '==', true));

    const unsubBanks = onSnapshot(
      bankQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as BankAccountRecord)
          .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
        setBankAccounts(list);
      },
      () => {
        setBankAccounts([]);
      }
    );

    const paymentQuery = isSuperAdmin
      ? query(collection(db, 'payment_requests'), orderBy('createdAt', 'desc'), limit(200))
      : query(collection(db, 'payment_requests'), where('uid', '==', user.uid), limit(100));

    const unsubPayments = onSnapshot(
      paymentQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as PaymentRequestRecord)
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));

        if (!initialPaymentsLoadedRef.current) {
          for (const p of list) {
            prevPaymentStatusMapRef.current.set(p.id, p.status);
          }
          initialPaymentsLoadedRef.current = true;
        } else {
          for (const p of list) {
            const prevStatus = prevPaymentStatusMapRef.current.get(p.id);
            if (!prevStatus && isAdminRef.current && p.status === 'pending') {
              pushToast({
                title: 'New Payment Submitted',
                message: `${p.userEmail} submitted ${p.amount.toLocaleString()} (${p.bankType}) for ${p.subscriptionLevel}`,
                tone: 'gold',
              });
            } else if (prevStatus && prevStatus !== p.status && p.uid === user.uid) {
              pushToast({
                title: p.status === 'approved' ? 'Payment Approved!' : 'Payment Update',
                message:
                  p.status === 'approved'
                    ? `${p.subscriptionLevel} plan is now active on your account.`
                    : `Payment (${p.transactionId}) was ${p.status}. ${p.adminNote || ''}`,
                tone: p.status === 'approved' ? 'emerald' : 'crimson',
              });
            }
            prevPaymentStatusMapRef.current.set(p.id, p.status);
          }
        }
        setPaymentRequests(list);
      },
      () => {
        setPaymentRequests([]);
      }
    );

    return () => {
      unsubBanks();
      unsubPayments();
    };
  }, [authReady, user, isSuperAdmin, pushToast]);

  // Admin-only listeners for Users, Preassigned Invites, Technical Bot Health & Security Center
  const refreshAdminBots = useCallback(async () => {
    if (!isAdminRef.current) return;
    try {
      const res = await authFetch('/api/admin/bots');
      if (!res.ok) return;
      const data = await parseApiJson<{ ok?: boolean; bots?: AdminTechnicalBotView[] }>(res);
      if (Array.isArray(data.bots)) {
        setAdminTechnicalBots(data.bots);
      }
    } catch {
      // Ignore
    }
  }, []);

  const refreshAdminSecurityData = useCallback(async () => {
    if (!isAdminRef.current) return;
    try {
      const res = await authFetch('/api/admin/security');
      if (!res.ok) return;
      const data = await parseApiJson<{
        ok?: boolean;
        securityEvents?: SecurityEventRecord[];
        sessions?: UserSessionRecord[];
        auditLogs?: AdminAuditLogRecord[];
      }>(res);
      if (Array.isArray(data.securityEvents)) setSecurityEvents(data.securityEvents);
      if (Array.isArray(data.sessions)) setUserSessions(data.sessions);
      if (Array.isArray(data.auditLogs)) setAdminAuditLogs(data.auditLogs);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) {
      setAllUsers([]);
      setPreassignedUsers([]);
      return;
    }

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), orderBy('createdAt', 'desc')),
      (snap) => {
        setAllUsers(snap.docs.map((d) => d.data() as UserProfileRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const unsubPreassigned = onSnapshot(
      collection(db, 'preassigned_users'),
      (snap) => {
        setPreassignedUsers(snap.docs.map((d) => d.data() as PreassignedUserRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'preassigned_users')
    );

    return () => {
      unsubUsers();
      unsubPreassigned();
    };
  }, [authReady, user, isSuperAdmin]);

  const checkApiReachability = useCallback(async () => {
    const res = await checkApiHealth();
    setApiReachable(res.ok);
    setApiStatusError(res.ok ? '' : res.error || 'Backend API server unavailable.');
    return res.ok;
  }, []);

  useEffect(() => {
    void checkApiReachability();
    const timer = setInterval(() => {
      void checkApiReachability();
    }, 45_000);
    const onOnline = () => {
      void checkApiReachability();
    };
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [checkApiReachability]);

  const refreshAdminTelegramNotifications = useCallback(async () => {
    if (!isAdminRef.current) return null;
    try {
      const res = await authFetch('/api/admin/telegram-notifications');
      if (!res.ok) return null;
      const data = await parseApiJson<
        { ok?: boolean } & Partial<AdminTelegramNotificationOverview>
      >(res);
      if (data.ok && Array.isArray(data.users) && data.summary) {
        const overview: AdminTelegramNotificationOverview = {
          globalEnabled: data.globalEnabled !== false,
          summary: data.summary,
          users: data.users,
        };
        setAdminTelegramNotifications(overview);
        return overview;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    void refreshAdminBots();
    void refreshAdminSecurityData();
    void refreshAdminTelegramNotifications();
  }, [
    authReady,
    user,
    isAdmin,
    refreshAdminBots,
    refreshAdminSecurityData,
    refreshAdminTelegramNotifications,
  ]);

  const persistPendingSyncEvent = useCallback(
    async (evt: PendingSyncEvent, playSound: boolean) => {
      const p = evt.payload;
      const ownerUid = String(p.ownerUid || workspaceUidRef.current);

      if (evt.type === 'incoming_message') {
        const customerId = String(p.customerId);
        const botId = String(p.botId);
        const platform = p.platform as Platform;
        const platformUserId = String(p.platformUserId || '').slice(0, 256);
        const platformName = (String(p.platformName || '').trim() || 'Customer').slice(0, 160);
        const avatarUrl = String(p.avatarUrl || '').slice(0, 1024);
        const username = String(p.username || '').slice(0, 128);
        const text = String(p.text || '');
        const timestampIso = String(p.timestampIso || new Date().toISOString());

        const custRef = doc(db, 'customers', customerId);
        const existingCustomer = rawCustomersRef.current.find((c) => c.id === customerId);

        if (!existingCustomer) {
          const snap = await getDoc(custRef);
          if (!snap.exists()) {
            await setDoc(custRef, {
              id: customerId,
              ownerUid,
              botId,
              platform,
              platformUserId,
              platformName,
              displayName: platformName,
              avatarUrl,
              username,
              isSubscribed: true,
              lastMessageText: text.slice(0, 1900),
              lastMessageAt: timestampIso,
              lastIncomingAt: timestampIso,
              unreadCount: 1,
              firstContactAt: timestampIso,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(custRef, {
              platformName,
              avatarUrl,
              username,
              isSubscribed: true,
              lastMessageText: text.slice(0, 1900),
              lastMessageAt: timestampIso,
              lastIncomingAt: timestampIso,
              unreadCount: increment(1),
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          await updateDoc(custRef, {
            platformName,
            avatarUrl,
            username,
            isSubscribed: true,
            lastMessageText: text.slice(0, 1900),
            lastMessageAt: timestampIso,
            lastIncomingAt: timestampIso,
            unreadCount: increment(1),
            updatedAt: serverTimestamp(),
          });
        }

        const msgId = String(p.messageId);
        await setDoc(doc(db, 'messages', msgId), {
          id: msgId,
          ownerUid,
          customerId,
          botId,
          platform,
          platformUserId,
          platformMessageId: String(p.platformMessageId || '').slice(0, 256),
          direction: 'incoming',
          senderType: 'customer',
          messageType: (p.messageType as MessageRecord['messageType']) || 'text',
          text: text.slice(0, 4000),
          mediaUrl: String(p.mediaUrl || '').slice(0, 1024),
          fileName: String(p.fileName || '').slice(0, 256),
          status: 'received',
          errorMessage: '',
          timestampIso,
          createdAt: serverTimestamp(),
        });

        if (playSound && settingsRef.current.soundEnabled) {
          soundedMessageIdsRef.current.add(msgId);
          const tone =
            platform === 'viber'
              ? settingsRef.current.viberTone
              : platform === 'facebook'
              ? settingsRef.current.facebookTone || 'messenger_pop'
              : settingsRef.current.telegramTone;
          audioNotifier.playNotification(platform, settingsRef.current.volume, tone);
          if (settingsRef.current.browserNotificationsEnabled) {
            const pLabel =
              platform === 'viber' ? 'Viber' : platform === 'facebook' ? 'Facebook' : 'Telegram';
            audioNotifier.sendBrowserNotification(
              `FOREVER BOT · ${pLabel} (${platformName})`,
              text.slice(0, 140)
            );
          }
        }
      } else if (evt.type === 'outgoing_message') {
        const msgId = String(p.messageId);
        await setDoc(doc(db, 'messages', msgId), {
          id: msgId,
          ownerUid,
          customerId: String(p.customerId),
          botId: String(p.botId),
          platform: p.platform as Platform,
          platformUserId: String(p.platformUserId || '').slice(0, 256),
          platformMessageId: String(p.platformMessageId || '').slice(0, 256),
          direction: 'outgoing',
          senderType: (p.senderType as MessageRecord['senderType']) || 'flow',
          messageType: (p.messageType as MessageRecord['messageType']) || 'text',
          text: String(p.text || '').slice(0, 4000),
          mediaUrl: String(p.mediaUrl || '').slice(0, 1024),
          fileName: String(p.fileName || '').slice(0, 256),
          status: (p.status as MessageRecord['status']) || 'sent',
          errorMessage: String(p.errorMessage || '').slice(0, 1000),
          timestampIso: String(p.timestampIso || new Date().toISOString()),
          createdAt: serverTimestamp(),
        });
      } else if (evt.type === 'flow_executed') {
        const flowId = String(p.flowId);
        const flowRef = doc(db, 'flows', flowId);
        await updateDoc(flowRef, {
          executionCount: increment(1),
          lastExecutedAt: String(p.executedAt || new Date().toISOString()),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else if (evt.type === 'error_log') {
        const logId = `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'error_logs', logId), {
          id: logId,
          ownerUid,
          source: (p.source as ErrorLogRecord['source']) || 'system',
          botId: String(p.botId || ''),
          severity: (p.severity as ErrorLogRecord['severity']) || 'error',
          message: String(p.message || 'Unknown error').slice(0, 500),
          details: String(p.details || '').slice(0, 2000),
          createdAt: serverTimestamp(),
        });
      }
    },
    []
  );

  // STRICT TENANT PRIVACY: Every workspace listener scopes strictly to ownerUid == user.uid (EVEN for Admins!)
  useEffect(() => {
    if (!authReady || !user) return;
    const ownerFilter = [where('ownerUid', '==', user.uid)];

    const unsubBots = onSnapshot(
      query(collection(db, 'bots'), ...ownerFilter),
      (snap) => {
        botsLoadedRef.current = true;
        setBotsLoaded(true);
        setBots(snap.docs.map((d) => d.data() as BotRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bots')
    );

    const unsubCustomers = onSnapshot(
      query(collection(db, 'customers'), ...ownerFilter),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CustomerRecord);
        list.sort((a, b) =>
          (b.lastMessageAt || b.firstContactAt || '').localeCompare(
            a.lastMessageAt || a.firstContactAt || ''
          )
        );
        setRawCustomers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'customers')
    );

    const unsubMessages = onSnapshot(
      query(
        collection(db, 'messages'),
        ...ownerFilter,
        orderBy('createdAt', 'desc'),
        limit(400)
      ),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as MessageRecord).reverse();
        if (!initialMessagesLoadedRef.current) {
          for (const m of list) {
            soundedMessageIdsRef.current.add(m.id);
          }
          initialMessagesLoadedRef.current = true;
        } else {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const m = change.doc.data() as MessageRecord;
              if (m.direction === 'incoming' && !soundedMessageIdsRef.current.has(m.id)) {
                soundedMessageIdsRef.current.add(m.id);
                if (settingsRef.current.soundEnabled) {
                  const tone =
                    m.platform === 'viber'
                      ? settingsRef.current.viberTone
                      : m.platform === 'facebook'
                      ? settingsRef.current.facebookTone || 'messenger_pop'
                      : settingsRef.current.telegramTone;
                  audioNotifier.playNotification(
                    m.platform,
                    settingsRef.current.volume,
                    tone
                  );
                  if (settingsRef.current.browserNotificationsEnabled) {
                    const canonicalId = rawToCanonicalMapRef.current[m.customerId] || m.customerId;
                    const cust =
                      customersRef.current.find((c) => c.id === canonicalId) ||
                      rawCustomersRef.current.find((c) => c.id === m.customerId);
                    const pLabel =
                      m.platform === 'viber'
                        ? 'Viber'
                        : m.platform === 'facebook'
                        ? 'Facebook'
                        : 'Telegram';
                    audioNotifier.sendBrowserNotification(
                      `FOREVER BOT · ${pLabel} (${cust?.displayName || 'Customer'})`,
                      (m.text || '').slice(0, 140)
                    );
                  }
                }
              }
            }
          }
        }
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'messages')
    );

    const unsubBroadcasts = onSnapshot(
      query(
        collection(db, 'broadcasts'),
        ...ownerFilter,
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        setBroadcasts(snap.docs.map((d) => d.data() as BroadcastRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'broadcasts')
    );

    const unsubFlows = onSnapshot(
      query(collection(db, 'flows'), ...ownerFilter),
      (snap) => {
        setFlows(snap.docs.map((d) => d.data() as FlowRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'flows')
    );

    const settingsId = `settings_${user.uid.replace(/[^a-zA-Z0-9_\-]/g, '_')}`;
    const unsubSettings = onSnapshot(
      doc(db, 'settings', settingsId),
      (snap) => {
        if (snap.exists()) {
          setSettings({ ...DEFAULT_SETTINGS, ...(snap.data() as AppSettingsRecord) });
        } else {
          setSettings({ ...DEFAULT_SETTINGS, id: settingsId, ownerUid: user.uid });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `settings/${settingsId}`)
    );

    const unsubErrorLogs = onSnapshot(
      query(
        collection(db, 'error_logs'),
        ...ownerFilter,
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        setErrorLogs(snap.docs.map((d) => d.data() as ErrorLogRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'error_logs')
    );

    const unsubSavedNotes = onSnapshot(
      query(collection(db, 'saved_notes'), ...ownerFilter),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as SavedNoteRecord);
        list.sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) {
            return a.pinned ? -1 : 1;
          }
          return (b.savedAtIso || '').localeCompare(a.savedAtIso || '');
        });
        setSavedNotes(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'saved_notes')
    );

    return () => {
      unsubBots();
      unsubCustomers();
      unsubMessages();
      unsubBroadcasts();
      unsubFlows();
      unsubSettings();
      unsubErrorLogs();
      unsubSavedNotes();
    };
  }, [authReady, user]);

  const botsSyncSignature = useMemo(
    () =>
      bots
        .map((b) => `${b.id}:${b.status}:${b.syncMode || ''}:${(b.encryptedToken || '').slice(0, 12)}`)
        .join('|'),
    [bots]
  );

  // Bootstrap server vault from Firestore on login/redeploy or bot changes
  useEffect(() => {
    if (!authReady || !user) return;
    if (maintenanceConfig.enabled && !isAdmin) return;
    const timer = setTimeout(async () => {
      try {
        const res = await authFetch('/api/sync/bootstrap', {
          method: 'POST',
          body: JSON.stringify({
            bots: botsRef.current,
            flows: flowsRef.current,
            userProfile: userProfileRef.current || undefined,
            authoritativeBots: botsLoadedRef.current,
          }),
        });
        if (!res.ok) return;
        const data = await parseApiJson<{
          ok: boolean;
          pendingEvents?: PendingSyncEvent[];
        }>(res);
        if (data.pendingEvents && data.pendingEvents.length > 0) {
          const ackIds: string[] = [];
          for (const evt of data.pendingEvents) {
            try {
              await persistPendingSyncEvent(evt, false);
              ackIds.push(evt.id);
            } catch (e) {
              console.error('Failed persisting pending event:', e);
            }
          }
          if (ackIds.length > 0) {
            await authFetch('/api/sync/ack', {
              method: 'POST',
              body: JSON.stringify({ eventIds: ackIds }),
            });
          }
        }
      } catch (err) {
        console.warn('Bootstrap sync notice:', err);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [
    authReady,
    user,
    isAdmin,
    maintenanceConfig.enabled,
    botsLoaded,
    botsSyncSignature,
    userProfile?.expiresAt,
    persistPendingSyncEvent,
  ]);

  // Authenticated Real-time WebSocket connection
  useEffect(() => {
    if (!authReady || !user) return;
    if (maintenanceConfig.enabled && !isAdmin) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let failedWithoutOpen = 0;

    const connect = async () => {
      if (disposed) return;
      try {
        const token = await user.getIdToken();
        ws = new WebSocket(resolveWsUrl(`/ws?token=${encodeURIComponent(token)}`));
        let didOpen = false;

        ws.onopen = () => {
          didOpen = true;
          failedWithoutOpen = 0;
          setWsConnected(true);
        };
        ws.onclose = () => {
          setWsConnected(false);
          if (disposed) return;
          if (!didOpen) {
            failedWithoutOpen += 1;
          }
          const delayMs = Math.min(30_000, 3000 * Math.pow(2, Math.min(failedWithoutOpen, 4)));
          reconnectTimer = setTimeout(connect, delayMs);
        };
        ws.onmessage = async (event) => {
          try {
            const msg = JSON.parse(event.data) as {
              type: string;
              syncEventId?: string;
              data?: Record<string, unknown>;
            };

            if (msg.type === 'inbox:incoming' && msg.data) {
              await persistPendingSyncEvent(
                {
                  id: msg.syncEventId || '',
                  type: 'incoming_message',
                  payload: msg.data,
                  createdAtIso: new Date().toISOString(),
                },
                true
              );
              if (msg.syncEventId) {
                authFetch('/api/sync/ack', {
                  method: 'POST',
                  body: JSON.stringify({ eventIds: [msg.syncEventId] }),
                }).catch(() => {});
              }
            } else if (msg.type === 'inbox:outgoing' && msg.data) {
              await persistPendingSyncEvent(
                {
                  id: msg.syncEventId || '',
                  type: 'outgoing_message',
                  payload: msg.data,
                  createdAtIso: new Date().toISOString(),
                },
                false
              );
              if (msg.syncEventId) {
                authFetch('/api/sync/ack', {
                  method: 'POST',
                  body: JSON.stringify({ eventIds: [msg.syncEventId] }),
                }).catch(() => {});
              }
            } else if (msg.type === 'broadcast:progress' && msg.data) {
              const d = msg.data;
              const broadcastId = String(d.broadcastId);
              if (d.messagePayload) {
                await persistPendingSyncEvent(
                  {
                    id: msg.syncEventId || '',
                    type: 'outgoing_message',
                    payload: d.messagePayload as Record<string, unknown>,
                    createdAtIso: new Date().toISOString(),
                  },
                  false
                );
                if (msg.syncEventId) {
                  authFetch('/api/sync/ack', {
                    method: 'POST',
                    body: JSON.stringify({ eventIds: [msg.syncEventId] }),
                  }).catch(() => {});
                }
              }
              const bcRef = doc(db, 'broadcasts', broadcastId);
              const updatePayload: Record<string, unknown> = {
                successCount: Number(d.successCount || 0),
                failedCount: Number(d.failedCount || 0),
                status: String(d.status || 'running'),
                updatedAt: serverTimestamp(),
              };
              if (d.completedAt) {
                updatePayload.completedAt = String(d.completedAt);
              }
              if (Array.isArray(d.deliveryReport)) {
                updatePayload.deliveryReport = d.deliveryReport.slice(0, 100);
              }
              await updateDoc(bcRef, updatePayload).catch(() => {});
            } else if (msg.type === 'flow:executed' && msg.data) {
              await persistPendingSyncEvent(
                {
                  id: msg.syncEventId || '',
                  type: 'flow_executed',
                  payload: msg.data,
                  createdAtIso: new Date().toISOString(),
                },
                false
              );
              if (msg.syncEventId) {
                authFetch('/api/sync/ack', {
                  method: 'POST',
                  body: JSON.stringify({ eventIds: [msg.syncEventId] }),
                }).catch(() => {});
              }
            } else if (msg.type === 'system:error_log' && msg.data) {
              await persistPendingSyncEvent(
                {
                  id: msg.syncEventId || '',
                  type: 'error_log',
                  payload: msg.data,
                  createdAtIso: new Date().toISOString(),
                },
                false
              );
            }
          } catch (err) {
            console.error('WebSocket message handling error:', err);
          }
        };
      } catch {
        if (!disposed) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      }
    };

    const handleWakeReconnect = () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        failedWithoutOpen = 0;
        void connect();
      }
    };

    connect();
    window.addEventListener('online', handleWakeReconnect);
    document.addEventListener('visibilitychange', handleWakeReconnect);
    return () => {
      disposed = true;
      window.removeEventListener('online', handleWakeReconnect);
      document.removeEventListener('visibilitychange', handleWakeReconnect);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [authReady, user, isAdmin, maintenanceConfig.enabled, persistPendingSyncEvent]);

  const syncMessagesNow = useCallback(async () => {
    const pollingBots = botsRef.current.filter(
      (b) =>
        b.platform === 'telegram' &&
        b.status === 'connected' &&
        b.syncMode === 'polling' &&
        b.encryptedToken
    );

    const res = await authFetch('/api/sync/poll', {
      method: 'POST',
      body: JSON.stringify({
        bots: pollingBots,
        flows: flowsRef.current,
        offsets: telegramOffsetsRef.current,
      }),
    });
    if (!res.ok) {
      return { processedCount: 0, pendingCount: 0 };
    }
    const data = await parseApiJson<{
      ok?: boolean;
      processedCount?: number;
      offsets?: Record<string, number>;
      pendingEvents?: PendingSyncEvent[];
    }>(res);
    if (data.offsets) {
      telegramOffsetsRef.current = {
        ...telegramOffsetsRef.current,
        ...data.offsets,
      };
    }

    const pending = data.pendingEvents || [];
    if (pending.length > 0) {
      const ackIds: string[] = [];
      for (const evt of pending) {
        try {
          await persistPendingSyncEvent(evt, true);
          ackIds.push(evt.id);
        } catch (err) {
          console.error('Failed persisting polled sync event:', err);
        }
      }
      if (ackIds.length > 0) {
        await authFetch('/api/sync/ack', {
          method: 'POST',
          body: JSON.stringify({ eventIds: ackIds }),
        }).catch(() => {});
      }
    }

    return {
      processedCount: Number(data.processedCount || 0),
      pendingCount: pending.length,
    };
  }, [persistPendingSyncEvent]);

  // Background polling & safety pending-event drain (fast 3.5s when WS disconnected, 15s safety drain when WS active)
  useEffect(() => {
    if (!authReady || !user) return;
    if (maintenanceConfig.enabled && !isAdmin) return;
    let active = true;
    let inFlight = false;

    const runPoll = async () => {
      if (!active || inFlight || botsRef.current.length === 0) return;
      inFlight = true;
      try {
        await syncMessagesNow();
      } catch {
        // Ignore
      } finally {
        inFlight = false;
      }
    };

    const handleWakeSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void runPoll();
    };

    void runPoll();
    const intervalMs = wsConnected ? 15_000 : 3500;
    const timer = setInterval(runPoll, intervalMs);
    window.addEventListener('online', handleWakeSync);
    document.addEventListener('visibilitychange', handleWakeSync);

    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', handleWakeSync);
      document.removeEventListener('visibilitychange', handleWakeSync);
    };
  }, [authReady, user, isAdmin, maintenanceConfig.enabled, wsConnected, syncMessagesNow]);

  // Persistent Validated Image Asset Upload (Bank logos, Payment screenshots, Maintenance assets)
  const uploadImageAsset = useCallback(async (file: File, purpose: MediaAssetPurpose) => {
    const prepared = await prepareImageForAssetUpload(file);
    const res = await authFetch('/api/assets/upload', {
      method: 'POST',
      body: JSON.stringify({
        ...prepared,
        purpose,
      }),
    });
    const data = await parseApiJson<{ ok?: boolean; url?: string; error?: string }>(res);
    if (!res.ok || !data.ok || !data.url) {
      throw new Error(data.error || 'Image upload failed.');
    }
    return data.url;
  }, []);

  // CRUD methods
  const upsertBot = useCallback(async (bot: BotRecord, isNew: boolean) => {
    const uid = workspaceUidRef.current;
    if (!uid) throw new Error('Please sign in first.');
    const botRef = doc(db, 'bots', bot.id);
    const defaultPerms = {
      allowBroadcast: true,
      allowFlows: bot.platform === 'facebook' ? false : true,
      allowMedia: true,
      autoCreateCustomer: true,
    };
    try {
      if (isNew) {
        await setDoc(botRef, {
          id: bot.id,
          ownerUid: uid,
          name: bot.name.slice(0, 100),
          platform: bot.platform,
          status: bot.status,
          encryptedToken: bot.encryptedToken || '',
          tokenMasked: bot.tokenMasked || '',
          botUsername: bot.botUsername || '',
          botPlatformId: bot.botPlatformId || '',
          avatarUrl: (bot.avatarUrl || '').slice(0, 1024),
          pageCategory: (bot.pageCategory || '').slice(0, 160),
          oauthConnectedAt: (bot.oauthConnectedAt || '').slice(0, 64),
          grantedScopes: Array.isArray(bot.grantedScopes) ? bot.grantedScopes.slice(0, 25) : [],
          webhookSubscribed: Boolean(bot.webhookSubscribed),
          webhookUrl: bot.webhookUrl || '',
          webhookStatus: bot.webhookStatus || 'unset',
          syncMode:
            bot.syncMode ||
            (bot.platform === 'viber' || bot.platform === 'facebook' ? 'webhook' : 'polling'),
          lastSyncAt: bot.lastSyncAt || '',
          lastError: bot.lastError || '',
          healthStatus: bot.healthStatus || (bot.status === 'connected' ? 'connected' : 'disconnected'),
          lastCheckedAt: bot.lastCheckedAt || bot.lastSyncAt || '',
          healthErrorDetails: bot.healthErrorDetails || '',
          permissions: bot.permissions || defaultPerms,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(botRef, {
          name: bot.name.slice(0, 100),
          status: bot.status,
          encryptedToken: bot.encryptedToken || '',
          tokenMasked: bot.tokenMasked || '',
          botUsername: bot.botUsername || '',
          botPlatformId: bot.botPlatformId || '',
          avatarUrl: (bot.avatarUrl || '').slice(0, 1024),
          pageCategory: (bot.pageCategory || '').slice(0, 160),
          oauthConnectedAt: (bot.oauthConnectedAt || '').slice(0, 64),
          grantedScopes: Array.isArray(bot.grantedScopes) ? bot.grantedScopes.slice(0, 25) : [],
          webhookSubscribed: Boolean(bot.webhookSubscribed),
          webhookUrl: bot.webhookUrl || '',
          webhookStatus: bot.webhookStatus || 'unset',
          syncMode:
            bot.syncMode ||
            (bot.platform === 'viber' || bot.platform === 'facebook' ? 'webhook' : 'polling'),
          lastSyncAt: bot.lastSyncAt || '',
          lastError: bot.lastError || '',
          healthStatus: bot.healthStatus || (bot.status === 'connected' ? 'connected' : 'disconnected'),
          lastCheckedAt: bot.lastCheckedAt || bot.lastSyncAt || '',
          healthErrorDetails: bot.healthErrorDetails || '',
          permissions: bot.permissions || defaultPerms,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `bots/${bot.id}`);
    }
  }, []);

  const deleteBot = useCallback(async (botId: string) => {
    try {
      await authFetch(`/api/bots/${encodeURIComponent(botId)}`, { method: 'DELETE' }).catch(() => {});
      await deleteDoc(doc(db, 'bots', botId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `bots/${botId}`);
    }
  }, []);

  const refreshFacebookStatus = useCallback(async (): Promise<FacebookConnectionStatus | null> => {
    if (!workspaceUidRef.current) return null;
    setFacebookStatusLoading(true);
    try {
      const res = await authFetch('/api/facebook/status');
      const data = await parseApiJson<{
        ok?: boolean;
        status?: FacebookConnectionStatus;
        error?: string;
      }>(res);
      if (res.ok && data.ok && data.status) {
        setFacebookStatus(data.status);
        return data.status;
      }
      return null;
    } catch {
      return null;
    } finally {
      setFacebookStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    if (maintenanceConfig.enabled && !isAdmin) return;
    void refreshFacebookStatus();
  }, [authReady, user, isAdmin, maintenanceConfig.enabled, botsSyncSignature, refreshFacebookStatus]);

  const getFacebookOAuthUrl = useCallback(async () => {
    const res = await authFetch('/api/facebook/oauth/url');
    const data = await parseApiJson<{
      ok?: boolean;
      url?: string;
      redirectUri?: string;
      error?: string;
    }>(res);
    if (!res.ok || !data.ok || !data.url) {
      throw new Error(data.error || 'Failed to generate Facebook authorization URL.');
    }
    return { url: data.url, redirectUri: data.redirectUri || '' };
  }, []);

  const syncFacebookPages = useCallback(async () => {
    const res = await authFetch('/api/facebook/pages/sync', { method: 'POST' });
    const data = await parseApiJson<{
      ok?: boolean;
      status?: FacebookConnectionStatus;
      updatedBots?: BotRecord[];
      error?: string;
    }>(res);
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to sync Facebook Pages.');
    }
    if (Array.isArray(data.updatedBots)) {
      for (const updatedBot of data.updatedBots) {
        const exists = botsRef.current.some((b) => b.id === updatedBot.id);
        if (exists) {
          await upsertBot(updatedBot, false);
        }
      }
    }
    if (data.status) {
      setFacebookStatus(data.status);
      return data.status;
    }
    return await refreshFacebookStatus();
  }, [upsertBot, refreshFacebookStatus]);

  const connectFacebookPage = useCallback(
    async (pageId: string) => {
      const res = await authFetch('/api/facebook/pages/connect', {
        method: 'POST',
        body: JSON.stringify({ pageId }),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        bot?: BotRecord;
        webhookSubscribed?: boolean;
        warning?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.bot) {
        throw new Error(data.error || 'Failed to connect Facebook Page.');
      }
      const existingSnap = await getDoc(doc(db, 'bots', data.bot.id));
      await upsertBot(data.bot, !existingSnap.exists());
      await refreshFacebookStatus();
      return {
        bot: data.bot,
        webhookSubscribed: Boolean(data.webhookSubscribed),
        warning: data.warning,
      };
    },
    [upsertBot, refreshFacebookStatus]
  );

  const disconnectFacebookPage = useCallback(
    async (botId: string) => {
      const res = await authFetch(`/api/facebook/pages/${encodeURIComponent(botId)}/disconnect`, {
        method: 'POST',
      });
      const data = await parseApiJson<{
        ok?: boolean;
        bot?: BotRecord;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.bot) {
        throw new Error(data.error || 'Failed to disconnect Facebook Page.');
      }
      const existingSnap = await getDoc(doc(db, 'bots', data.bot.id));
      await upsertBot(data.bot, !existingSnap.exists());
      await refreshFacebookStatus();
      return data.bot;
    },
    [upsertBot, refreshFacebookStatus]
  );

  const reconnectFacebookPage = useCallback(
    async (botId: string) => {
      const res = await authFetch(`/api/facebook/pages/${encodeURIComponent(botId)}/reconnect`, {
        method: 'POST',
      });
      const data = await parseApiJson<{
        ok?: boolean;
        bot?: BotRecord;
        webhookSubscribed?: boolean;
        warning?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.bot) {
        throw new Error(data.error || 'Failed to reconnect Facebook Page.');
      }
      const existingSnap = await getDoc(doc(db, 'bots', data.bot.id));
      await upsertBot(data.bot, !existingSnap.exists());
      await refreshFacebookStatus();
      return {
        bot: data.bot,
        webhookSubscribed: Boolean(data.webhookSubscribed),
        warning: data.warning,
      };
    },
    [upsertBot, refreshFacebookStatus]
  );

  const disconnectFacebookAccount = useCallback(async () => {
    const res = await authFetch('/api/facebook/disconnect-account', { method: 'POST' });
    const data = await parseApiJson<{ ok?: boolean; error?: string }>(res);
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to disconnect Facebook account.');
    }
    await refreshFacebookStatus();
  }, [refreshFacebookStatus]);

  const renameCustomer = useCallback(async (customerId: string, displayName: string) => {
    const clean = displayName.trim().slice(0, 160);
    if (!clean) return;
    const canonicalId = rawToCanonicalMapRef.current[customerId] || customerId;
    const targetIds = Array.from(
      new Set([canonicalId, ...(customerAliasMapRef.current[canonicalId] || [customerId])])
    );
    try {
      await Promise.all(
        targetIds.map((id) =>
          updateDoc(doc(db, 'customers', id), {
            displayName: clean,
            updatedAt: serverTimestamp(),
          })
        )
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${customerId}`);
    }
  }, []);

  const markCustomerRead = useCallback(async (customerId: string) => {
    const canonicalId = rawToCanonicalMapRef.current[customerId] || customerId;
    const targetIds = Array.from(
      new Set([canonicalId, ...(customerAliasMapRef.current[canonicalId] || [customerId])])
    );
    try {
      await Promise.all(
        targetIds.map((id) =>
          updateDoc(doc(db, 'customers', id), {
            unreadCount: 0,
            updatedAt: serverTimestamp(),
          })
        )
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${customerId}`);
    }
  }, []);

  const saveMessage = useCallback(async (msg: MessageRecord) => {
    const uid = workspaceUidRef.current;
    if (!uid) throw new Error('Please sign in first.');
    const canonicalId = rawToCanonicalMapRef.current[msg.customerId] || msg.customerId;
    const targetIds = Array.from(
      new Set([canonicalId, ...(customerAliasMapRef.current[canonicalId] || [msg.customerId])])
    );
    try {
      await setDoc(doc(db, 'messages', msg.id), {
        id: msg.id,
        ownerUid: uid,
        customerId: canonicalId,
        botId: msg.botId,
        platform: msg.platform,
        platformUserId: (msg.platformUserId || '').slice(0, 256),
        platformMessageId: (msg.platformMessageId || '').slice(0, 256),
        direction: msg.direction,
        senderType: msg.senderType,
        messageType: msg.messageType,
        text: (msg.text || '').slice(0, 4000),
        mediaUrl: (msg.mediaUrl || '').slice(0, 1024),
        fileName: (msg.fileName || '').slice(0, 256),
        status: msg.status,
        errorMessage: (msg.errorMessage || '').slice(0, 1000),
        timestampIso: msg.timestampIso || new Date().toISOString(),
        createdAt: serverTimestamp(),
      });

      await Promise.all(
        targetIds.map((id) =>
          updateDoc(doc(db, 'customers', id), {
            lastMessageText: (msg.text || `[${msg.messageType}]`).slice(0, 1900),
            lastMessageAt: msg.timestampIso || new Date().toISOString(),
            unreadCount: 0,
            updatedAt: serverTimestamp(),
          }).catch(() => {})
        )
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `messages/${msg.id}`);
    }
  }, []);

  const createBroadcast = useCallback(async (bc: BroadcastRecord) => {
    const uid = workspaceUidRef.current;
    if (!uid) throw new Error('Please sign in first.');
    try {
      await setDoc(doc(db, 'broadcasts', bc.id), {
        id: bc.id,
        ownerUid: uid,
        title: bc.title.slice(0, 160),
        botId: bc.botId,
        platform: bc.platform,
        messageType: bc.messageType,
        messagingTag: bc.messagingTag || 'RESPONSE',
        text: (bc.text || '').slice(0, 4000),
        mediaUrl: bc.mediaUrl || '',
        dedupeKey: bc.dedupeKey || '',
        totalTargets: bc.totalTargets,
        successCount: bc.successCount,
        failedCount: bc.failedCount,
        deliveryReport: Array.isArray(bc.deliveryReport) ? bc.deliveryReport.slice(0, 100) : [],
        status: bc.status,
        startedAt: bc.startedAt || new Date().toISOString(),
        completedAt: bc.completedAt || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `broadcasts/${bc.id}`);
    }
  }, []);

  const saveFlow = useCallback(async (flow: FlowRecord, isNew: boolean) => {
    const uid = workspaceUidRef.current;
    if (!uid) throw new Error('Please sign in first.');
    const flowRef = doc(db, 'flows', flow.id);
    try {
      if (isNew) {
        await setDoc(flowRef, {
          id: flow.id,
          ownerUid: uid,
          name: flow.name.slice(0, 120),
          botId: flow.botId,
          platform: flow.platform,
          isActive: flow.isActive,
          triggerKeywords: (flow.triggerKeywords || []).slice(0, 20),
          nodes: flow.nodes.slice(0, 50),
          edges: flow.edges.slice(0, 100),
          executionCount: flow.executionCount || 0,
          lastExecutedAt: flow.lastExecutedAt || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(flowRef, {
          name: flow.name.slice(0, 120),
          botId: flow.botId,
          platform: flow.platform,
          isActive: flow.isActive,
          triggerKeywords: (flow.triggerKeywords || []).slice(0, 20),
          nodes: flow.nodes.slice(0, 50),
          edges: flow.edges.slice(0, 100),
          executionCount: flow.executionCount || 0,
          lastExecutedAt: flow.lastExecutedAt || '',
          updatedAt: serverTimestamp(),
        });
      }
      const nextFlows = isNew
        ? [...flowsRef.current, flow]
        : flowsRef.current.map((f) => (f.id === flow.id ? flow : f));
      authFetch('/api/sync/flows', {
        method: 'POST',
        body: JSON.stringify({ flows: nextFlows }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `flows/${flow.id}`);
    }
  }, []);

  const toggleFlowActive = useCallback(async (flowId: string, isActive: boolean) => {
    try {
      await updateDoc(doc(db, 'flows', flowId), {
        isActive,
        updatedAt: serverTimestamp(),
      });
      const nextFlows = flowsRef.current.map((f) => (f.id === flowId ? { ...f, isActive } : f));
      authFetch('/api/sync/flows', {
        method: 'POST',
        body: JSON.stringify({ flows: nextFlows }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `flows/${flowId}`);
    }
  }, []);

  const deleteFlow = useCallback(async (flowId: string) => {
    try {
      await deleteDoc(doc(db, 'flows', flowId));
      const nextFlows = flowsRef.current.filter((f) => f.id !== flowId);
      authFetch('/api/sync/flows', {
        method: 'POST',
        body: JSON.stringify({ flows: nextFlows }),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `flows/${flowId}`);
    }
  }, []);

  const saveSettings = useCallback(async (partial: Partial<AppSettingsRecord>) => {
    const uid = workspaceUidRef.current;
    if (!uid) throw new Error('Please sign in first.');
    const settingsId = `settings_${uid.replace(/[^a-zA-Z0-9_\-]/g, '_')}`;
    const merged = { ...settingsRef.current, ...partial };
    try {
      await setDoc(
        doc(db, 'settings', settingsId),
        {
          id: settingsId,
          ownerUid: uid,
          soundEnabled: merged.soundEnabled,
          volume: Math.min(Math.max(Math.round(merged.volume), 0), 100),
          viberTone: merged.viberTone,
          telegramTone: merged.telegramTone,
          facebookTone: merged.facebookTone || 'messenger_pop',
          browserNotificationsEnabled: merged.browserNotificationsEnabled,
          telegramNotifyEnabled: Boolean(merged.telegramNotifyEnabled),
          telegramNotifyChatId: (merged.telegramNotifyChatId || '').slice(0, 64),
          telegramNotifyBotId: (merged.telegramNotifyBotId || '').slice(0, 128),
          telegramNotifyUsername: (merged.telegramNotifyUsername || '').slice(0, 128),
          viberNotifyEnabled: Boolean(merged.viberNotifyEnabled),
          viberNotifyBotId: (merged.viberNotifyBotId || '').slice(0, 128),
          viberNotifyUserId: (merged.viberNotifyUserId || '').slice(0, 128),
          viberNotifySubscribers: Array.isArray(merged.viberNotifySubscribers)
            ? merged.viberNotifySubscribers.slice(0, 30)
            : [],
          fcmNotifyEnabled: Boolean(merged.fcmNotifyEnabled),
          platformName: merged.platformName.slice(0, 100),
          defaultWebhookBaseUrl: merged.defaultWebhookBaseUrl.slice(0, 512),
          broadcastRateLimitMs: Math.min(
            Math.max(Math.round(merged.broadcastRateLimitMs), 80),
            10000
          ),
          broadcastRequireConfirm: merged.broadcastRequireConfirm,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `settings/${settingsId}`);
    }
  }, []);

  const refreshNotificationConfig = useCallback(async () => {
    const uid = workspaceUidRef.current;
    if (!uid) return;
    try {
      const res = await authFetch('/api/notifications/config');
      const data = await parseApiJson<{
        ok?: boolean;
        config?: OwnerNotificationConfig;
        devices?: FcmDeviceRecord[];
        status?: NotificationChannelStatus;
        knownViberSubscribers?: KnownViberSubscriberRecord[];
      }>(res);
      if (res.ok && data.ok && data.config) {
        const s = settingsRef.current;
        const serverHasTargets =
          Boolean(data.config.telegramChatId) ||
          (data.config.viberSubscribers && data.config.viberSubscribers.length > 0) ||
          Boolean(data.config.viberUserId);
        const firestoreHasTargets =
          Boolean(s.telegramNotifyChatId) ||
          (s.viberNotifySubscribers && s.viberNotifySubscribers.length > 0) ||
          Boolean(s.viberNotifyUserId);

        const tgAllowedByPolicy =
          data.status?.telegram?.allowedByAdmin !== false &&
          data.status?.telegram?.globalEnabled !== false;

        if (!serverHasTargets && firestoreHasTargets) {
          const restoredRes = await authFetch('/api/notifications/config', {
            method: 'POST',
            body: JSON.stringify({
              telegramEnabled: Boolean(s.telegramNotifyEnabled) && tgAllowedByPolicy,
              telegramChatId: s.telegramNotifyChatId || '',
              telegramBotId: s.telegramNotifyBotId || '',
              telegramUsername: s.telegramNotifyUsername || '',
              viberEnabled: Boolean(s.viberNotifyEnabled),
              viberBotId: s.viberNotifyBotId || '',
              viberUserId: s.viberNotifyUserId || '',
              viberSubscribers: s.viberNotifySubscribers || [],
              fcmPushEnabled: Boolean(s.fcmNotifyEnabled),
            }),
          });
          const restored = await parseApiJson<{
            ok?: boolean;
            config?: OwnerNotificationConfig;
            devices?: FcmDeviceRecord[];
            status?: NotificationChannelStatus;
          }>(restoredRes);
          if (restoredRes.ok && restored.ok && restored.config) {
            setNotificationConfig(restored.config);
            if (Array.isArray(restored.devices)) setFcmDevices(restored.devices);
            if (restored.status) setNotificationStatus(restored.status);
            if (Array.isArray(data.knownViberSubscribers)) {
              setKnownViberSubscribers(data.knownViberSubscribers);
            }
            return;
          }
        }

        setNotificationConfig(data.config);
        if (Array.isArray(data.devices)) setFcmDevices(data.devices);
        if (data.status) setNotificationStatus(data.status);
        if (Array.isArray(data.knownViberSubscribers)) {
          setKnownViberSubscribers(data.knownViberSubscribers);
        }
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    if (maintenanceConfig.enabled && !isAdmin) return;
    const timer = setTimeout(() => {
      void refreshNotificationConfig();
    }, 650);
    return () => clearTimeout(timer);
  }, [authReady, user, isAdmin, maintenanceConfig.enabled, botsSyncSignature, refreshNotificationConfig]);

  // Listen for foreground Firebase Cloud Messaging alerts when app is open
  useEffect(() => {
    if (!authReady || !user) return;
    let unsubscribe = () => {};
    let active = true;
    void subscribeForegroundFcmMessages((payload) => {
      if (!active) return;
      const title = payload.notification?.title || 'ForeverBot · New Customer Message';
      const body = payload.notification?.body || 'New incoming message received.';
      pushToast({ title, message: body, tone: 'gold' });
      if (settingsRef.current.soundEnabled) {
        const plat = (payload.data?.platform as Platform) || 'telegram';
        const tone =
          plat === 'viber'
            ? settingsRef.current.viberTone
            : plat === 'facebook'
            ? settingsRef.current.facebookTone || 'messenger_pop'
            : settingsRef.current.telegramTone;
        void audioNotifier.playNotification(plat, settingsRef.current.volume, tone);
      }
    }).then((unsub) => {
      unsubscribe = unsub;
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [authReady, user, pushToast]);

  const saveNotificationConfig = useCallback(
    async (partial: Partial<OwnerNotificationConfig>) => {
      const res = await authFetch('/api/notifications/config', {
        method: 'POST',
        body: JSON.stringify(partial),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        config?: OwnerNotificationConfig;
        devices?: FcmDeviceRecord[];
        status?: NotificationChannelStatus;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.config) {
        throw new Error(data.error || 'Failed to save notification settings.');
      }
      setNotificationConfig(data.config);
      if (Array.isArray(data.devices)) setFcmDevices(data.devices);
      if (data.status) setNotificationStatus(data.status);

      await saveSettings({
        telegramNotifyEnabled: data.config.telegramEnabled,
        telegramNotifyChatId: data.config.telegramChatId,
        telegramNotifyBotId: data.config.telegramBotId,
        telegramNotifyUsername: data.config.telegramUsername || '',
        viberNotifyEnabled: data.config.viberEnabled,
        viberNotifyBotId: data.config.viberBotId,
        viberNotifyUserId: data.config.viberUserId,
        viberNotifySubscribers: data.config.viberSubscribers || [],
        fcmNotifyEnabled: data.config.fcmPushEnabled,
      });

      return { ok: true, status: data.status };
    },
    [saveSettings]
  );

  const generateNotificationLinkCode = useCallback(
    async (channel: 'telegram' | 'viber', botId?: string) => {
      const res = await authFetch('/api/notifications/link-code', {
        method: 'POST',
        body: JSON.stringify({ channel, botId }),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        code?: string;
        commandText?: string;
        deepLinkUrl?: string;
        expiresAtIso?: string;
        botName?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok || !data.code) {
        throw new Error(data.error || 'Failed to generate link code.');
      }
      return {
        code: data.code,
        commandText: data.commandText || data.code,
        deepLinkUrl: data.deepLinkUrl || '',
        expiresAtIso: data.expiresAtIso || '',
        botName: data.botName || '',
      };
    },
    []
  );

  const registerFcmDevice = useCallback(
    async (deviceLabel?: string) => {
      const tokenRes = await registerBrowserFcmToken();
      if (!tokenRes.ok || !tokenRes.token) {
        return {
          ok: false,
          missingVapidKey: tokenRes.missingVapidKey,
          error: tokenRes.error || 'Could not obtain FCM device token.',
        };
      }
      const res = await authFetch('/api/notifications/fcm/register', {
        method: 'POST',
        body: JSON.stringify({
          token: tokenRes.token,
          deviceLabel: deviceLabel?.trim() || undefined,
        }),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        devices?: FcmDeviceRecord[];
        status?: NotificationChannelStatus;
        error?: string;
      }>(res);
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to register FCM device on server.' };
      }
      if (Array.isArray(data.devices)) setFcmDevices(data.devices);
      if (data.status) setNotificationStatus(data.status);
      await saveSettings({ fcmNotifyEnabled: true });
      await refreshNotificationConfig();
      return { ok: true };
    },
    [saveSettings, refreshNotificationConfig]
  );

  const removeFcmDevice = useCallback(async (deviceId: string) => {
    const res = await authFetch(`/api/notifications/fcm/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    });
    const data = await parseApiJson<{
      ok?: boolean;
      devices?: FcmDeviceRecord[];
      status?: NotificationChannelStatus;
      error?: string;
    }>(res);
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to remove push device.');
    }
    if (Array.isArray(data.devices)) setFcmDevices(data.devices);
    if (data.status) setNotificationStatus(data.status);
  }, []);

  const sendTestNotification = useCallback(
    async (channel: 'telegram' | 'viber' | 'fcm' | 'all') => {
      const res = await authFetch('/api/notifications/test', {
        method: 'POST',
        body: JSON.stringify({ channel }),
      });
      const data = await parseApiJson<{
        ok?: boolean;
        results?: Record<string, { ok: boolean; sentCount?: number; error?: string }>;
        status?: NotificationChannelStatus;
        error?: string;
      }>(res);
      if (data.status) setNotificationStatus(data.status);
      if (res.status >= 500 || (!data.results && !res.ok)) {
        throw new Error(data.error || 'Test notification request failed.');
      }
      return {
        ok: Boolean(data.ok),
        results: data.results || {},
      };
    },
    []
  );

  const saveNoteFromMessage = useCallback(
    async (msg: MessageRecord, customer?: CustomerRecord | null, botName?: string) => {
      const uid = workspaceUidRef.current;
      if (!uid) throw new Error('Please sign in first.');
      const noteId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const nowIso = new Date().toISOString();
      const contentType: SavedNoteContentType =
        msg.messageType === 'image' && msg.mediaUrl
          ? 'image'
          : (msg.messageType === 'file' || msg.messageType === 'audio') && msg.mediaUrl
          ? 'file'
          : 'text';
      const resolvedBot = botName || botsRef.current.find((b) => b.id === msg.botId)?.name || msg.botId;

      const record: SavedNoteRecord = {
        id: noteId,
        ownerUid: uid,
        sourceType: 'customer_message',
        platform: msg.platform,
        botId: msg.botId,
        botName: resolvedBot.slice(0, 120),
        customerId: msg.customerId,
        customerName: (customer?.displayName || msg.platformUserId || 'Customer').slice(0, 160),
        platformUserId: msg.platformUserId,
        sourceMessageId: msg.id,
        contentType,
        text: (msg.text || '').slice(0, 8000),
        mediaUrl: (msg.mediaUrl || '').slice(0, 1024),
        fileName: (msg.fileName || '').slice(0, 256),
        mimeType: '',
        pinned: false,
        savedAtIso: msg.timestampIso || nowIso,
        updatedAtIso: nowIso,
      };

      try {
        await setDoc(doc(db, 'saved_notes', noteId), {
          ...record,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return record;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `saved_notes/${noteId}`);
        throw err;
      }
    },
    []
  );

  const createSavedNote = useCallback(
    async (payload: {
      text: string;
      contentType?: SavedNoteContentType;
      mediaUrl?: string;
      fileName?: string;
      mimeType?: string;
      pinned?: boolean;
      customerId?: string;
      customerName?: string;
      platform?: SavedNotePlatform;
      botId?: string;
      botName?: string;
    }) => {
      const uid = workspaceUidRef.current;
      if (!uid) throw new Error('Please sign in first.');
      const noteId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const nowIso = new Date().toISOString();
      const contentType: SavedNoteContentType =
        payload.contentType ||
        (payload.mediaUrl ? 'file' : 'text');

      const record: SavedNoteRecord = {
        id: noteId,
        ownerUid: uid,
        sourceType: payload.customerId ? 'customer_message' : 'personal_note',
        platform: payload.platform || 'personal',
        botId: (payload.botId || '').slice(0, 128),
        botName: (payload.botName || '').slice(0, 120),
        customerId: (payload.customerId || '').slice(0, 128),
        customerName: (payload.customerName || '').slice(0, 160),
        platformUserId: '',
        sourceMessageId: '',
        contentType,
        text: (payload.text || '').slice(0, 8000),
        mediaUrl: (payload.mediaUrl || '').slice(0, 1024),
        fileName: (payload.fileName || '').slice(0, 256),
        mimeType: (payload.mimeType || '').slice(0, 128),
        pinned: Boolean(payload.pinned),
        savedAtIso: nowIso,
        updatedAtIso: nowIso,
      };

      try {
        await setDoc(doc(db, 'saved_notes', noteId), {
          ...record,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return record;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `saved_notes/${noteId}`);
        throw err;
      }
    },
    []
  );

  const updateSavedNote = useCallback(
    async (
      noteId: string,
      updates: {
        text: string;
        contentType?: SavedNoteContentType;
        mediaUrl?: string;
        fileName?: string;
        mimeType?: string;
      }
    ) => {
      try {
        const payload: Record<string, unknown> = {
          text: (updates.text || '').slice(0, 8000),
          updatedAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        };
        if (updates.contentType !== undefined) payload.contentType = updates.contentType;
        if (updates.mediaUrl !== undefined) payload.mediaUrl = updates.mediaUrl.slice(0, 1024);
        if (updates.fileName !== undefined) payload.fileName = updates.fileName.slice(0, 256);
        if (updates.mimeType !== undefined) payload.mimeType = updates.mimeType.slice(0, 128);
        await updateDoc(doc(db, 'saved_notes', noteId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `saved_notes/${noteId}`);
        throw err;
      }
    },
    []
  );

  const togglePinSavedNote = useCallback(async (noteId: string, pinned: boolean) => {
    try {
      await updateDoc(doc(db, 'saved_notes', noteId), {
        pinned,
        updatedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `saved_notes/${noteId}`);
      throw err;
    }
  }, []);

  const deleteSavedNote = useCallback(async (noteId: string) => {
    try {
      await deleteDoc(doc(db, 'saved_notes', noteId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `saved_notes/${noteId}`);
      throw err;
    }
  }, []);

  const savePricingConfig = useCallback(
    async (cfg: PricingConfigRecord) => {
      try {
        await setDoc(doc(db, 'platform_config', 'pricing'), {
          id: 'pricing',
          headline: cfg.headline.trim().slice(0, 140) || 'FOREVER BOT',
          caption: cfg.caption.trim().slice(0, 1200) || DEFAULT_PRICING_CONFIG.caption,
          currency: (cfg.currency || 'MMK').trim().slice(0, 24),
          contactText: (cfg.contactText || '').trim().slice(0, 400),
          defaultTrialDays: Math.min(Math.max(Math.round(cfg.defaultTrialDays || 0), 0), 365),
          plans: (cfg.plans || []).slice(0, 6).map((p) => {
            const viber = normalizePlatformBots(p.maxViberBots, DEFAULT_MAX_VIBER_BOTS);
            const tg = normalizePlatformBots(p.maxTelegramBots, DEFAULT_MAX_TELEGRAM_BOTS);
            const fb = normalizePlatformBots(p.maxFacebookPages, DEFAULT_MAX_FACEBOOK_PAGES);
            const maxBots = normalizeMaxBots(p.maxBots ?? viber + tg + fb, viber + tg + fb);
            return {
              id: p.id,
              name: p.name.trim().slice(0, 80),
              priceText: p.priceText.trim().slice(0, 60),
              priceAmount: parsePriceAmount(p.priceAmount ?? p.priceText),
              durationDays: Math.max(0, Math.round(Number(p.durationDays) || 0)),
              maxViberBots: viber,
              maxTelegramBots: tg,
              maxFacebookPages: fb,
              maxBots: Math.max(1, maxBots),
              badge: (p.badge || '').trim().slice(0, 32),
              features: p.features.trim().slice(0, 300),
            };
          }),
          updatedAt: serverTimestamp(),
        });
        await postAdminAudit(
          'PRICING_UPDATED',
          'subscription',
          `Updated ${cfg.plans?.length || 0} subscription plans & captions`,
          'pricing'
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'platform_config/pricing');
      }
    },
    [postAdminAudit]
  );

  const saveMaintenanceConfig = useCallback(async (cfg: MaintenanceConfigRecord) => {
    const res = await authFetch('/api/admin/maintenance', {
      method: 'POST',
      body: JSON.stringify(cfg),
    });
    const data = await parseApiJson<{
      ok?: boolean;
      maintenance?: MaintenanceConfigRecord;
      error?: string;
    }>(res);
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to save maintenance settings.');
    }
    if (data.maintenance) {
      setMaintenanceConfig({ ...DEFAULT_MAINTENANCE_CONFIG, ...data.maintenance });
    }
  }, []);

  const saveBankAccount = useCallback(
    async (bank: BankAccountRecord, isNew: boolean) => {
      const bankId =
        bank.id || `bank_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        const ref = doc(db, 'bank_accounts', bankId);
        const priceInt = Math.max(0, Math.round(Number(bank.price) || 0));
        if (isNew) {
          await setDoc(ref, {
            id: bankId,
            bankName: bank.bankName.trim().slice(0, 120),
            logoUrl: (bank.logoUrl || '').trim().slice(0, 1024),
            accountName: bank.accountName.trim().slice(0, 160),
            accountNumber: bank.accountNumber.trim().slice(0, 120),
            caption: (bank.caption || '').trim().slice(0, 500),
            instructions: (bank.instructions || '').trim().slice(0, 1200),
            subscriptionLevel: (bank.subscriptionLevel || 'All Plans').trim().slice(0, 80),
            price: priceInt,
            priceText: (bank.priceText || `${priceInt.toLocaleString()} MMK`).slice(0, 80),
            isActive: Boolean(bank.isActive),
            sortOrder: Math.max(0, Math.round(Number(bank.sortOrder) || 0)),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            bankName: bank.bankName.trim().slice(0, 120),
            logoUrl: (bank.logoUrl || '').trim().slice(0, 1024),
            accountName: bank.accountName.trim().slice(0, 160),
            accountNumber: bank.accountNumber.trim().slice(0, 120),
            caption: (bank.caption || '').trim().slice(0, 500),
            instructions: (bank.instructions || '').trim().slice(0, 1200),
            subscriptionLevel: (bank.subscriptionLevel || 'All Plans').trim().slice(0, 80),
            price: priceInt,
            priceText: (bank.priceText || `${priceInt.toLocaleString()} MMK`).slice(0, 80),
            isActive: Boolean(bank.isActive),
            sortOrder: Math.max(0, Math.round(Number(bank.sortOrder) || 0)),
            updatedAt: serverTimestamp(),
          });
        }
        await postAdminAudit(
          isNew ? 'BANK_CREATED' : 'BANK_UPDATED',
          'bank',
          `${isNew ? 'Added' : 'Updated'} payment bank "${bank.bankName}" (${bank.accountNumber})`,
          bankId
        );
      } catch (err) {
        handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `bank_accounts/${bankId}`);
      }
    },
    [postAdminAudit]
  );

  const toggleBankAccount = useCallback(
    async (bankId: string, isActive: boolean) => {
      try {
        await updateDoc(doc(db, 'bank_accounts', bankId), {
          isActive,
          updatedAt: serverTimestamp(),
        });
        await postAdminAudit(
          isActive ? 'BANK_ENABLED' : 'BANK_DISABLED',
          'bank',
          `${isActive ? 'Enabled' : 'Disabled'} bank account ${bankId}`,
          bankId
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `bank_accounts/${bankId}`);
      }
    },
    [postAdminAudit]
  );

  const deleteBankAccount = useCallback(
    async (bankId: string) => {
      try {
        await deleteDoc(doc(db, 'bank_accounts', bankId));
        await postAdminAudit('BANK_DELETED', 'bank', `Deleted bank account ${bankId}`, bankId);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `bank_accounts/${bankId}`);
      }
    },
    [postAdminAudit]
  );

  const submitPaymentRequest = useCallback(
    async (payload: {
      accountId: string;
      amount: number;
      bankId?: string;
      bankType: string;
      transactionId: string;
      screenshotUrl: string;
      subscriptionLevelId?: string;
      subscriptionLevel: string;
    }) => {
      const uid = workspaceUidRef.current;
      const email = user?.email || '';
      if (!uid || !email) throw new Error('Please sign in before submitting a payment.');

      const matchedPlan = pricingRef.current.plans.find(
        (p) =>
          (payload.subscriptionLevelId && p.id === payload.subscriptionLevelId) ||
          p.name.toLowerCase() === payload.subscriptionLevel.toLowerCase()
      );
      const viberBots = matchedPlan
        ? normalizePlatformBots(matchedPlan.maxViberBots, DEFAULT_MAX_VIBER_BOTS)
        : DEFAULT_MAX_VIBER_BOTS;
      const tgBots = matchedPlan
        ? normalizePlatformBots(matchedPlan.maxTelegramBots, DEFAULT_MAX_TELEGRAM_BOTS)
        : DEFAULT_MAX_TELEGRAM_BOTS;
      const fbPages = matchedPlan
        ? normalizePlatformBots(matchedPlan.maxFacebookPages, DEFAULT_MAX_FACEBOOK_PAGES)
        : DEFAULT_MAX_FACEBOOK_PAGES;

      const payId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const amountInt = Math.max(1, Math.round(Number(payload.amount) || 0));

      try {
        await setDoc(doc(db, 'payment_requests', payId), {
          id: payId,
          uid,
          userEmail: email.toLowerCase(),
          accountId: payload.accountId.trim().slice(0, 160),
          amount: amountInt,
          currency: pricingRef.current.currency || 'MMK',
          bankId: (payload.bankId || '').slice(0, 128),
          bankType: payload.bankType.trim().slice(0, 120),
          transactionId: payload.transactionId.trim().slice(0, 160),
          screenshotUrl: payload.screenshotUrl.trim().slice(0, 1024),
          subscriptionLevelId: (matchedPlan?.id || payload.subscriptionLevelId || '').slice(0, 80),
          subscriptionLevel: (matchedPlan?.name || payload.subscriptionLevel).slice(0, 80),
          durationDays: matchedPlan?.durationDays ?? 30,
          maxViberBots: viberBots,
          maxTelegramBots: tgBots,
          maxFacebookPages: fbPages,
          status: 'pending',
          adminNote: '',
          reviewedBy: '',
          reviewedAt: '',
          createdAtIso: new Date().toISOString(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `payment_requests/${payId}`);
      }
    },
    [user?.email]
  );

  const reviewPaymentRequest = useCallback(
    async (paymentId: string, decision: 'approved' | 'rejected', adminNote = '') => {
      const res = await authFetch(`/api/admin/payments/${encodeURIComponent(paymentId)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, adminNote }),
      });
      const data = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed to ${decision} payment request.`);
      }
      await refreshAdminSecurityData();
    },
    [refreshAdminSecurityData]
  );

  const saveAdminContact = useCallback(
    async (contact: AdminContactRecord, isNew: boolean) => {
      const contactId =
        contact.id || `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        const ref = doc(db, 'admin_contacts', contactId);
        if (isNew) {
          await setDoc(ref, {
            id: contactId,
            platform: contact.platform,
            contactName: contact.contactName.trim().slice(0, 120),
            value: contact.value.trim().slice(0, 256),
            description: (contact.description || '').trim().slice(0, 500),
            isActive: Boolean(contact.isActive),
            sortOrder: Math.max(0, Math.round(Number(contact.sortOrder) || 0)),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            platform: contact.platform,
            contactName: contact.contactName.trim().slice(0, 120),
            value: contact.value.trim().slice(0, 256),
            description: (contact.description || '').trim().slice(0, 500),
            isActive: Boolean(contact.isActive),
            sortOrder: Math.max(0, Math.round(Number(contact.sortOrder) || 0)),
            updatedAt: serverTimestamp(),
          });
        }
        await postAdminAudit(
          isNew ? 'CONTACT_CREATED' : 'CONTACT_UPDATED',
          'contact',
          `${isNew ? 'Added' : 'Updated'} ${contact.platform} contact "${contact.contactName}"`,
          contactId
        );
      } catch (err) {
        handleFirestoreError(
          err,
          isNew ? OperationType.CREATE : OperationType.UPDATE,
          `admin_contacts/${contactId}`
        );
      }
    },
    [postAdminAudit]
  );

  const toggleAdminContact = useCallback(
    async (contactId: string, isActive: boolean) => {
      try {
        await updateDoc(doc(db, 'admin_contacts', contactId), {
          isActive,
          updatedAt: serverTimestamp(),
        });
        await postAdminAudit(
          isActive ? 'CONTACT_ENABLED' : 'CONTACT_DISABLED',
          'contact',
          `${isActive ? 'Shown' : 'Hidden'} contact ${contactId}`,
          contactId
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `admin_contacts/${contactId}`);
      }
    },
    [postAdminAudit]
  );

  const deleteAdminContact = useCallback(
    async (contactId: string) => {
      try {
        await deleteDoc(doc(db, 'admin_contacts', contactId));
        await postAdminAudit(
          'CONTACT_DELETED',
          'contact',
          `Deleted contact ${contactId}`,
          contactId
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `admin_contacts/${contactId}`);
      }
    },
    [postAdminAudit]
  );

  const runBotHealthCheck = useCallback(async (botId: string) => {
    const res = await authFetch(`/api/admin/bots/${encodeURIComponent(botId)}/health-check`, {
      method: 'POST',
    });
    const data = await parseApiJson<{
      ok?: boolean;
      report?: BotTechnicalHealthReport;
      error?: string;
    }>(res);
    if (!res.ok || !data.ok || !data.report) {
      throw new Error(data.error || 'Bot health check failed.');
    }
    const report = data.report;
    setAdminTechnicalBots((prev) =>
      prev.map((b) =>
        b.id === botId
          ? {
              ...b,
              healthStatus: report.healthStatus,
              lastCheckedAt: report.lastCheckedAt,
              healthErrorDetails: report.errorDetails,
            }
          : b
      )
    );
    return report;
  }, []);

  const runAllBotsHealthCheck = useCallback(async () => {
    const res = await authFetch('/api/admin/bots/health-check-all', { method: 'POST' });
    const data = await parseApiJson<{
      ok?: boolean;
      reports?: BotTechnicalHealthReport[];
      error?: string;
    }>(res);
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Bulk health check failed.');
    }
    await refreshAdminBots();
    return data.reports || [];
  }, [refreshAdminBots]);

  const revokeUserSession = useCallback(
    async (sessionId: string, targetUid?: string) => {
      const res = await authFetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ targetUid }),
      });
      const data = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to revoke session.');
      }
      await refreshAdminSecurityData();
    },
    [refreshAdminSecurityData]
  );

  const setGlobalTelegramNotifyEnabled = useCallback(
    async (enabled: boolean) => {
      const res = await authFetch('/api/admin/telegram-notifications/global', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      const data = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to update global Telegram owner notification policy.');
      }
      await Promise.all([refreshAdminTelegramNotifications(), refreshNotificationConfig()]);
    },
    [refreshAdminTelegramNotifications, refreshNotificationConfig]
  );

  const setUserTelegramNotifyAllowed = useCallback(
    async (uid: string, allowed: boolean) => {
      const res = await authFetch(
        `/api/admin/telegram-notifications/users/${encodeURIComponent(uid)}`,
        {
          method: 'POST',
          body: JSON.stringify({ allowed }),
        }
      );
      const data = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to update user Telegram owner notification access.');
      }
      const tasks: Array<Promise<unknown>> = [refreshAdminTelegramNotifications()];
      if (uid === workspaceUidRef.current) {
        tasks.push(refreshNotificationConfig());
      }
      await Promise.all(tasks);
    },
    [refreshAdminTelegramNotifications, refreshNotificationConfig]
  );

  const updateUserSubscription = useCallback(
    async (
      targetUid: string,
      updates: {
        expiresAt?: string;
        isLifetime?: boolean;
        maxBots?: number;
        maxViberBots?: number;
        maxTelegramBots?: number;
        maxFacebookPages?: number;
        planName?: string;
        planStartDate?: string;
        role?: UserRole;
        note?: string;
      }
    ) => {
      try {
        const userRef = doc(db, 'users', targetUid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) throw new Error('User profile not found.');
        const current = snap.data() as UserProfileRecord;

        const payload: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (updates.expiresAt !== undefined) payload.expiresAt = updates.expiresAt;
        if (updates.isLifetime !== undefined) payload.isLifetime = updates.isLifetime;
        if (updates.maxViberBots !== undefined) {
          payload.maxViberBots = normalizePlatformBots(
            updates.maxViberBots,
            DEFAULT_MAX_VIBER_BOTS
          );
        }
        if (updates.maxTelegramBots !== undefined) {
          payload.maxTelegramBots = normalizePlatformBots(
            updates.maxTelegramBots,
            DEFAULT_MAX_TELEGRAM_BOTS
          );
        }
        if (updates.maxFacebookPages !== undefined) {
          payload.maxFacebookPages = normalizePlatformBots(
            updates.maxFacebookPages,
            DEFAULT_MAX_FACEBOOK_PAGES
          );
        }
        if (updates.maxBots !== undefined) {
          payload.maxBots = Math.min(150, normalizeMaxBots(updates.maxBots, DEFAULT_MAX_BOTS));
        } else if (
          updates.maxViberBots !== undefined ||
          updates.maxTelegramBots !== undefined ||
          updates.maxFacebookPages !== undefined
        ) {
          const v =
            updates.maxViberBots ?? current.maxViberBots ?? DEFAULT_MAX_VIBER_BOTS;
          const t =
            updates.maxTelegramBots ?? current.maxTelegramBots ?? DEFAULT_MAX_TELEGRAM_BOTS;
          const fb =
            updates.maxFacebookPages ?? current.maxFacebookPages ?? DEFAULT_MAX_FACEBOOK_PAGES;
          payload.maxBots = Math.min(150, Math.max(1, v + t + fb));
        }
        if (updates.planName !== undefined) payload.planName = updates.planName.slice(0, 80);
        if (updates.planStartDate !== undefined)
          payload.planStartDate = updates.planStartDate.slice(0, 64);
        if (updates.role !== undefined) payload.role = updates.role;
        if (updates.note !== undefined) payload.note = updates.note.slice(0, 500);

        await updateDoc(userRef, payload);

        if (updates.role !== undefined) {
          const adminRef = doc(db, 'admins', targetUid);
          if (updates.role === 'admin' || updates.role === 'super_admin') {
            await setDoc(adminRef, {
              uid: targetUid,
              email: current.email,
              displayName: (current.displayName || 'Admin').slice(0, 120),
              role: updates.role,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await deleteDoc(adminRef).catch(() => {});
          }
        }

        const mergedProfile: UserProfileRecord = {
          ...current,
          ...updates,
        };
        authFetch('/api/sync/user-profile', {
          method: 'POST',
          body: JSON.stringify({ profile: mergedProfile }),
        }).catch(() => {});

        await postAdminAudit(
          'USER_SUBSCRIPTION_UPDATED',
          'user',
          `Updated ${current.email}: plan=${updates.planName || current.planName}, expires=${updates.isLifetime ? 'lifetime' : updates.expiresAt || current.expiresAt}`,
          targetUid
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
      }
    },
    [postAdminAudit]
  );

  const preassignUserByEmail = useCallback(
    async (payload: {
      email: string;
      planName: string;
      durationDays: number;
      expiresAt: string;
      isLifetime: boolean;
      maxBots?: number;
      maxViberBots?: number;
      maxTelegramBots?: number;
      maxFacebookPages?: number;
      note?: string;
    }) => {
      const cleanEmail = payload.email.trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        throw new Error('Please enter a valid Gmail / email address.');
      }
      const inviteId = emailToInviteId(cleanEmail);
      const maxViberBots = normalizePlatformBots(
        payload.maxViberBots,
        DEFAULT_MAX_VIBER_BOTS
      );
      const maxTelegramBots = normalizePlatformBots(
        payload.maxTelegramBots,
        DEFAULT_MAX_TELEGRAM_BOTS
      );
      const maxFacebookPages = normalizePlatformBots(
        payload.maxFacebookPages,
        DEFAULT_MAX_FACEBOOK_PAGES
      );
      const maxBots = Math.min(
        150,
        Math.max(
          1,
          normalizeMaxBots(
            payload.maxBots ?? maxViberBots + maxTelegramBots + maxFacebookPages,
            maxViberBots + maxTelegramBots + maxFacebookPages
          )
        )
      );
      try {
        await setDoc(doc(db, 'preassigned_users', inviteId), {
          id: inviteId,
          email: cleanEmail,
          planName: payload.planName.trim().slice(0, 80) || 'Custom Plan',
          durationDays: Math.min(Math.max(Math.round(payload.durationDays), 0), 3650),
          expiresAt: payload.expiresAt,
          isLifetime: Boolean(payload.isLifetime),
          maxBots,
          maxViberBots,
          maxTelegramBots,
          maxFacebookPages,
          note: (payload.note || '').slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const existingSnap = await getDocs(
          query(collection(db, 'users'), where('email', '==', cleanEmail))
        );
        for (const docItem of existingSnap.docs) {
          const existingUser = docItem.data() as UserProfileRecord;
          await updateUserSubscription(existingUser.uid, {
            expiresAt: payload.expiresAt,
            isLifetime: payload.isLifetime,
            maxBots,
            maxViberBots,
            maxTelegramBots,
            maxFacebookPages,
            planName: payload.planName,
            planStartDate: new Date().toISOString(),
            note: payload.note,
          });
        }
        await postAdminAudit(
          'PREASSIGN_USER_CREATED',
          'user',
          `Preassigned ${cleanEmail} -> ${payload.planName} (${maxViberBots} Viber / ${maxTelegramBots} TG / ${maxFacebookPages} FB)`,
          inviteId
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `preassigned_users/${inviteId}`);
      }
    },
    [updateUserSubscription, postAdminAudit]
  );

  const deletePreassignedUser = useCallback(
    async (inviteId: string) => {
      try {
        await deleteDoc(doc(db, 'preassigned_users', inviteId));
        await postAdminAudit(
          'PREASSIGN_USER_DELETED',
          'user',
          `Deleted preassigned invite ${inviteId}`,
          inviteId
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `preassigned_users/${inviteId}`);
      }
    },
    [postAdminAudit]
  );

  const logError = useCallback(
    async (
      source: ErrorLogRecord['source'],
      message: string,
      details = '',
      botId = '',
      severity: ErrorLogRecord['severity'] = 'error'
    ) => {
      const uid = workspaceUidRef.current;
      if (!uid) return;
      const logId = `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        await setDoc(doc(db, 'error_logs', logId), {
          id: logId,
          ownerUid: uid,
          source,
          botId,
          severity,
          message: message.slice(0, 500),
          details: details.slice(0, 2000),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Failed to persist error log:', err);
      }
    },
    []
  );

  const clearErrorLog = useCallback(async (logId: string) => {
    try {
      await deleteDoc(doc(db, 'error_logs', logId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `error_logs/${logId}`);
    }
  }, []);

  const value = useMemo<StoreContextValue>(
    () => ({
      user,
      authReady,
      profileReady,
      workspaceUid,
      userProfile,
      isAdmin,
      isSuperAdmin,
      subscriptionStatus,
      pricingConfig,
      maintenanceConfig,
      allUsers,
      preassignedUsers,
      bankAccounts,
      paymentRequests,
      adminContacts,
      adminTechnicalBots,
      securityEvents,
      userSessions,
      adminAuditLogs,
      toastAlerts,
      sessionRevokedNotice,
      clearSessionRevokedNotice,
      unverifiedEmail,
      clearUnverifiedEmail,
      dismissToastAlert,
      bots,
      customers,
      customerAliasMap,
      resolveCanonicalCustomerId,
      messages,
      broadcasts,
      flows,
      savedNotes,
      settings,
      errorLogs,
      facebookStatus,
      facebookStatusLoading,
      notificationConfig,
      fcmDevices,
      notificationStatus,
      knownViberSubscribers,
      wsConnected,
      audioUnlocked,
      apiReachable,
      apiStatusError,
      checkApiReachability,
      adminTelegramNotifications,
      refreshAdminTelegramNotifications,
      setGlobalTelegramNotifyEnabled,
      setUserTelegramNotifyAllowed,
      signOut,
      unlockAudio,
      syncMessagesNow,
      uploadImageAsset,
      upsertBot,
      deleteBot,
      refreshFacebookStatus,
      getFacebookOAuthUrl,
      syncFacebookPages,
      connectFacebookPage,
      disconnectFacebookPage,
      reconnectFacebookPage,
      disconnectFacebookAccount,
      renameCustomer,
      markCustomerRead,
      saveMessage,
      saveNoteFromMessage,
      createSavedNote,
      updateSavedNote,
      togglePinSavedNote,
      deleteSavedNote,
      refreshNotificationConfig,
      saveNotificationConfig,
      generateNotificationLinkCode,
      registerFcmDevice,
      removeFcmDevice,
      sendTestNotification,
      createBroadcast,
      saveFlow,
      toggleFlowActive,
      deleteFlow,
      saveSettings,
      savePricingConfig,
      saveMaintenanceConfig,
      saveBankAccount,
      toggleBankAccount,
      deleteBankAccount,
      submitPaymentRequest,
      reviewPaymentRequest,
      saveAdminContact,
      toggleAdminContact,
      deleteAdminContact,
      refreshAdminBots,
      runBotHealthCheck,
      runAllBotsHealthCheck,
      refreshAdminSecurityData,
      revokeUserSession,
      updateUserSubscription,
      preassignUserByEmail,
      deletePreassignedUser,
      logError,
      clearErrorLog,
    }),
    [
      user,
      authReady,
      profileReady,
      workspaceUid,
      userProfile,
      isAdmin,
      isSuperAdmin,
      subscriptionStatus,
      pricingConfig,
      maintenanceConfig,
      allUsers,
      preassignedUsers,
      bankAccounts,
      paymentRequests,
      adminContacts,
      adminTechnicalBots,
      securityEvents,
      userSessions,
      adminAuditLogs,
      toastAlerts,
      sessionRevokedNotice,
      clearSessionRevokedNotice,
      unverifiedEmail,
      clearUnverifiedEmail,
      dismissToastAlert,
      bots,
      customers,
      customerAliasMap,
      resolveCanonicalCustomerId,
      messages,
      broadcasts,
      flows,
      savedNotes,
      settings,
      errorLogs,
      facebookStatus,
      facebookStatusLoading,
      notificationConfig,
      fcmDevices,
      notificationStatus,
      knownViberSubscribers,
      wsConnected,
      audioUnlocked,
      apiReachable,
      apiStatusError,
      checkApiReachability,
      adminTelegramNotifications,
      refreshAdminTelegramNotifications,
      setGlobalTelegramNotifyEnabled,
      setUserTelegramNotifyAllowed,
      signOut,
      unlockAudio,
      syncMessagesNow,
      uploadImageAsset,
      upsertBot,
      deleteBot,
      refreshFacebookStatus,
      getFacebookOAuthUrl,
      syncFacebookPages,
      connectFacebookPage,
      disconnectFacebookPage,
      reconnectFacebookPage,
      disconnectFacebookAccount,
      renameCustomer,
      markCustomerRead,
      saveMessage,
      saveNoteFromMessage,
      createSavedNote,
      updateSavedNote,
      togglePinSavedNote,
      deleteSavedNote,
      refreshNotificationConfig,
      saveNotificationConfig,
      generateNotificationLinkCode,
      registerFcmDevice,
      removeFcmDevice,
      sendTestNotification,
      createBroadcast,
      saveFlow,
      toggleFlowActive,
      deleteFlow,
      saveSettings,
      savePricingConfig,
      saveMaintenanceConfig,
      saveBankAccount,
      toggleBankAccount,
      deleteBankAccount,
      submitPaymentRequest,
      reviewPaymentRequest,
      saveAdminContact,
      toggleAdminContact,
      deleteAdminContact,
      refreshAdminBots,
      runBotHealthCheck,
      runAllBotsHealthCheck,
      refreshAdminSecurityData,
      revokeUserSession,
      updateUserSubscription,
      preassignUserByEmail,
      deletePreassignedUser,
      logError,
      clearErrorLog,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
