export type Platform = 'viber' | 'telegram' | 'facebook';
export type BotStatus = 'connected' | 'disconnected' | 'error' | 'awaiting_config';
export type WebhookStatus = 'active' | 'pending' | 'error' | 'polling' | 'unset';
export type SyncMode = 'webhook' | 'polling';
export type BotHealthStatus =
  | 'connected'
  | 'disconnected'
  | 'api_error'
  | 'invalid_token'
  | 'webhook_error'
  | 'permission_error';

export interface BotPermissions {
  allowBroadcast: boolean;
  allowFlows: boolean;
  allowMedia: boolean;
  autoCreateCustomer: boolean;
}

export interface BotRecord {
  id: string;
  ownerUid: string;
  name: string;
  platform: Platform;
  status: BotStatus;
  encryptedToken?: string;
  tokenMasked?: string;
  botUsername?: string;
  botPlatformId?: string;
  webhookUrl?: string;
  webhookStatus?: WebhookStatus;
  syncMode?: SyncMode;
  lastSyncAt?: string;
  lastError?: string;
  healthStatus?: BotHealthStatus;
  lastCheckedAt?: string;
  healthErrorDetails?: string;
  avatarUrl?: string;
  pageCategory?: string;
  oauthConnectedAt?: string;
  grantedScopes?: string[];
  webhookSubscribed?: boolean;
  permissions?: BotPermissions;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  ownerUid: string;
  botId: string;
  platform: Platform;
  platformUserId: string;
  platformName?: string;
  displayName: string;
  avatarUrl?: string;
  username?: string;
  isSubscribed: boolean;
  lastMessageText?: string;
  lastMessageAt?: string;
  lastIncomingAt?: string;
  unreadCount: number;
  firstContactAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MessageDirection = 'incoming' | 'outgoing';
export type MessageSenderType = 'customer' | 'admin' | 'flow' | 'broadcast';
export type MessageType = 'text' | 'image' | 'audio' | 'file';
export type MessageStatus = 'received' | 'sent' | 'delivered' | 'failed';

export interface MessageRecord {
  id: string;
  ownerUid: string;
  customerId: string;
  botId: string;
  platform: Platform;
  platformUserId: string;
  platformMessageId?: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  messageType: MessageType;
  text?: string;
  mediaUrl?: string;
  fileName?: string;
  status: MessageStatus;
  errorMessage?: string;
  timestampIso?: string;
  createdAt?: unknown;
}

export type BroadcastStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';

export type BroadcastMessagingTag =
  | 'RESPONSE'
  | 'CONFIRMED_EVENT_UPDATE'
  | 'POST_PURCHASE_UPDATE'
  | 'ACCOUNT_UPDATE';

export interface BroadcastDeliveryReportItem {
  customerId: string;
  displayName: string;
  status: 'sent' | 'failed';
  error?: string;
}

export interface BroadcastRecord {
  id: string;
  ownerUid: string;
  title: string;
  botId: string;
  platform: Platform | 'multi';
  messageType: MessageType;
  messagingTag?: BroadcastMessagingTag;
  text?: string;
  mediaUrl?: string;
  dedupeKey?: string;
  totalTargets: number;
  successCount: number;
  failedCount: number;
  deliveryReport?: BroadcastDeliveryReportItem[];
  status: BroadcastStatus;
  startedAt?: string;
  completedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FlowNodeType =
  | 'start'
  | 'keyword_trigger'
  | 'send_message'
  | 'send_image'
  | 'send_audio'
  | 'delay'
  | 'condition'
  | 'customer_reply'
  | 'end';

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  label: string;
  x: number;
  y: number;
  config: {
    text?: string;
    mediaUrl?: string;
    delaySeconds?: number;
    keyword?: string;
    matchMode?: 'contains' | 'exact' | 'starts_with';
    conditionField?: 'message_text' | 'platform';
    conditionOperator?: 'contains' | 'equals' | 'not_equals';
    conditionValue?: string;
  };
}

export interface FlowEdge {
  id: string;
  sourceId: string;
  targetId: string;
  branch?: 'default' | 'true' | 'false';
}

export interface FlowRecord {
  id: string;
  ownerUid: string;
  name: string;
  botId: string; // 'all' or specific botId
  platform: 'all' | Platform;
  isActive: boolean;
  triggerKeywords?: string[];
  nodes: FlowNode[];
  edges: FlowEdge[];
  executionCount: number;
  lastExecutedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ViberSubscriberNotificationTarget {
  botId: string;
  subscriberId: string;
  label?: string;
  addedAtIso?: string;
}

export interface KnownViberSubscriberRecord {
  botId: string;
  subscriberId: string;
  name: string;
  avatarUrl?: string;
  lastSeenAt: string;
}

export interface OwnerNotificationConfig {
  ownerUid: string;
  telegramEnabled: boolean;
  telegramChatId: string;
  telegramBotId: string;
  telegramUsername?: string;
  viberEnabled: boolean;
  viberBotId: string;
  viberUserId: string;
  viberSubscribers: ViberSubscriberNotificationTarget[];
  fcmPushEnabled: boolean;
  updatedAtIso?: string;
}

export interface FcmDeviceRecord {
  id: string;
  ownerUid: string;
  tokenMasked: string;
  deviceLabel: string;
  platform: 'android' | 'web' | 'desktop';
  userAgent?: string;
  createdAtIso: string;
  lastActiveAt: string;
}

export interface NotificationChannelStatus {
  telegram: {
    enabled: boolean;
    connected: boolean;
    allowedByAdmin?: boolean;
    globalEnabled?: boolean;
    sentCount?: number;
    lastSentAt?: string;
    lastError?: string;
    chatId: string;
    botName?: string;
    detail: string;
  };
  viber: {
    enabled: boolean;
    connected: boolean;
    subscriberCount: number;
    botName?: string;
    detail: string;
  };
  fcm: {
    enabled: boolean;
    serverReady: boolean;
    registeredDevices: number;
    detail: string;
  };
}

export type SavedNoteSourceType = 'customer_message' | 'personal_note';
export type SavedNotePlatform = Platform | 'personal';
export type SavedNoteContentType = 'text' | 'image' | 'file';

export interface SavedNoteRecord {
  id: string;
  ownerUid: string;
  sourceType: SavedNoteSourceType;
  platform: SavedNotePlatform;
  botId?: string;
  botName?: string;
  customerId?: string;
  customerName?: string;
  platformUserId?: string;
  sourceMessageId?: string;
  contentType: SavedNoteContentType;
  text: string;
  mediaUrl?: string;
  fileName?: string;
  mimeType?: string;
  pinned: boolean;
  savedAtIso: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppSettingsRecord {
  id: string;
  ownerUid: string;
  soundEnabled: boolean;
  volume: number;
  viberTone: 'royal_chime' | 'crimson_bell' | 'crystal_ping';
  telegramTone: 'gold_pulse' | 'velvet_chord' | 'sharp_alert';
  facebookTone?: 'messenger_pop' | 'royal_duo' | 'amber_chime';
  browserNotificationsEnabled: boolean;
  telegramNotifyEnabled?: boolean;
  telegramNotifyChatId?: string;
  telegramNotifyBotId?: string;
  telegramNotifyUsername?: string;
  viberNotifyEnabled?: boolean;
  viberNotifyBotId?: string;
  viberNotifyUserId?: string;
  viberNotifySubscribers?: ViberSubscriberNotificationTarget[];
  fcmNotifyEnabled?: boolean;
  platformName: string;
  defaultWebhookBaseUrl: string;
  broadcastRateLimitMs: number;
  broadcastRequireConfirm: boolean;
  updatedAt?: unknown;
}

export interface ErrorLogRecord {
  id: string;
  ownerUid: string;
  source:
    | 'viber_api'
    | 'telegram_api'
    | 'facebook_api'
    | 'webhook'
    | 'broadcast'
    | 'flow'
    | 'database'
    | 'system';
  botId?: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  details?: string;
  createdAt?: unknown;
}

export type UserRole = 'super_admin' | 'admin' | 'user';

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role: UserRole;
  planName?: string;
  planStartDate?: string;
  expiresAt: string;
  isLifetime: boolean;
  maxBots?: number;
  maxViberBots?: number;
  maxTelegramBots?: number;
  maxFacebookPages?: number;
  lastPaymentStatus?: 'none' | 'pending' | 'approved' | 'rejected';
  telegramNotifyAllowed?: boolean;
  sessionRevokedAfter?: string;
  note?: string;
  lastLoginAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PreassignedUserRecord {
  id: string;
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
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PricingPlanItem {
  id: string;
  name: string;
  priceText: string;
  priceAmount?: number;
  durationDays: number;
  maxBots?: number;
  maxViberBots?: number;
  maxTelegramBots?: number;
  maxFacebookPages?: number;
  badge?: string;
  features: string;
}

export interface PricingConfigRecord {
  id: string;
  headline: string;
  caption: string;
  currency?: string;
  contactText?: string;
  defaultTrialDays?: number;
  plans: PricingPlanItem[];
  updatedAt?: unknown;
}

export interface BankAccountRecord {
  id: string;
  bankName: string;
  logoUrl?: string;
  accountName: string;
  accountNumber: string;
  caption?: string;
  instructions?: string;
  subscriptionLevel: string;
  price: number;
  priceText?: string;
  isActive: boolean;
  sortOrder?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentRequestRecord {
  id: string;
  uid: string;
  userEmail: string;
  accountId: string;
  amount: number;
  currency?: string;
  bankId?: string;
  bankType: string;
  transactionId: string;
  screenshotUrl: string;
  subscriptionLevelId?: string;
  subscriptionLevel: string;
  durationDays?: number;
  maxViberBots?: number;
  maxTelegramBots?: number;
  maxFacebookPages?: number;
  status: PaymentRequestStatus;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ContactPlatform = 'viber' | 'telegram' | 'phone' | 'other';

export interface AdminContactRecord {
  id: string;
  platform: ContactPlatform;
  contactName: string;
  value: string;
  description?: string;
  isActive: boolean;
  sortOrder?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MaintenanceButtonAction =
  | 'link'
  | 'reload'
  | 'contact_viber'
  | 'contact_telegram'
  | 'none';

export interface MaintenanceConfigRecord {
  id: string;
  enabled: boolean;
  mainCaption: string;
  subtitle: string;
  description: string;
  logoUrl?: string;
  buttonText: string;
  buttonLink?: string;
  buttonColor: string;
  buttonAction: MaintenanceButtonAction;
  backgroundColor: string;
  backgroundImageUrl?: string;
  textColor: string;
  viberContact?: string;
  telegramContact?: string;
  startTime?: string;
  expectedEndTime?: string;
  updatedBy?: string;
  updatedAtIso?: string;
  updatedAt?: unknown;
}

export type SecurityEventType =
  | 'login_success'
  | 'login_failed'
  | 'suspicious_activity'
  | 'unauthorized_access'
  | 'api_error'
  | 'rate_limited'
  | 'session_revoked'
  | 'maintenance_blocked';

export interface SecurityEventRecord {
  id: string;
  type: SecurityEventType;
  severity: 'info' | 'warning' | 'critical';
  uid?: string;
  email?: string;
  ipAddress?: string;
  userAgent?: string;
  route?: string;
  message: string;
  details?: string;
  createdAtIso: string;
  createdAt?: unknown;
}

export interface UserSessionRecord {
  id: string;
  uid: string;
  email: string;
  displayName?: string;
  ipAddress?: string;
  userAgent?: string;
  isRevoked: boolean;
  revokedAt?: string;
  revokedBy?: string;
  lastSeenAt: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminAuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType:
    | 'user'
    | 'payment'
    | 'bank'
    | 'subscription'
    | 'contact'
    | 'bot_health'
    | 'security'
    | 'maintenance'
    | 'notification_policy'
    | 'system';
  targetId?: string;
  summary: string;
  createdAtIso: string;
  createdAt?: unknown;
}

export interface AdminTechnicalBotView {
  id: string;
  ownerUid: string;
  ownerEmail?: string;
  name: string;
  platform: Platform;
  status: BotStatus;
  tokenMasked?: string;
  botUsername?: string;
  botPlatformId?: string;
  webhookUrl?: string;
  webhookStatus?: WebhookStatus;
  syncMode?: SyncMode;
  lastSyncAt?: string;
  lastError?: string;
  healthStatus?: BotHealthStatus;
  lastCheckedAt?: string;
  healthErrorDetails?: string;
}

export type MediaAssetPurpose =
  | 'payment_screenshot'
  | 'bank_logo'
  | 'maintenance_logo'
  | 'maintenance_bg'
  | 'saved_note_image';

export interface BotTechnicalHealthReport {
  botId: string;
  healthStatus: BotHealthStatus;
  lastCheckedAt: string;
  errorDetails: string;
  webhookUrl?: string;
  pendingUpdateCount?: number;
}

export interface FacebookAccountProfile {
  fbUserId: string;
  name: string;
  avatarUrl?: string;
  connectedAt: string;
  lastSyncedAt?: string;
  grantedScopes: string[];
  missingScopes: string[];
}

export interface FacebookPageCandidate {
  pageId: string;
  name: string;
  category?: string;
  avatarUrl?: string;
  tasks: string[];
  hasMessagingPermission: boolean;
  isConnected: boolean;
  botId?: string;
  botStatus?: BotStatus;
  webhookSubscribed?: boolean;
  lastError?: string;
}

export interface FacebookConnectionStatus {
  metaConfigured: boolean;
  missingEnvVars: string[];
  graphVersion: string;
  webhookUrl: string;
  verifyToken: string;
  oauthRedirectUri: string;
  accountConnected: boolean;
  account: FacebookAccountProfile | null;
  pages: FacebookPageCandidate[];
  requiredScopes: string[];
}

export type NavSection =
  | 'dashboard'
  | 'inbox'
  | 'saved_notes'
  | 'broadcast'
  | 'bots'
  | 'channels'
  | 'flows'
  | 'customers'
  | 'billing'
  | 'notifications'
  | 'settings'
  | 'admin';

export interface AdminTelegramNotificationUserView {
  uid: string;
  email: string;
  displayName?: string;
  planName?: string;
  allowedByAdmin: boolean;
  telegramEnabled: boolean;
  isUsing: boolean;
  isLinked: boolean;
  telegramChatId: string;
  telegramUsername: string;
  deliveryBotId: string;
  deliveryBotName: string;
  connectedTelegramBots: number;
  sentCount: number;
  lastSentAt?: string;
  lastError?: string;
  updatedAtIso?: string;
}

export interface AdminTelegramNotificationOverview {
  globalEnabled: boolean;
  summary: {
    totalUsers: number;
    activelyUsing: number;
    linkedCount: number;
    allowedCount: number;
    blockedCount: number;
  };
  users: AdminTelegramNotificationUserView[];
}
