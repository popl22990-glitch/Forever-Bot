import type {
  AdminAuditLogRecord,
  AdminTechnicalBotView,
  BotHealthStatus,
  BotRecord,
  BroadcastDeliveryReportItem,
  ErrorLogRecord,
  FlowRecord,
  MaintenanceConfigRecord,
  MediaAssetPurpose,
  MessageRecord,
  PaymentRequestRecord,
  Platform,
  PricingConfigRecord,
  SecurityEventRecord,
  UserProfileRecord,
  UserSessionRecord,
} from '../types.ts';
import { getServerFirebaseConfig } from './firebaseConfig.ts';

const firebaseConfig = getServerFirebaseConfig();

const BASE_DOC_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const REST_BASE = `https://firestore.googleapis.com/v1/${BASE_DOC_ROOT}`;
const API_KEY = firebaseConfig.apiKey;

type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields?: Record<string, FsValue> } }
  | { arrayValue: { values?: FsValue[] } };

function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFsValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return undefined;
}

function parseFsDoc<T>(docJson: { fields?: Record<string, FsValue> }): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out as T;
}

function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function buildHeaders(authHeader?: string, jsonBody = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (jsonBody) headers['Content-Type'] = 'application/json';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    headers.Authorization = authHeader;
  }
  return headers;
}

async function commitWrites(
  writes: Array<Record<string, unknown>>,
  authHeader?: string
): Promise<boolean> {
  try {
    const res = await fetch(`${REST_BASE}:commit?key=${encodeURIComponent(API_KEY)}`, {
      method: 'POST',
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({ writes }),
    });
    if (!res.ok) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function fetchAdminDocExists(uid: string, authHeader?: string): Promise<boolean> {
  try {
    const safeId = uid.replace(/[^a-zA-Z0-9_\-]/g, '');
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

export async function fetchUserProfileFromFirestore(
  uid: string,
  authHeader?: string
): Promise<UserProfileRecord | null> {
  try {
    const safeId = uid.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/users/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<UserProfileRecord>(json);
  } catch {
    return null;
  }
}

export async function fetchBotFromFirestore(
  botId: string,
  authHeader?: string
): Promise<BotRecord | null> {
  try {
    const safeId = botId.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/bots/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<BotRecord>(json);
  } catch {
    return null;
  }
}

export async function fetchUserBotsFromFirestore(
  ownerUid: string,
  authHeader?: string
): Promise<BotRecord[]> {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: 'POST',
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'bots' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerUid' },
              op: 'EQUAL',
              value: { stringValue: ownerUid },
            },
          },
        },
      }),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsValue> } }>;
    const out: BotRecord[] = [];
    for (const row of rows) {
      if (row.document?.fields) {
        out.push(parseFsDoc<BotRecord>(row.document));
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchActiveFlowsFromFirestore(
  ownerUid: string,
  authHeader?: string
): Promise<FlowRecord[]> {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: 'POST',
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'flows' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'ownerUid' },
                    op: 'EQUAL',
                    value: { stringValue: ownerUid },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'isActive' },
                    op: 'EQUAL',
                    value: { booleanValue: true },
                  },
                },
              ],
            },
          },
        },
      }),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsValue> } }>;
    const flows: FlowRecord[] = [];
    for (const row of rows) {
      if (row.document?.fields) {
        flows.push(parseFsDoc<FlowRecord>(row.document));
      }
    }
    return flows;
  } catch {
    return [];
  }
}

export async function persistIncomingMessageToFirestore(params: {
  ownerUid: string;
  botId: string;
  platform: Platform;
  customerId: string;
  platformUserId: string;
  platformName: string;
  username: string;
  avatarUrl: string;
  messageId: string;
  platformMessageId: string;
  messageType: MessageRecord['messageType'];
  text: string;
  mediaUrl: string;
  fileName: string;
  timestampIso: string;
  isCustomerInitiated?: boolean;
  authHeader?: string;
}): Promise<boolean> {
  if (!params.authHeader) {
    // Public webhook hits do not carry Firebase Auth; return false cleanly so runtimeVault queues pendingEvent.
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
      const existingJson = (await custRes.json()) as { fields?: Record<string, FsValue> };
      const parsed = parseFsDoc<{ unreadCount?: number }>(existingJson);
      currentUnread = Number(parsed.unreadCount || 0);
    }

    const custPath = `${BASE_DOC_ROOT}/customers/${params.customerId}`;
    const msgPath = `${BASE_DOC_ROOT}/messages/${params.messageId}`;

    const customerWrite: Record<string, unknown> = customerExists
      ? {
          update: {
            name: custPath,
            fields: toFsFields({
              platformName: params.platformName.slice(0, 160),
              avatarUrl: params.avatarUrl.slice(0, 1024),
              username: params.username.slice(0, 128),
              isSubscribed: true,
              lastMessageText: params.text.slice(0, 1900),
              lastMessageAt: params.timestampIso.slice(0, 64),
              ...(params.isCustomerInitiated !== false
                ? { lastIncomingAt: params.timestampIso.slice(0, 64) }
                : {}),
              unreadCount: Math.min(currentUnread + 1, 100000),
            }),
          },
          updateMask: {
            fieldPaths: [
              'platformName',
              'avatarUrl',
              'username',
              'isSubscribed',
              'lastMessageText',
              'lastMessageAt',
              ...(params.isCustomerInitiated !== false ? ['lastIncomingAt'] : []),
              'unreadCount',
              'updatedAt',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }
      : {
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
              ...(params.isCustomerInitiated !== false
                ? { lastIncomingAt: params.timestampIso.slice(0, 64) }
                : {}),
              unreadCount: 1,
              firstContactAt: params.timestampIso.slice(0, 64),
            }),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        };

    const messageWrite: Record<string, unknown> = {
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
          direction: 'incoming',
          senderType: 'customer',
          messageType: params.messageType,
          text: params.text.slice(0, 4000),
          mediaUrl: params.mediaUrl.slice(0, 1024),
          fileName: params.fileName.slice(0, 256),
          status: 'received',
          errorMessage: '',
          timestampIso: params.timestampIso.slice(0, 64),
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    };

    return await commitWrites([customerWrite, messageWrite], params.authHeader);
  } catch {
    return false;
  }
}

export async function persistOutgoingMessageToFirestore(params: {
  ownerUid: string;
  botId: string;
  platform: Platform;
  customerId: string;
  platformUserId: string;
  messageId: string;
  platformMessageId: string;
  senderType: MessageRecord['senderType'];
  messageType: MessageRecord['messageType'];
  text: string;
  mediaUrl: string;
  fileName?: string;
  status: MessageRecord['status'];
  errorMessage: string;
  timestampIso: string;
  authHeader?: string;
}): Promise<boolean> {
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
            direction: 'outgoing',
            senderType: params.senderType,
            messageType: params.messageType,
            text: params.text.slice(0, 4000),
            mediaUrl: params.mediaUrl.slice(0, 1024),
            fileName: (params.fileName || '').slice(0, 256),
            status: params.status,
            errorMessage: params.errorMessage.slice(0, 1000),
            timestampIso: params.timestampIso.slice(0, 64),
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    params.authHeader
  );
}

export async function persistFlowExecutedToFirestore(
  flowId: string,
  executedAt: string,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const flowPath = `${BASE_DOC_ROOT}/flows/${flowId}`;
  return commitWrites(
    [
      {
        update: {
          name: flowPath,
          fields: toFsFields({
            lastExecutedAt: executedAt.slice(0, 64),
          }),
        },
        updateMask: {
          fieldPaths: ['executionCount', 'lastExecutedAt', 'updatedAt'],
        },
        updateTransforms: [
          { fieldPath: 'executionCount', increment: { integerValue: '1' } },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      },
    ],
    authHeader
  );
}

export async function updateBroadcastProgressInFirestore(params: {
  broadcastId: string;
  successCount: number;
  failedCount: number;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  completedAt?: string;
  deliveryReport?: BroadcastDeliveryReportItem[];
  authHeader?: string;
}): Promise<boolean> {
  if (!params.authHeader) return false;
  const bcPath = `${BASE_DOC_ROOT}/broadcasts/${params.broadcastId}`;
  const fields: Record<string, unknown> = {
    successCount: params.successCount,
    failedCount: params.failedCount,
    status: params.status,
  };
  const fieldPaths = ['successCount', 'failedCount', 'status', 'updatedAt'];
  if (params.completedAt) {
    fields.completedAt = params.completedAt.slice(0, 64);
    fieldPaths.push('completedAt');
  }
  if (Array.isArray(params.deliveryReport)) {
    fields.deliveryReport = params.deliveryReport.slice(0, 100).map((item) => ({
      customerId: String(item.customerId || '').slice(0, 128),
      displayName: String(item.displayName || '').slice(0, 160),
      status: item.status === 'sent' ? 'sent' : 'failed',
      error: String(item.error || '').slice(0, 300),
    }));
    fieldPaths.push('deliveryReport');
  }
  return commitWrites(
    [
      {
        update: {
          name: bcPath,
          fields: toFsFields(fields),
        },
        updateMask: { fieldPaths },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    params.authHeader
  );
}

export async function persistErrorLogToFirestore(params: {
  ownerUid: string;
  source: ErrorLogRecord['source'];
  botId?: string;
  severity: ErrorLogRecord['severity'];
  message: string;
  details?: string;
  authHeader?: string;
}): Promise<boolean> {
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
            botId: (params.botId || '').slice(0, 128),
            severity: params.severity,
            message: params.message.slice(0, 500),
            details: (params.details || '').slice(0, 2000),
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    params.authHeader
  );
}

export async function fetchMaintenanceConfigFromFirestore(
  authHeader?: string
): Promise<MaintenanceConfigRecord | null> {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/maintenance?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<MaintenanceConfigRecord>(json);
  } catch {
    return null;
  }
}

export async function saveMaintenanceConfigToFirestore(
  config: MaintenanceConfigRecord,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  try {
    const docPath = `${BASE_DOC_ROOT}/platform_config/maintenance`;
    const existsRes = await fetch(
      `${REST_BASE}/platform_config/maintenance?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    const exists = existsRes.ok;

    const payload: Record<string, unknown> = {
      id: 'maintenance',
      enabled: Boolean(config.enabled),
      mainCaption: (config.mainCaption || 'System Maintenance in Progress').slice(0, 200),
      subtitle: (config.subtitle || '').slice(0, 300),
      description: (config.description || '').slice(0, 2000),
      logoUrl: (config.logoUrl || '').slice(0, 1024),
      buttonText: (config.buttonText || '').slice(0, 80),
      buttonLink: (config.buttonLink || '').slice(0, 512),
      buttonColor: (config.buttonColor || '#D4AF37').slice(0, 32),
      buttonAction: config.buttonAction || 'reload',
      backgroundColor: (config.backgroundColor || '#0B0608').slice(0, 32),
      backgroundImageUrl: (config.backgroundImageUrl || '').slice(0, 1024),
      textColor: (config.textColor || '#FDFBF7').slice(0, 32),
      viberContact: (config.viberContact || '').slice(0, 256),
      telegramContact: (config.telegramContact || '').slice(0, 256),
      startTime: (config.startTime || '').slice(0, 64),
      expectedEndTime: (config.expectedEndTime || '').slice(0, 64),
      updatedBy: (config.updatedBy || '').slice(0, 254),
      updatedAtIso: new Date().toISOString(),
    };

    const write: Record<string, unknown> = exists
      ? {
          update: { name: docPath, fields: toFsFields(payload) },
          updateMask: {
            fieldPaths: [
              'enabled',
              'mainCaption',
              'subtitle',
              'description',
              'logoUrl',
              'buttonText',
              'buttonLink',
              'buttonColor',
              'buttonAction',
              'backgroundColor',
              'backgroundImageUrl',
              'textColor',
              'viberContact',
              'telegramContact',
              'startTime',
              'expectedEndTime',
              'updatedBy',
              'updatedAtIso',
              'updatedAt',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }
      : {
          update: { name: docPath, fields: toFsFields(payload) },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        };

    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}

export async function fetchPricingConfigFromFirestore(
  authHeader?: string
): Promise<PricingConfigRecord | null> {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/pricing?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<PricingConfigRecord>(json);
  } catch {
    return null;
  }
}

export interface MediaAssetDoc {
  id: string;
  ownerUid: string;
  mimeType: string;
  dataBase64: string;
  fileName?: string;
  purpose: MediaAssetPurpose;
}

export async function saveMediaAssetToFirestore(
  asset: MediaAssetDoc,
  authHeader?: string
): Promise<boolean> {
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
            fileName: (asset.fileName || 'image').slice(0, 200),
            purpose: asset.purpose,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    authHeader
  );
}

export async function fetchMediaAssetFromFirestore(
  assetId: string,
  authHeader?: string
): Promise<MediaAssetDoc | null> {
  try {
    const safeId = assetId.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/media_assets/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<MediaAssetDoc>(json);
  } catch {
    return null;
  }
}

export async function fetchUserSessionFromFirestore(
  sessionId: string,
  authHeader?: string
): Promise<UserSessionRecord | null> {
  try {
    const safeId = sessionId.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/user_sessions/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<UserSessionRecord>(json);
  } catch {
    return null;
  }
}

export async function saveUserSessionToFirestore(
  session: UserSessionRecord,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  try {
    const safeId = session.id.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return false;
    const docPath = `${BASE_DOC_ROOT}/user_sessions/${safeId}`;
    const existing = await fetchUserSessionFromFirestore(safeId, authHeader);
    if (existing?.isRevoked) return false;

    const write: Record<string, unknown> = existing
      ? {
          update: {
            name: docPath,
            fields: toFsFields({
              lastSeenAt: session.lastSeenAt.slice(0, 64),
              displayName: (session.displayName || existing.displayName || '').slice(0, 120),
              userAgent: (session.userAgent || existing.userAgent || '').slice(0, 300),
            }),
          },
          updateMask: { fieldPaths: ['lastSeenAt', 'displayName', 'userAgent', 'updatedAt'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }
      : {
          update: {
            name: docPath,
            fields: toFsFields({
              id: safeId,
              uid: session.uid,
              email: session.email.slice(0, 254),
              displayName: (session.displayName || '').slice(0, 120),
              ipAddress: (session.ipAddress || '').slice(0, 128),
              userAgent: (session.userAgent || '').slice(0, 300),
              isRevoked: false,
              lastSeenAt: session.lastSeenAt.slice(0, 64),
              createdAtIso: session.createdAtIso.slice(0, 64),
            }),
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        };
    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}

export async function revokeUserSessionInFirestore(
  sessionId: string,
  revokedByEmail: string,
  targetUid?: string,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const safeId = sessionId.replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!safeId) return false;
  const nowIso = new Date().toISOString();
  const writes: Array<Record<string, unknown>> = [
    {
      update: {
        name: `${BASE_DOC_ROOT}/user_sessions/${safeId}`,
        fields: toFsFields({
          isRevoked: true,
          revokedAt: nowIso,
          revokedBy: revokedByEmail.slice(0, 254),
        }),
      },
      updateMask: { fieldPaths: ['isRevoked', 'revokedAt', 'revokedBy', 'updatedAt'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ];

  if (targetUid) {
    const safeUid = targetUid.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (safeUid) {
      writes.push({
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            sessionRevokedAfter: nowIso,
          }),
        },
        updateMask: { fieldPaths: ['sessionRevokedAfter', 'updatedAt'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
  }

  return await commitWrites(writes, authHeader);
}

export async function saveSecurityEventToFirestore(
  evt: SecurityEventRecord,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const safeId = evt.id.replace(/[^a-zA-Z0-9_\-]/g, '');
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
            uid: (evt.uid || '').slice(0, 128),
            email: (evt.email || '').slice(0, 254),
            ipAddress: (evt.ipAddress || '').slice(0, 128),
            userAgent: (evt.userAgent || '').slice(0, 300),
            route: (evt.route || '').slice(0, 200),
            message: evt.message.slice(0, 512),
            details: (evt.details || '').slice(0, 2000),
            createdAtIso: evt.createdAtIso.slice(0, 64),
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    authHeader
  );
}

export async function saveAdminAuditLogToFirestore(
  log: AdminAuditLogRecord,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const safeId = log.id.replace(/[^a-zA-Z0-9_\-]/g, '');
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
            targetId: (log.targetId || '').slice(0, 128),
            summary: log.summary.slice(0, 600),
            createdAtIso: log.createdAtIso.slice(0, 64),
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    authHeader
  );
}

async function runCollectionQuery<T>(
  collectionId: string,
  limit: number,
  authHeader?: string
): Promise<T[]> {
  try {
    const res = await fetch(`${REST_BASE}:runQuery?key=${encodeURIComponent(API_KEY)}`, {
      method: 'POST',
      headers: buildHeaders(authHeader, true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          limit,
        },
      }),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ document?: { fields?: Record<string, FsValue> } }>;
    const out: T[] = [];
    for (const row of rows) {
      if (row.document?.fields) {
        out.push(parseFsDoc<T>(row.document));
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchAllUsersFromFirestore(authHeader?: string): Promise<UserProfileRecord[]> {
  return runCollectionQuery<UserProfileRecord>('users', 300, authHeader);
}

export async function fetchAllBotsTechnicalFromFirestore(
  authHeader?: string
): Promise<AdminTechnicalBotView[]> {
  const bots = await runCollectionQuery<BotRecord>('bots', 300, authHeader);
  return bots.map((b) => ({
    id: b.id,
    ownerUid: b.ownerUid,
    name: b.name,
    platform: b.platform,
    status: b.status,
    botUsername: b.botUsername || '',
    botPlatformId: b.botPlatformId || '',
    tokenMasked: b.tokenMasked || '••••••',
    webhookStatus: b.webhookStatus || 'unset',
    syncMode: b.syncMode || 'polling',
    healthStatus: b.healthStatus || (b.status === 'connected' ? 'connected' : 'disconnected'),
    lastCheckedAt: b.lastCheckedAt || b.lastSyncAt || '',
    healthErrorDetails: b.healthErrorDetails || b.lastError || '',
  }));
}

export async function updateBotHealthInFirestore(
  botId: string,
  health: {
    healthStatus: BotHealthStatus;
    lastCheckedAt: string;
    healthErrorDetails: string;
    status?: BotRecord['status'];
    webhookStatus?: BotRecord['webhookStatus'];
  },
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const safeId = botId.replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!safeId) return false;
  const fields: Record<string, unknown> = {
    healthStatus: health.healthStatus,
    lastCheckedAt: health.lastCheckedAt.slice(0, 64),
    healthErrorDetails: health.healthErrorDetails.slice(0, 1000),
    lastError: health.healthStatus === 'connected' ? '' : health.healthErrorDetails.slice(0, 1000),
  };
  const fieldPaths = ['healthStatus', 'lastCheckedAt', 'healthErrorDetails', 'lastError', 'updatedAt'];
  if (health.status) {
    fields.status = health.status;
    fieldPaths.push('status');
  }
  if (health.webhookStatus) {
    fields.webhookStatus = health.webhookStatus;
    fieldPaths.push('webhookStatus');
  }

  return commitWrites(
    [
      {
        update: {
          name: `${BASE_DOC_ROOT}/bots/${safeId}`,
          fields: toFsFields(fields),
        },
        updateMask: { fieldPaths },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    authHeader
  );
}

export async function fetchPaymentRequestFromFirestore(
  paymentId: string,
  authHeader?: string
): Promise<PaymentRequestRecord | null> {
  try {
    const safeId = paymentId.replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!safeId) return null;
    const res = await fetch(
      `${REST_BASE}/payment_requests/${encodeURIComponent(safeId)}?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<PaymentRequestRecord>(json);
  } catch {
    return null;
  }
}

export async function decidePaymentRequestInFirestore(params: {
  payment: PaymentRequestRecord;
  decision: 'approved' | 'rejected';
  adminNote: string;
  reviewedByEmail: string;
    upgradeUser?: {
    planName: string;
    planStartDate: string;
    expiresAt: string;
    isLifetime: boolean;
    maxBots: number;
    maxViberBots: number;
    maxTelegramBots: number;
    maxFacebookPages?: number;
  };
  authHeader?: string;
}): Promise<boolean> {
  if (!params.authHeader) return false;
  const safePayId = params.payment.id.replace(/[^a-zA-Z0-9_\-]/g, '');
  const safeUid = params.payment.uid.replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!safePayId || !safeUid) return false;

  const reviewedAt = new Date().toISOString();
  const writes: Array<Record<string, unknown>> = [
    {
      update: {
        name: `${BASE_DOC_ROOT}/payment_requests/${safePayId}`,
        fields: toFsFields({
          status: params.decision,
          adminNote: params.adminNote.slice(0, 500),
          reviewedBy: params.reviewedByEmail.slice(0, 254),
          reviewedAt,
        }),
      },
      updateMask: {
        fieldPaths: ['status', 'adminNote', 'reviewedBy', 'reviewedAt', 'updatedAt'],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ];

  const existingUser = await fetchUserProfileFromFirestore(safeUid, params.authHeader);
  if (existingUser) {
    if (params.decision === 'approved' && params.upgradeUser) {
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
            ...(typeof params.upgradeUser.maxFacebookPages === 'number'
              ? { maxFacebookPages: params.upgradeUser.maxFacebookPages }
              : {}),
            lastPaymentStatus: 'approved',
          }),
        },
        updateMask: {
          fieldPaths: [
            'planName',
            'planStartDate',
            'expiresAt',
            'isLifetime',
            'maxBots',
            'maxViberBots',
            'maxTelegramBots',
            ...(typeof params.upgradeUser.maxFacebookPages === 'number'
              ? ['maxFacebookPages']
              : []),
            'lastPaymentStatus',
            'updatedAt',
          ],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    } else {
      writes.push({
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            lastPaymentStatus: 'rejected',
          }),
        },
        updateMask: {
          fieldPaths: ['lastPaymentStatus', 'updatedAt'],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
  }

  return await commitWrites(writes, params.authHeader);
}

export async function fetchSecurityEventsFromFirestore(
  authHeader?: string
): Promise<SecurityEventRecord[]> {
  return runCollectionQuery<SecurityEventRecord>('security_events', 200, authHeader);
}

export async function fetchUserSessionsFromFirestore(
  authHeader?: string
): Promise<UserSessionRecord[]> {
  return runCollectionQuery<UserSessionRecord>('user_sessions', 200, authHeader);
}

export async function fetchAdminAuditLogsFromFirestore(
  authHeader?: string
): Promise<AdminAuditLogRecord[]> {
  return runCollectionQuery<AdminAuditLogRecord>('admin_audit_logs', 200, authHeader);
}

export interface NotificationPolicyDoc {
  id: string;
  telegramOwnerNotificationsEnabled: boolean;
  updatedBy?: string;
  updatedAtIso?: string;
}

export async function fetchNotificationPolicyFromFirestore(
  authHeader?: string
): Promise<NotificationPolicyDoc | null> {
  try {
    const res = await fetch(
      `${REST_BASE}/platform_config/notifications?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json.fields) return null;
    return parseFsDoc<NotificationPolicyDoc>(json);
  } catch {
    return null;
  }
}

export async function saveNotificationPolicyToFirestore(
  enabled: boolean,
  updatedByEmail: string,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  try {
    const docPath = `${BASE_DOC_ROOT}/platform_config/notifications`;
    const existsRes = await fetch(
      `${REST_BASE}/platform_config/notifications?key=${encodeURIComponent(API_KEY)}`,
      { headers: buildHeaders(authHeader, false) }
    );
    const exists = existsRes.ok;

    const payload: Record<string, unknown> = {
      id: 'notifications',
      telegramOwnerNotificationsEnabled: Boolean(enabled),
      updatedBy: updatedByEmail.slice(0, 254),
      updatedAtIso: new Date().toISOString(),
    };

    const write: Record<string, unknown> = exists
      ? {
          update: { name: docPath, fields: toFsFields(payload) },
          updateMask: {
            fieldPaths: [
              'telegramOwnerNotificationsEnabled',
              'updatedBy',
              'updatedAtIso',
              'updatedAt',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        }
      : {
          update: { name: docPath, fields: toFsFields(payload) },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        };

    return await commitWrites([write], authHeader);
  } catch {
    return false;
  }
}

export async function updateUserTelegramNotifyAllowedInFirestore(
  uid: string,
  allowed: boolean,
  authHeader?: string
): Promise<boolean> {
  if (!authHeader) return false;
  const safeUid = uid.replace(/[^a-zA-Z0-9_\-]/g, '');
  if (!safeUid) return false;
  return commitWrites(
    [
      {
        update: {
          name: `${BASE_DOC_ROOT}/users/${safeUid}`,
          fields: toFsFields({
            telegramNotifyAllowed: Boolean(allowed),
          }),
        },
        updateMask: { fieldPaths: ['telegramNotifyAllowed', 'updatedAt'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    authHeader
  );
}

