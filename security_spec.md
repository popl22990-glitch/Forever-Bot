# Security Specification & Hardened Rules Audit

## 1. Data Invariants & Strict Customer Privacy
1. **Strict Customer Data Privacy**: `/customers/{customerId}`, `/messages/{messageId}`, `/broadcasts/{broadcastId}`, `/flows/{flowId}`, `/settings/{settingId}`, and `/saved_notes/{noteId}` (along with `saved_note_image` assets) are strictly isolated to `ownerUid == request.auth.uid` for all operations (`get`, `list`, `create`, `update`, `delete`). Administrators CANNOT read, list, or store another user's customer names, phone numbers, chat histories, saved notes, photos, or files.
2. **Bot Technical Separation**: `/bots/{botId}` never stores plaintext tokens (only `encryptedToken` and `tokenMasked`). Admin reads ONLY technical connection health status (`healthStatus`, `lastCheckedAt`, `healthErrorDetails`, `webhookStatus`), never customer records.
3. **Payment Integrity**: Users can only create `payment_requests` with `uid == request.auth.uid` and `status == 'pending'`. Only verified Admins can update payment status (`pending` -> `approved` or `rejected`) and upgrade user subscription level, expiration date, `maxViberBots`, and `maxTelegramBots`.
4. **Admin-Controlled Configuration**: `/platform_config/pricing`, `/platform_config/maintenance`, `/bank_accounts`, and `/admin_contacts` can only be created, modified, or deleted by verified Admins.
5. **Session & Audit Integrity**: Users cannot self-unrevoke sessions (`isRevoked`) or tamper with `sessionRevokedAfter`, `security_events`, or `admin_audit_logs`.
6. **Temporal Integrity**: All `createdAt` timestamps equal `request.time` on creation and remain immutable on update; `updatedAt` equals `request.time` on update.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/bots/bot_1`, `/customers/cust_1`, `/payment_requests/pay_1`, or `/security_events/sec_1`
2. Admin attempting to `get` or `list` another user's `/customers/{customerId}` or `/messages/{messageId}` (violates Strict Customer Privacy)
3. Non-admin user creating `/payment_requests/pay_1` with `status: "approved"` to self-upgrade subscription
4. Non-admin user updating `/users/{uid}` fields `expiresAt`, `maxViberBots`, `maxTelegramBots`, `planName`, `role`, or `sessionRevokedAfter`
5. Non-admin user modifying `/platform_config/maintenance` (`enabled: false`) or `/bank_accounts/{id}`
6. Non-admin user flipping `user_sessions/{id}.isRevoked` from `true` back to `false`
7. Shadow field injection (`{ ..., isSuperAdmin: true }`) on `/users/{uid}` or `/payment_requests/{id}`
8. Identity spoofing (`uid: "other_uid"` or `ownerUid: "other_uid"`) on `/payment_requests` or `/customers`
9. ID poisoning (oversized or invalid character document ID `../admin`) on any collection
10. Uploading non-image SVG/HTML payload (`mimeType: "image/svg+xml"`) into `/media_assets/{id}`
11. Client timestamp spoofing (`createdAt` != `request.time`) on `/payment_requests` or `/messages`
12. Blank list query on `/payment_requests` or `/customers` without scoping `uid == request.auth.uid`
