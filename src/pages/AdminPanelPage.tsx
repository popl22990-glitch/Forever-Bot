import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Users,
  Calendar,
  Clock,
  Search,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  AlertCircle,
  Infinity as InfinityIcon,
  Ban,
  Tag,
  LayoutGrid,
  Landmark,
  CreditCard,
  PhoneCall,
  Activity,
  Lock,
  Wrench,
  RefreshCw,
  Upload,
  Eye,
  X,
  Power,
  Edit3,
  KeyRound,
  LogOut,
  ShieldAlert,
  Bell,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { SecureAssetImage } from '../components/SecureAssetImage';
import { MaintenanceView } from '../components/MaintenanceView';
import { resolveApiUrl } from '../lib/apiClient';
import {
  addDaysIso,
  DEFAULT_MAINTENANCE_CONFIG,
  DEFAULT_MAX_FACEBOOK_PAGES,
  DEFAULT_MAX_TELEGRAM_BOTS,
  DEFAULT_MAX_VIBER_BOTS,
  evaluateSubscription,
  parsePriceAmount,
  SUPER_ADMIN_EMAIL,
} from '../lib/subscription';
import type {
  AdminContactRecord,
  BankAccountRecord,
  BotHealthStatus,
  ContactPlatform,
  MaintenanceButtonAction,
  MaintenanceConfigRecord,
  PaymentRequestRecord,
  PricingConfigRecord,
  PricingPlanItem,
  SecurityEventType,
  UserProfileRecord,
} from '../types';

type AdminTab =
  | 'overview'
  | 'users'
  | 'payments'
  | 'pricing'
  | 'contacts'
  | 'bot_health'
  | 'security'
  | 'telegram_alerts'
  | 'maintenance';

const ADMIN_TABS: Array<{
  id: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'users', label: 'Users & Expiry', icon: Users },
  { id: 'payments', label: 'Banks & Payments', icon: CreditCard },
  { id: 'pricing', label: 'Subscriptions', icon: Tag },
  { id: 'contacts', label: 'Contacts', icon: PhoneCall },
  { id: 'bot_health', label: 'Bot Health', icon: Activity },
  { id: 'security', label: 'Security Center', icon: Lock },
  { id: 'telegram_alerts', label: 'TG Owner Alerts', icon: Bell },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
];

const BANK_PRESETS = ['Wave Money', 'KBZPay', 'AYA Pay', 'CB Pay'];

function healthBadgeMeta(status?: BotHealthStatus | string) {
  switch (status) {
    case 'connected':
      return {
        label: 'Connected',
        cls: 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300',
      };
    case 'disconnected':
      return {
        label: 'Disconnected',
        cls: 'border-white/20 bg-white/5 text-[#C7B7B2]',
      };
    case 'invalid_token':
      return {
        label: 'Invalid Token',
        cls: 'border-rose-500/40 bg-rose-950/50 text-rose-300',
      };
    case 'webhook_error':
      return {
        label: 'Webhook Error',
        cls: 'border-amber-500/40 bg-amber-950/50 text-amber-200',
      };
    case 'permission_error':
      return {
        label: 'Permission Error',
        cls: 'border-rose-500/40 bg-rose-950/50 text-rose-200',
      };
    case 'api_error':
    default:
      return {
        label: 'API Error',
        cls: 'border-red-500/40 bg-red-950/50 text-red-300',
      };
  }
}

export const AdminPanelPage: React.FC = () => {
  const {
    isSuperAdmin,
    allUsers,
    preassignedUsers,
    pricingConfig,
    maintenanceConfig,
    bankAccounts,
    paymentRequests,
    adminContacts,
    adminTechnicalBots,
    securityEvents,
    userSessions,
    adminAuditLogs,
    uploadImageAsset,
    savePricingConfig,
    saveMaintenanceConfig,
    saveBankAccount,
    toggleBankAccount,
    deleteBankAccount,
    reviewPaymentRequest,
    saveAdminContact,
    toggleAdminContact,
    deleteAdminContact,
    refreshAdminBots,
    runBotHealthCheck,
    runAllBotsHealthCheck,
    refreshAdminSecurityData,
    revokeUserSession,
    adminTelegramNotifications,
    refreshAdminTelegramNotifications,
    setGlobalTelegramNotifyEnabled,
    setUserTelegramNotifyAllowed,
    updateUserSubscription,
    preassignUserByEmail,
    deletePreassignedUser,
  } = useStore();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Users tab state
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expired'>('all');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePlanName, setInvitePlanName] = useState('Pro Monthly (30 Days)');
  const [inviteDays, setInviteDays] = useState<number>(30);
  const [inviteMaxViber, setInviteMaxViber] = useState<number>(DEFAULT_MAX_VIBER_BOTS);
  const [inviteMaxTg, setInviteMaxTg] = useState<number>(DEFAULT_MAX_TELEGRAM_BOTS);
  const [inviteMaxFb, setInviteMaxFb] = useState<number>(DEFAULT_MAX_FACEBOOK_PAGES);
  const [inviteLifetime, setInviteLifetime] = useState(false);
  const [inviteNote, setInviteNote] = useState('');

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [customDate, setCustomDate] = useState('');
  const [customPlan, setCustomPlan] = useState('');
  const [customMaxViber, setCustomMaxViber] = useState<number>(DEFAULT_MAX_VIBER_BOTS);
  const [customMaxTg, setCustomMaxTg] = useState<number>(DEFAULT_MAX_TELEGRAM_BOTS);
  const [customMaxFb, setCustomMaxFb] = useState<number>(DEFAULT_MAX_FACEBOOK_PAGES);
  const [customNote, setCustomNote] = useState('');

  // Payments & Banks tab state
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>(
    'pending'
  );
  const [inspectPayment, setInspectPayment] = useState<PaymentRequestRecord | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const [bankEditorOpen, setBankEditorOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccountRecord | null>(null);
  const [bankName, setBankName] = useState('KBZPay');
  const [bankLogoUrl, setBankLogoUrl] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankCaption, setBankCaption] = useState('');
  const [bankInstructions, setBankInstructions] = useState('');
  const [bankSubLevel, setBankSubLevel] = useState(pricingConfig.plans[0]?.name || 'Pro Monthly (30 Days)');
  const [bankPrice, setBankPrice] = useState<number>(30000);
  const [bankActive, setBankActive] = useState(true);
  const [bankUploading, setBankUploading] = useState(false);

  // Pricing tab state
  const [pricingDraft, setPricingDraft] = useState<PricingConfigRecord>(() =>
    JSON.parse(JSON.stringify(pricingConfig))
  );

  // Contacts tab state
  const [contactEditorOpen, setContactEditorOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<AdminContactRecord | null>(null);
  const [contactPlatform, setContactPlatform] = useState<ContactPlatform>('telegram');
  const [contactName, setContactName] = useState('');
  const [contactValue, setContactValue] = useState('');
  const [contactDesc, setContactDesc] = useState('');
  const [contactActive, setContactActive] = useState(true);

  // Bot Health tab state
  const [botCheckingId, setBotCheckingId] = useState<string | null>(null);
  const [botPlatformFilter, setBotPlatformFilter] = useState<'all' | 'viber' | 'telegram' | 'facebook'>('all');

  // Security Center tab state
  const [securitySubTab, setSecuritySubTab] = useState<'events' | 'sessions' | 'audit'>('events');
  const [securityTypeFilter, setSecurityTypeFilter] = useState<'all' | SecurityEventType>('all');
  const [securitySearch, setSecuritySearch] = useState('');

  // Maintenance tab state
  const [maintDraft, setMaintDraft] = useState<MaintenanceConfigRecord>(() => ({
    ...DEFAULT_MAINTENANCE_CONFIG,
    ...maintenanceConfig,
  }));
  const [maintUploading, setMaintUploading] = useState<'logo' | 'bg' | null>(null);

  // Telegram Owner Notification control tab state
  const [tgNotifyFilter, setTgNotifyFilter] = useState<'all' | 'using' | 'linked' | 'blocked'>(
    'all'
  );
  const [tgNotifySearch, setTgNotifySearch] = useState('');

  useEffect(() => {
    setMaintDraft({ ...DEFAULT_MAINTENANCE_CONFIG, ...maintenanceConfig });
  }, [maintenanceConfig]);

  useEffect(() => {
    setPricingDraft(JSON.parse(JSON.stringify(pricingConfig)));
  }, [pricingConfig]);

  // Real-time KPI aggregations (NO customer data!)
  const overviewStats = useMemo(() => {
    let activeUsers = 0;
    let expiredUsers = 0;
    for (const u of allUsers) {
      const ev = evaluateSubscription(u, u.email);
      if (ev.active) activeUsers++;
      else expiredUsers++;
    }

    const pendingPayments = paymentRequests.filter((p) => p.status === 'pending').length;
    const approvedPaymentsList = paymentRequests.filter((p) => p.status === 'approved');
    const totalRevenue = approvedPaymentsList.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const botErrors = adminTechnicalBots.filter(
      (b) =>
        b.status === 'error' ||
        (b.healthStatus && b.healthStatus !== 'connected' && b.healthStatus !== 'disconnected')
    ).length;
    const securityAlerts = securityEvents.filter(
      (e) => e.severity === 'critical' || e.severity === 'warning'
    ).length;

    return {
      totalUsers: allUsers.length,
      activeUsers,
      expiredUsers,
      pendingPayments,
      approvedPayments: approvedPaymentsList.length,
      totalRevenue,
      botErrors,
      securityAlerts,
    };
  }, [allUsers, paymentRequests, adminTechnicalBots, securityEvents]);

  const userRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allUsers
      .map((u) => ({
        profile: u,
        sub: evaluateSubscription(u, u.email),
      }))
      .filter(({ profile, sub }) => {
        if (statusFilter === 'active' && !sub.active) return false;
        if (statusFilter === 'expired' && sub.active) return false;
        if (!q) return true;
        return (
          profile.email.toLowerCase().includes(q) ||
          (profile.displayName || '').toLowerCase().includes(q) ||
          (profile.planName || '').toLowerCase().includes(q)
        );
      });
  }, [allUsers, search, statusFilter]);

  const filteredPayments = useMemo(() => {
    if (paymentFilter === 'all') return paymentRequests;
    return paymentRequests.filter((p) => p.status === paymentFilter);
  }, [paymentRequests, paymentFilter]);

  const filteredTechnicalBots = useMemo(() => {
    if (botPlatformFilter === 'all') return adminTechnicalBots;
    return adminTechnicalBots.filter((b) => b.platform === botPlatformFilter);
  }, [adminTechnicalBots, botPlatformFilter]);

  const filteredSecurityEvents = useMemo(() => {
    const q = securitySearch.trim().toLowerCase();
    return securityEvents.filter((evt) => {
      if (securityTypeFilter !== 'all' && evt.type !== securityTypeFilter) return false;
      if (!q) return true;
      return (
        (evt.email || '').toLowerCase().includes(q) ||
        (evt.ipAddress || '').toLowerCase().includes(q) ||
        (evt.message || '').toLowerCase().includes(q) ||
        (evt.route || '').toLowerCase().includes(q)
      );
    });
  }, [securityEvents, securityTypeFilter, securitySearch]);

  const filteredTgNotifyUsers = useMemo(() => {
    const list = adminTelegramNotifications?.users || [];
    const q = tgNotifySearch.trim().toLowerCase();
    return list.filter((u) => {
      if (tgNotifyFilter === 'using' && !u.isUsing) return false;
      if (tgNotifyFilter === 'linked' && !u.isLinked) return false;
      if (tgNotifyFilter === 'blocked' && u.allowedByAdmin) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.telegramUsername || '').toLowerCase().includes(q) ||
        (u.telegramChatId || '').toLowerCase().includes(q) ||
        (u.deliveryBotName || '').toLowerCase().includes(q)
      );
    });
  }, [adminTelegramNotifications, tgNotifyFilter, tgNotifySearch]);

  // --- User Actions ---
  const handleQuickAddDays = async (u: UserProfileRecord, days: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      const currentMs = u.expiresAt ? Date.parse(u.expiresAt) : 0;
      const baseDate = currentMs > Date.now() ? new Date(currentMs) : new Date();
      const nextExpiresAt = addDaysIso(days, baseDate);
      await updateUserSubscription(u.uid, {
        expiresAt: nextExpiresAt,
        isLifetime: false,
        planStartDate: u.planStartDate || new Date().toISOString(),
        planName: `${days} Days Plan`,
      });
      setFeedback({
        type: 'ok',
        text: `Updated ${u.email}: +${days} days (Expires ${new Date(nextExpiresAt).toLocaleDateString()})`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update user days',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExpireNow = async (u: UserProfileRecord) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateUserSubscription(u.uid, {
        expiresAt: new Date(Date.now() - 60000).toISOString(),
        isLifetime: false,
        planName: 'Expired',
      });
      setFeedback({ type: 'ok', text: `Expired ${u.email} immediately.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to expire user',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLifetime = async (u: UserProfileRecord) => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = !u.isLifetime;
      await updateUserSubscription(u.uid, {
        isLifetime: next,
        planName: next ? 'Lifetime Access' : u.planName || 'Custom Plan',
      });
      setFeedback({
        type: 'ok',
        text: `${u.email} set to ${next ? 'Lifetime Unlimited' : 'Timed Subscription'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to toggle lifetime',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRole = async (u: UserProfileRecord) => {
    if (u.email.toLowerCase() === SUPER_ADMIN_EMAIL) return;
    setBusy(true);
    setFeedback(null);
    try {
      const nextRole = u.role === 'admin' ? 'user' : 'admin';
      await updateUserSubscription(u.uid, {
        role: nextRole,
        isLifetime: nextRole === 'admin' ? true : u.isLifetime,
      });
      setFeedback({
        type: 'ok',
        text: `${u.email} role changed to ${nextRole}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to change role',
      });
    } finally {
      setBusy(false);
    }
  };

  const openCustomEditor = (u: UserProfileRecord) => {
    const ev = evaluateSubscription(u, u.email);
    setEditingUid(u.uid);
    setCustomDate(u.expiresAt ? u.expiresAt.slice(0, 10) : addDaysIso(30).slice(0, 10));
    setCustomPlan(u.planName || 'Custom Plan');
    setCustomMaxViber(u.maxViberBots ?? ev.maxViberBots);
    setCustomMaxTg(u.maxTelegramBots ?? ev.maxTelegramBots);
    setCustomMaxFb(u.maxFacebookPages ?? ev.maxFacebookPages);
    setCustomNote(u.note || '');
  };

  const handleSaveCustom = async (u: UserProfileRecord) => {
    if (!customDate) return;
    setBusy(true);
    setFeedback(null);
    try {
      const vBots = Math.max(0, Math.min(50, Math.round(customMaxViber || 0)));
      const tBots = Math.max(0, Math.min(50, Math.round(customMaxTg || 0)));
      const fbPages = Math.max(0, Math.min(50, Math.round(customMaxFb || 0)));
      const endOfDayIso = new Date(`${customDate}T23:59:59.000Z`).toISOString();
      await updateUserSubscription(u.uid, {
        expiresAt: endOfDayIso,
        isLifetime: false,
        maxViberBots: vBots,
        maxTelegramBots: tBots,
        maxFacebookPages: fbPages,
        maxBots: Math.max(1, vBots + tBots + fbPages),
        planName: customPlan.trim() || 'Custom Plan',
        note: customNote.trim(),
      });
      setEditingUid(null);
      setFeedback({
        type: 'ok',
        text: `Saved expiry (${customDate}) & ${vBots}V / ${tBots}T / ${fbPages}FB quotas for ${u.email}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save custom settings',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePreassignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const effectiveDays = inviteLifetime ? 3650 : Math.max(0, inviteDays);
      const expiresAt = effectiveDays > 0 ? addDaysIso(effectiveDays) : '';
      const vBots = Math.max(0, Math.min(50, Math.round(inviteMaxViber || 0)));
      const tBots = Math.max(0, Math.min(50, Math.round(inviteMaxTg || 0)));
      const fbPages = Math.max(0, Math.min(50, Math.round(inviteMaxFb || 0)));
      await preassignUserByEmail({
        email: inviteEmail,
        planName: inviteLifetime ? 'Lifetime Plan' : invitePlanName,
        durationDays: effectiveDays,
        expiresAt,
        isLifetime: inviteLifetime,
        maxViberBots: vBots,
        maxTelegramBots: tBots,
        maxFacebookPages: fbPages,
        maxBots: Math.max(1, vBots + tBots + fbPages),
        note: inviteNote,
      });
      setInviteEmail('');
      setInviteNote('');
      setFeedback({
        type: 'ok',
        text: `Saved ${effectiveDays}d / ${vBots}V + ${tBots}TG + ${fbPages}FB for ${inviteEmail.trim().toLowerCase()}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to preassign user',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Payment Decision & Bank CRUD ---
  const handlePaymentDecision = async (
    payment: PaymentRequestRecord,
    decision: 'approved' | 'rejected'
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      await reviewPaymentRequest(payment.id, decision, reviewNote.trim());
      setInspectPayment(null);
      setReviewNote('');
      setFeedback({
        type: 'ok',
        text:
          decision === 'approved'
            ? `Approved ${payment.userEmail}'s payment (${payment.amount.toLocaleString()}) — upgraded to ${payment.subscriptionLevel}.`
            : `Rejected payment ${payment.transactionId} for ${payment.userEmail}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Payment decision failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const openBankEditor = (bank?: BankAccountRecord, presetName?: string) => {
    if (bank) {
      setEditingBank(bank);
      setBankName(bank.bankName);
      setBankLogoUrl(bank.logoUrl || '');
      setBankAccountName(bank.accountName);
      setBankAccountNumber(bank.accountNumber);
      setBankCaption(bank.caption || '');
      setBankInstructions(bank.instructions || '');
      setBankSubLevel(bank.subscriptionLevel);
      setBankPrice(bank.price || 0);
      setBankActive(bank.isActive);
    } else {
      setEditingBank(null);
      setBankName(presetName || 'Wave Money');
      setBankLogoUrl('');
      setBankAccountName('');
      setBankAccountNumber('');
      setBankCaption('');
      setBankInstructions('ငွေလွှဲပြီးပါက Transaction ID နှင့် Screenshot တင်ပေးပါ။');
      const firstPlan = pricingConfig.plans[0];
      setBankSubLevel(firstPlan?.name || 'All Plans');
      setBankPrice(firstPlan ? parsePriceAmount(firstPlan.priceAmount ?? firstPlan.priceText) : 10000);
      setBankActive(true);
    }
    setBankEditorOpen(true);
  };

  const handleBankLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBankUploading(true);
    setFeedback(null);
    try {
      const url = await uploadImageAsset(file, 'bank_logo');
      setBankLogoUrl(url);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Bank logo upload failed.',
      });
    } finally {
      setBankUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const priceInt = Math.max(0, Math.round(Number(bankPrice) || 0));
      await saveBankAccount(
        {
          id: editingBank?.id || `bank_${Date.now().toString(36)}`,
          bankName: bankName.trim(),
          logoUrl: bankLogoUrl.trim(),
          accountName: bankAccountName.trim(),
          accountNumber: bankAccountNumber.trim(),
          caption: bankCaption.trim(),
          instructions: bankInstructions.trim(),
          subscriptionLevel: bankSubLevel.trim() || 'All Plans',
          price: priceInt,
          priceText: `${priceInt.toLocaleString()} ${pricingConfig.currency || 'MMK'}`,
          isActive: bankActive,
          sortOrder: editingBank?.sortOrder ?? bankAccounts.length,
        },
        !editingBank
      );
      setBankEditorOpen(false);
      setFeedback({
        type: 'ok',
        text: `${editingBank ? 'Updated' : 'Added'} bank account "${bankName.trim()}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save bank account.',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Pricing Tab ---
  const addPricingPlan = () => {
    if (pricingDraft.plans.length >= 6) return;
    const next: PricingPlanItem = {
      id: `plan_${Date.now().toString(36)}`,
      name: 'New Plan',
      priceText: '20,000 MMK',
      priceAmount: 20000,
      durationDays: 30,
      maxViberBots: 2,
      maxTelegramBots: 2,
      maxFacebookPages: 2,
      maxBots: 6,
      badge: '2V · 2TG · 2FB',
      features: 'Viber Bot 2 · Telegram Bot 2 · Facebook Page 2 · Inbox · Auto-Reply · Broadcast',
    };
    setPricingDraft((p) => ({ ...p, plans: [...p.plans, next] }));
  };

  const updatePlanField = (
    idx: number,
    field: keyof PricingPlanItem,
    val: string | number
  ) => {
    setPricingDraft((prev) => ({
      ...prev,
      plans: prev.plans.map((pl, i) => {
        if (i !== idx) return pl;
        const updated = { ...pl, [field]: val };
        if (
          field === 'maxViberBots' ||
          field === 'maxTelegramBots' ||
          field === 'maxFacebookPages'
        ) {
          const v = Number(updated.maxViberBots ?? 2);
          const t = Number(updated.maxTelegramBots ?? 2);
          const fb = Number(updated.maxFacebookPages ?? 2);
          updated.maxBots = Math.max(1, v + t + fb);
        }
        if (field === 'priceText') {
          updated.priceAmount = parsePriceAmount(String(val));
        }
        return updated;
      }),
    }));
  };

  const removePlan = (idx: number) => {
    setPricingDraft((prev) => ({
      ...prev,
      plans: prev.plans.filter((_, i) => i !== idx),
    }));
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await savePricingConfig(pricingDraft);
      setFeedback({
        type: 'ok',
        text: 'Subscription Plans, Bot Limits & Caption settings saved successfully.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save pricing config',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Contact CRUD ---
  const openContactEditor = (c?: AdminContactRecord) => {
    if (c) {
      setEditingContact(c);
      setContactPlatform(c.platform);
      setContactName(c.contactName);
      setContactValue(c.value);
      setContactDesc(c.description || '');
      setContactActive(c.isActive);
    } else {
      setEditingContact(null);
      setContactPlatform('telegram');
      setContactName('');
      setContactValue('');
      setContactDesc('');
      setContactActive(true);
    }
    setContactEditorOpen(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await saveAdminContact(
        {
          id: editingContact?.id || `cnt_${Date.now().toString(36)}`,
          platform: contactPlatform,
          contactName: contactName.trim(),
          value: contactValue.trim(),
          description: contactDesc.trim(),
          isActive: contactActive,
          sortOrder: editingContact?.sortOrder ?? adminContacts.length,
        },
        !editingContact
      );
      setContactEditorOpen(false);
      setFeedback({
        type: 'ok',
        text: `${editingContact ? 'Updated' : 'Added'} support contact "${contactName.trim()}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save contact.',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Bot Health Check Actions ---
  const handleCheckSingleBot = async (botId: string) => {
    setBotCheckingId(botId);
    setFeedback(null);
    try {
      const report = await runBotHealthCheck(botId);
      setFeedback({
        type: report.healthStatus === 'connected' ? 'ok' : 'err',
        text: `Health Check: ${report.healthStatus.replace(/_/g, ' ').toUpperCase()}${
          report.errorDetails ? ` — ${report.errorDetails}` : ''
        }`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Bot health check failed.',
      });
    } finally {
      setBotCheckingId(null);
    }
  };

  const handleCheckAllBots = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const reports = await runAllBotsHealthCheck();
      const healthy = reports.filter((r) => r.healthStatus === 'connected').length;
      setFeedback({
        type: 'ok',
        text: `Completed health check on ${reports.length} bot(s): ${healthy} Connected.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Bulk health check failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Security Session Revoke ---
  const handleRevokeSession = async (sessionId: string, uid: string, email: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await revokeUserSession(sessionId, uid);
      setFeedback({
        type: 'ok',
        text: `Terminated active session for ${email}. They must sign in again.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to revoke session.',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- Maintenance Image Upload & Publish ---
  const handleMaintenanceUpload = async (
    target: 'logo' | 'bg',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMaintUploading(target);
    setFeedback(null);
    try {
      const url = await uploadImageAsset(
        file,
        target === 'logo' ? 'maintenance_logo' : 'maintenance_bg'
      );
      setMaintDraft((prev) =>
        target === 'logo' ? { ...prev, logoUrl: url } : { ...prev, backgroundImageUrl: url }
      );
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Image upload failed.',
      });
    } finally {
      setMaintUploading(null);
      e.target.value = '';
    }
  };

  const handleSaveMaintenance = async (e?: React.FormEvent, overrideEnabled?: boolean) => {
    if (e) e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const payload: MaintenanceConfigRecord =
        overrideEnabled !== undefined ? { ...maintDraft, enabled: overrideEnabled } : maintDraft;
      await saveMaintenanceConfig(payload);
      setMaintDraft(payload);
      setFeedback({
        type: 'ok',
        text: payload.enabled
          ? 'Maintenance Mode ENABLED & published — User access & User APIs are now paused.'
          : 'Maintenance Settings saved & Maintenance Mode is OFF.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to publish maintenance settings.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Responsive Tab Strip */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#FDE68A]">
              <ShieldCheck className="w-4 h-4" />
              <span>FOREVER BOT Administrator Control Center</span>
            </div>
            <h2 className="font-display text-lg font-bold text-[#FAF7F2]">
              SaaS Operations, Billing, Technical Health &amp; Security
            </h2>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-emerald-300 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3 py-1.5 whitespace-nowrap">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>Strict Customer Data Privacy Active</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#0B0608] border border-white/10 overflow-x-auto">
          {ADMIN_TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id === 'bot_health') void refreshAdminBots();
                  if (t.id === 'security') void refreshAdminSecurityData();
                  if (t.id === 'telegram_alerts') void refreshAdminTelegramNotifications();
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-gradient-to-r from-[#991B1B] to-[#B45309] text-white'
                    : 'text-[#C7B7B2] hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {t.id === 'payments' && overviewStats.pendingPayments > 0 && (
                  <span className="ml-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-mono text-[#FDE68A] tabular-nums">
                    {overviewStats.pendingPayments}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 flex items-center gap-2.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
              : 'border-red-500/40 bg-red-950/40 text-red-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Total Users</p>
              <p className="font-display text-2xl font-bold text-[#FAF7F2] tabular-nums">
                {overviewStats.totalUsers}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Active Users</p>
              <p className="font-display text-2xl font-bold text-emerald-400 tabular-nums">
                {overviewStats.activeUsers}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Expired / Unactivated</p>
              <p className="font-display text-2xl font-bold text-rose-400 tabular-nums">
                {overviewStats.expiredUsers}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Pending Payments</p>
              <p className="font-display text-2xl font-bold text-amber-300 tabular-nums">
                {overviewStats.pendingPayments}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Approved Payments</p>
              <p className="font-display text-2xl font-bold text-emerald-300 tabular-nums">
                {overviewStats.approvedPayments}
              </p>
            </div>
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Total Revenue ({pricingConfig.currency || 'MMK'})</p>
              <p className="font-display text-2xl font-bold text-[#FDE68A] tabular-nums">
                {overviewStats.totalRevenue.toLocaleString()}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Bot Technical Errors</p>
              <p className="font-display text-2xl font-bold text-rose-400 tabular-nums">
                {overviewStats.botErrors}
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Security Alerts</p>
              <p className="font-display text-2xl font-bold text-amber-400 tabular-nums">
                {overviewStats.securityAlerts}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Quick Pending Payments */}
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                  Pending Payment Approvals
                </h3>
                <button
                  type="button"
                  onClick={() => setTab('payments')}
                  className="text-xs text-[#FDE68A] hover:underline cursor-pointer"
                >
                  Open Payments &rarr;
                </button>
              </div>
              {paymentRequests.filter((p) => p.status === 'pending').length === 0 ? (
                <p className="text-xs text-[#9C8B86] py-6 text-center">
                  All submitted payment requests have been reviewed.
                </p>
              ) : (
                <div className="divide-y divide-white/10">
                  {paymentRequests
                    .filter((p) => p.status === 'pending')
                    .slice(0, 5)
                    .map((p) => (
                      <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-[#FAF7F2] truncate">{p.userEmail}</p>
                          <p className="text-[11px] text-[#9C8B86] truncate tabular-nums">
                            {p.subscriptionLevel} · {p.bankType} · {p.amount.toLocaleString()}{' '}
                            {p.currency || 'MMK'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setInspectPayment(p);
                            setReviewNote('');
                          }}
                          className="rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          Inspect &amp; Decide
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Recent Security Events */}
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                  Recent Security &amp; Session Alerts
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setTab('security');
                    void refreshAdminSecurityData();
                  }}
                  className="text-xs text-[#FDE68A] hover:underline cursor-pointer"
                >
                  Security Center &rarr;
                </button>
              </div>
              {securityEvents.length === 0 ? (
                <p className="text-xs text-[#9C8B86] py-6 text-center">
                  No security events recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-white/10">
                  {securityEvents.slice(0, 6).map((evt) => (
                    <div key={evt.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#FAF7F2] truncate">{evt.message}</p>
                        <p className="text-[11px] text-[#9C8B86] truncate">
                          {evt.type} · {evt.email || evt.ipAddress || 'system'}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded shrink-0 ${
                          evt.severity === 'critical'
                            ? 'bg-rose-950/70 text-rose-300 border border-rose-500/40'
                            : evt.severity === 'warning'
                            ? 'bg-amber-950/70 text-amber-200 border border-amber-500/40'
                            : 'bg-white/5 text-[#C7B7B2]'
                        }`}
                      >
                        {evt.severity}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USERS & EXPIRY (Preserved + Per-Platform Quotas) */}
      {tab === 'users' && (
        <div className="space-y-6">
          {!isSuperAdmin && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
              Full user directory listing is restricted to the Super Admin ({SUPER_ADMIN_EMAIL}).
            </div>
          )}

          {isSuperAdmin && (
            <form
              onSubmit={handlePreassignSubmit}
              className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4"
            >
              <div className="border-b border-white/10 pb-3">
                <h3 className="text-sm font-semibold text-[#FAF7F2]">
                  Pre-Assign Days &amp; Bot Quotas by Gmail
                </h3>
                <p className="text-xs text-[#9C8B86] mt-0.5">
                  အကောင့်ဝင်ပြီးသား User ကိုရော မဝင်ရသေးတဲ့ Gmail ကိုပါ ရက်နှင့် Viber/Telegram Bot Limit ကြိုတင်သတ်မှတ်နိုင်ပါသည်
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3">
                <div className="lg:col-span-2">
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    User Gmail Address
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="customer@gmail.com"
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Plan Name</label>
                  <input
                    type="text"
                    value={invitePlanName}
                    onChange={(e) => setInvitePlanName(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Days</label>
                  <input
                    type="number"
                    min={0}
                    max={3650}
                    disabled={inviteLifetime}
                    value={inviteDays}
                    onChange={(e) => setInviteDays(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white tabular-nums disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Max Viber</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={inviteMaxViber}
                    onChange={(e) => setInviteMaxViber(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Max TG</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={inviteMaxTg}
                    onChange={(e) => setInviteMaxTg(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Max FB</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={inviteMaxFb}
                    onChange={(e) => setInviteMaxFb(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white tabular-nums"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2 px-4 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    Assign
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {[7, 30, 90, 365].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setInviteLifetime(false);
                        setInviteDays(d);
                        setInvitePlanName(`${d} Days Plan`);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-white/15 bg-[#0B0608] text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer"
                    >
                      {d} Days
                    </button>
                  ))}
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#C7B7B2] cursor-pointer ml-2">
                    <input
                      type="checkbox"
                      checked={inviteLifetime}
                      onChange={(e) => setInviteLifetime(e.target.checked)}
                      className="accent-[#D4AF37]"
                    />
                    <span>Unlimited / Lifetime</span>
                  </label>
                </div>

                <input
                  type="text"
                  value={inviteNote}
                  onChange={(e) => setInviteNote(e.target.value)}
                  placeholder="Optional admin note..."
                  className="w-full sm:w-64 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              {preassignedUsers.length > 0 && (
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <p className="text-[11px] text-[#9C8B86]">
                    Pre-Assigned Gmail Rules ({preassignedUsers.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {preassignedUsers.map((inv) => (
                      <div
                        key={inv.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-1.5 text-xs"
                      >
                        <span className="text-[#FAF7F2]">{inv.email}</span>
                        <span className="text-[#FDE68A] tabular-nums">
                          {inv.isLifetime ? 'Unlimited' : `${inv.durationDays}d`} ·{' '}
                          {inv.maxViberBots ?? 2}V/{inv.maxTelegramBots ?? 2}T/{inv.maxFacebookPages ?? 2}FB
                        </span>
                        <button
                          type="button"
                          onClick={() => deletePreassignedUser(inv.id)}
                          aria-label="Remove preassigned email"
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </form>
          )}

          {isSuperAdmin && (
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-[#9C8B86] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search user email or name..."
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0608] border border-white/10">
                  {(['all', 'active', 'expired'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                        statusFilter === f
                          ? 'bg-[#991B1B] text-white'
                          : 'text-[#C7B7B2] hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {userRows.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#9C8B86]">
                  No users matched this filter yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[#9C8B86]">
                        <th className="py-2.5 pr-4 font-medium">User</th>
                        <th className="py-2.5 pr-4 font-medium">Role &amp; Quotas</th>
                        <th className="py-2.5 pr-4 font-medium">Status</th>
                        <th className="py-2.5 pr-4 font-medium">Expiry Date</th>
                        <th className="py-2.5 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {userRows.map(({ profile: u, sub }) => {
                        const isSelfSuper = u.email.toLowerCase() === SUPER_ADMIN_EMAIL;
                        const isEditing = editingUid === u.uid;
                        return (
                          <React.Fragment key={u.uid}>
                            <tr className="hover:bg-white/[0.02]">
                              <td className="py-3 pr-4">
                                <p className="font-medium text-[#FAF7F2]">
                                  {u.displayName || 'User'}
                                </p>
                                <p className="text-[11px] text-[#9C8B86]">{u.email}</p>
                              </td>
                              <td className="py-3 pr-4">
                                <p className="text-[#FDE68A] font-medium">
                                  {u.role === 'super_admin'
                                    ? 'Super Admin'
                                    : u.role === 'admin'
                                    ? 'Admin'
                                    : 'User'}
                                </p>
                                <p className="text-[11px] text-[#9C8B86] tabular-nums">
                                  {u.planName || 'Standard'} ·{' '}
                                  {sub.isAdmin
                                    ? 'Unlimited Channels'
                                    : `${sub.maxViberBots}V / ${sub.maxTelegramBots}T / ${sub.maxFacebookPages}FB`}
                                </p>
                              </td>
                              <td className="py-3 pr-4">
                                {sub.isUnlimited ? (
                                  <span className="text-emerald-400 font-medium">Unlimited</span>
                                ) : sub.active ? (
                                  <span className="text-emerald-400 font-medium tabular-nums">
                                    Active · {sub.daysRemaining}d left
                                  </span>
                                ) : (
                                  <span className="text-rose-400 font-medium">
                                    {sub.isPendingActivation ? 'Pending Days' : 'Expired'}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums">
                                {sub.isUnlimited
                                  ? 'No Expiry'
                                  : u.expiresAt
                                  ? new Date(u.expiresAt).toLocaleDateString()
                                  : 'Not Set'}
                              </td>
                              <td className="py-3 text-right">
                                {!isSelfSuper ? (
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleQuickAddDays(u, 7)}
                                      className="px-2 py-1 rounded border border-white/15 bg-[#0B0608] text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer"
                                    >
                                      +7d
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleQuickAddDays(u, 30)}
                                      className="px-2 py-1 rounded border border-white/15 bg-[#0B0608] text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer"
                                    >
                                      +30d
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => openCustomEditor(u)}
                                      className="px-2 py-1 rounded border border-white/15 bg-[#0B0608] text-[11px] text-white hover:border-[#D4AF37] cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <Calendar className="w-3 h-3" />
                                      <span>Edit / Bots</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleToggleLifetime(u)}
                                      title="Toggle Lifetime"
                                      className="px-2 py-1 rounded border border-white/15 bg-[#0B0608] text-[11px] text-emerald-300 hover:border-emerald-400 cursor-pointer"
                                    >
                                      <InfinityIcon className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleExpireNow(u)}
                                      title="Expire Now"
                                      className="px-2 py-1 rounded border border-rose-500/30 bg-rose-950/30 text-[11px] text-rose-300 hover:border-rose-400 cursor-pointer"
                                    >
                                      <Ban className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleToggleRole(u)}
                                      className="px-2 py-1 rounded border border-white/15 bg-[#0B0608] text-[11px] text-[#C7B7B2] hover:text-white cursor-pointer"
                                    >
                                      {u.role === 'admin' ? 'Set User' : 'Make Admin'}
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-[#9C8B86]">Primary Owner</span>
                                )}
                              </td>
                            </tr>
                            {isEditing && (
                              <tr className="bg-[#0B0608]/80">
                                <td colSpan={5} className="p-3">
                                  <div className="flex flex-wrap items-end gap-3">
                                    <div>
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        Expiry Date
                                      </label>
                                      <input
                                        type="date"
                                        value={customDate}
                                        onChange={(e) => setCustomDate(e.target.value)}
                                        className="rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        Viber Max
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        max={50}
                                        value={customMaxViber}
                                        onChange={(e) => setCustomMaxViber(Number(e.target.value))}
                                        className="w-20 rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        TG Max
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        max={50}
                                        value={customMaxTg}
                                        onChange={(e) => setCustomMaxTg(Number(e.target.value))}
                                        className="w-20 rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        FB Max
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        max={50}
                                        value={customMaxFb}
                                        onChange={(e) => setCustomMaxFb(Number(e.target.value))}
                                        className="w-20 rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        Plan Name
                                      </label>
                                      <input
                                        type="text"
                                        value={customPlan}
                                        onChange={(e) => setCustomPlan(e.target.value)}
                                        className="rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                                      />
                                    </div>
                                    <div className="flex-1 min-w-[160px]">
                                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                                        Note
                                      </label>
                                      <input
                                        type="text"
                                        value={customNote}
                                        onChange={(e) => setCustomNote(e.target.value)}
                                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveCustom(u)}
                                      disabled={busy}
                                      className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingUid(null)}
                                      className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-[#C7B7B2] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BANKS & PAYMENT APPROVALS */}
      {tab === 'payments' && (
        <div className="space-y-6">
          {/* Payment Approvals Queue */}
          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                  User Payment Requests ({paymentRequests.length})
                </h3>
                <p className="text-xs text-[#9C8B86]">
                  Approve နှိပ်မှသာ User Subscription Level, Expiration Date နှင့် Bot Quotas များ အလိုအလျောက် တက်ပါမည်။
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0608] border border-white/10">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setPaymentFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                      paymentFilter === f
                        ? 'bg-[#991B1B] text-white'
                        : 'text-[#C7B7B2] hover:text-white'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredPayments.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#9C8B86]">
                No {paymentFilter === 'all' ? '' : paymentFilter} payment submissions found.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[#9C8B86]">
                      <th className="py-2.5 pr-4 font-medium">User / Account ID</th>
                      <th className="py-2.5 pr-4 font-medium">Plan &amp; Duration</th>
                      <th className="py-2.5 pr-4 font-medium">Bank / Tx ID</th>
                      <th className="py-2.5 pr-4 font-medium">Amount</th>
                      <th className="py-2.5 pr-4 font-medium">Status</th>
                      <th className="py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[#FAF7F2]">{p.userEmail}</p>
                          <p className="text-[11px] text-[#9C8B86]">ID: {p.accountId}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <p className="text-[#FDE68A] font-medium">{p.subscriptionLevel}</p>
                          <p className="text-[11px] text-[#9C8B86] tabular-nums">
                            {p.durationDays ?? 30}d · {p.maxViberBots ?? 2}V / {p.maxTelegramBots ?? 2}T / {p.maxFacebookPages ?? 2}FB
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <p className="text-[#FAF7F2]">{p.bankType}</p>
                          <p className="font-mono text-[11px] text-[#9C8B86]">{p.transactionId}</p>
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#FDE68A] tabular-nums whitespace-nowrap">
                          {p.amount.toLocaleString()} {p.currency || 'MMK'}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                              p.status === 'approved'
                                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/40'
                                : p.status === 'rejected'
                                ? 'bg-rose-950/60 text-rose-300 border border-rose-500/40'
                                : 'bg-amber-950/60 text-amber-200 border border-amber-500/40'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectPayment(p);
                                setReviewNote(p.adminNote || '');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-1 text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Receipt</span>
                            </button>
                            {p.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handlePaymentDecision(p, 'approved')}
                                  className="rounded-lg bg-emerald-700 hover:bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handlePaymentDecision(p, 'rejected')}
                                  className="rounded-lg border border-rose-500/40 bg-rose-950/50 hover:bg-rose-900/60 px-2.5 py-1 text-[11px] font-semibold text-rose-200 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Bank Accounts Management */}
          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                  Bank &amp; Wallet Accounts ({bankAccounts.length})
                </h3>
                <p className="text-xs text-[#9C8B86]">
                  Wave Money, KBZPay, AYA Pay, CB Pay နှင့် Custom Bank များ ထည့်သွင်း/ပိတ်/ဖွင့်နိုင်ပါသည်
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {BANK_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => openBankEditor(undefined, preset)}
                    className="rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-1.5 text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer whitespace-nowrap"
                  >
                    + {preset}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => openBankEditor()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Custom Bank</span>
                </button>
              </div>
            </div>

            {bankAccounts.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#9C8B86]">
                No banks configured yet. Use quick buttons above to add KBZPay, Wave Money, AYA Pay, CB Pay, or Custom Bank.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {bankAccounts.map((bank) => (
                  <div
                    key={bank.id}
                    className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {bank.logoUrl ? (
                          <img
                            src={resolveApiUrl(bank.logoUrl)}
                            alt={bank.bankName}
                            referrerPolicy="no-referrer"
                            className="h-10 w-10 rounded-lg object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded-lg bg-[#1B0D12] border border-[#D4AF37]/30 flex items-center justify-center text-[#FDE68A] shrink-0">
                            <Landmark className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#FAF7F2] truncate">
                            {bank.bankName}
                          </p>
                          <p className="text-[11px] text-[#FDE68A] truncate">
                            {bank.subscriptionLevel} · {bank.price.toLocaleString()} MMK
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleBankAccount(bank.id, !bank.isActive)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer shrink-0 ${
                          bank.isActive
                            ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/40'
                            : 'bg-white/5 text-[#9C8B86] border border-white/10'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        <span>{bank.isActive ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>

                    <div className="text-xs border-t border-white/10 pt-2.5 space-y-1">
                      <p className="text-[#FAF7F2]">{bank.accountName}</p>
                      <p className="font-mono text-[#FDE68A]">{bank.accountNumber}</p>
                      {bank.caption && <p className="text-[11px] text-[#C7B7B2]">{bank.caption}</p>}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openBankEditor(bank)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-[#FAF7F2] hover:bg-white/5 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteBankAccount(bank.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SUBSCRIPTION MANAGEMENT */}
      {tab === 'pricing' && (
        <form onSubmit={handleSavePricing} className="space-y-6">
          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FDE68A]">
              <Tag className="w-4 h-4" />
              <span>Login &amp; Billing Caption Settings</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#C7B7B2] mb-1.5">Headline Title</label>
                <input
                  type="text"
                  required
                  value={pricingDraft.headline}
                  onChange={(e) => setPricingDraft((p) => ({ ...p, headline: e.target.value }))}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#C7B7B2] mb-1.5">Currency Label</label>
                <input
                  type="text"
                  value={pricingDraft.currency || 'MMK'}
                  onChange={(e) => setPricingDraft((p) => ({ ...p, currency: e.target.value }))}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#C7B7B2] mb-1.5">Main Promotional Caption</label>
              <textarea
                rows={3}
                required
                value={pricingDraft.caption}
                onChange={(e) => setPricingDraft((p) => ({ ...p, caption: e.target.value }))}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#C7B7B2] mb-1.5">Renewal / Contact Caption</label>
              <input
                type="text"
                value={pricingDraft.contactText || ''}
                onChange={(e) => setPricingDraft((p) => ({ ...p, contactText: e.target.value }))}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FDE68A]">
                <Clock className="w-4 h-4" />
                <span>Subscription Levels &amp; Bot Quotas ({pricingDraft.plans.length}/6)</span>
              </div>
              <button
                type="button"
                onClick={addPricingPlan}
                disabled={pricingDraft.plans.length >= 6}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37]/40 text-xs text-[#FDE68A] hover:bg-[#D4AF37]/10 cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Subscription Level</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {pricingDraft.plans.map((plan, idx) => (
                <div
                  key={plan.id}
                  className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#9C8B86]">Level #{idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => removePlan(idx)}
                      className="text-rose-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#C7B7B2] mb-1">Level Name</label>
                    <input
                      type="text"
                      value={plan.name}
                      onChange={(e) => updatePlanField(idx, 'name', e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#C7B7B2] mb-1">Price Text</label>
                      <input
                        type="text"
                        value={plan.priceText}
                        onChange={(e) => updatePlanField(idx, 'priceText', e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#C7B7B2] mb-1">Duration (Days)</label>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={plan.durationDays}
                        onChange={(e) =>
                          updatePlanField(idx, 'durationDays', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-2.5 py-1.5 text-xs text-white tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                        Max Viber
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={plan.maxViberBots ?? 2}
                        onChange={(e) =>
                          updatePlanField(idx, 'maxViberBots', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-2.5 py-1.5 text-xs text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                        Max TG
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={plan.maxTelegramBots ?? 2}
                        onChange={(e) =>
                          updatePlanField(idx, 'maxTelegramBots', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-2.5 py-1.5 text-xs text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#C7B7B2] mb-1">
                        Max FB Pages
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={plan.maxFacebookPages ?? 2}
                        onChange={(e) =>
                          updatePlanField(idx, 'maxFacebookPages', Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-2.5 py-1.5 text-xs text-white tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#C7B7B2] mb-1">Badge Label</label>
                    <input
                      type="text"
                      value={plan.badge || ''}
                      onChange={(e) => updatePlanField(idx, 'badge', e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#C7B7B2] mb-1">Features</label>
                    <textarea
                      rows={2}
                      value={plan.features}
                      onChange={(e) => updatePlanField(idx, 'features', e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                <span>Save Subscription Plans</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 5: CONTACT MANAGEMENT */}
      {tab === 'contacts' && (
        <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                Admin Support Contact Management ({adminContacts.length})
              </h3>
              <p className="text-xs text-[#9C8B86]">
                Viber, Telegram, Phone နှင့် Description များ ထည့်သွင်းစီမံပါ (ON ထားသော Contact များသာ User ဘက်တွင် ပြသပါမည်)
              </p>
            </div>
            <button
              type="button"
              onClick={() => openContactEditor()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Contact</span>
            </button>
          </div>

          {adminContacts.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#9C8B86]">
              No support contacts created yet. Click Add Contact to publish Viber, Telegram, or Phone support links.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {adminContacts.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-[#FDE68A]">
                        {c.platform}
                      </span>
                      <p className="text-sm font-semibold text-[#FAF7F2]">{c.contactName}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleAdminContact(c.id, !c.isActive)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                        c.isActive
                          ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/40'
                          : 'bg-white/5 text-[#9C8B86] border border-white/10'
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      <span>{c.isActive ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>

                  <p className="font-mono text-xs text-[#FDE68A] break-all">{c.value}</p>
                  {c.description && <p className="text-xs text-[#9C8B86]">{c.description}</p>}

                  <div className="flex justify-end gap-2 border-t border-white/10 pt-2.5">
                    <button
                      type="button"
                      onClick={() => openContactEditor(c)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-[#FAF7F2] hover:bg-white/5 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAdminContact(c.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: BOT HEALTH CHECK (Technical Only — ZERO Customer Data) */}
      {tab === 'bot_health' && (
        <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                Bot Technical Connection Health ({adminTechnicalBots.length})
              </h3>
              <p className="text-xs text-[#9C8B86]">
                Viber, Telegram နှင့် Facebook Page Technical Status များကိုသာ စစ်ဆေးပါသည် (Customer Data များ လုံးဝမပါဝင်ပါ)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0608] border border-white/10">
                {(['all', 'viber', 'telegram', 'facebook'] as const).map((plat) => (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => setBotPlatformFilter(plat)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium capitalize cursor-pointer ${
                      botPlatformFilter === plat
                        ? 'bg-[#991B1B] text-white'
                        : 'text-[#C7B7B2] hover:text-white'
                    }`}
                  >
                    {plat}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckAllBots}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Check All Connections</span>
              </button>
            </div>
          </div>

          {filteredTechnicalBots.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#9C8B86]">
              No registered bots available to inspect.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[#9C8B86]">
                    <th className="py-2.5 pr-4 font-medium">Bot &amp; Owner</th>
                    <th className="py-2.5 pr-4 font-medium">Platform &amp; Masked Token</th>
                    <th className="py-2.5 pr-4 font-medium">Technical Status</th>
                    <th className="py-2.5 pr-4 font-medium">Last Checked</th>
                    <th className="py-2.5 pr-4 font-medium">Error Details</th>
                    <th className="py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {filteredTechnicalBots.map((bot) => {
                    const meta = healthBadgeMeta(bot.healthStatus || bot.status);
                    const checking = botCheckingId === bot.id;
                    return (
                      <tr key={bot.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[#FAF7F2]">{bot.name}</p>
                          <p className="text-[11px] text-[#9C8B86]">
                            {bot.ownerEmail || bot.ownerUid}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <p className="uppercase text-[11px] font-semibold text-[#FDE68A]">
                            {bot.platform} · {bot.syncMode || 'webhook'}
                          </p>
                          <p className="font-mono text-[11px] text-[#9C8B86]">
                            {bot.tokenMasked || '****'}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${meta.cls}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums whitespace-nowrap">
                          {bot.lastCheckedAt
                            ? new Date(bot.lastCheckedAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Not Checked'}
                        </td>
                        <td className="py-3 pr-4 text-[11px] text-rose-200 max-w-[260px]">
                          {bot.healthErrorDetails || bot.lastError || '—'}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            disabled={checking || busy}
                            onClick={() => handleCheckSingleBot(bot.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
                            <span>Check Connection</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: SECURITY CENTER */}
      {tab === 'security' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#1B0D12] px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-[#FDE68A]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>
                Token Vault Security: All API keys and Bot Tokens are encrypted with AES-256-GCM at rest and strictly masked (`****`) in every response and UI table.
              </span>
            </div>
            <button
              type="button"
              onClick={() => refreshAdminSecurityData()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh Logs</span>
            </button>
          </div>

          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0608] border border-white/10">
                <button
                  type="button"
                  onClick={() => setSecuritySubTab('events')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    securitySubTab === 'events'
                      ? 'bg-[#991B1B] text-white'
                      : 'text-[#C7B7B2] hover:text-white'
                  }`}
                >
                  Security Events ({securityEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSecuritySubTab('sessions')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    securitySubTab === 'sessions'
                      ? 'bg-[#991B1B] text-white'
                      : 'text-[#C7B7B2] hover:text-white'
                  }`}
                >
                  Active Sessions ({userSessions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSecuritySubTab('audit')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    securitySubTab === 'audit'
                      ? 'bg-[#991B1B] text-white'
                      : 'text-[#C7B7B2] hover:text-white'
                  }`}
                >
                  Admin Audit Logs ({adminAuditLogs.length})
                </button>
              </div>

              {securitySubTab === 'events' && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={securityTypeFilter}
                    onChange={(e) =>
                      setSecurityTypeFilter(e.target.value as 'all' | SecurityEventType)
                    }
                    className="rounded-lg border border-white/15 bg-[#0B0608] px-3 py-1.5 text-xs text-white"
                  >
                    <option value="all">All Event Types</option>
                    <option value="login_success">Login Success</option>
                    <option value="login_failed">Failed Logins</option>
                    <option value="suspicious_activity">Suspicious Activity</option>
                    <option value="unauthorized_access">Unauthorized Access</option>
                    <option value="api_error">API Errors</option>
                    <option value="session_revoked">Session Revoked</option>
                    <option value="maintenance_blocked">Maintenance Blocks</option>
                  </select>
                  <input
                    type="text"
                    value={securitySearch}
                    onChange={(e) => setSecuritySearch(e.target.value)}
                    placeholder="Filter email / IP / route..."
                    className="rounded-lg border border-white/15 bg-[#0B0608] px-3 py-1.5 text-xs text-white"
                  />
                </div>
              )}
            </div>

            {securitySubTab === 'events' && (
              <div className="overflow-x-auto">
                {filteredSecurityEvents.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[#9C8B86]">
                    No matching security telemetry events found.
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[#9C8B86]">
                        <th className="py-2 pr-4 font-medium">Timestamp</th>
                        <th className="py-2 pr-4 font-medium">Type</th>
                        <th className="py-2 pr-4 font-medium">Actor / IP</th>
                        <th className="py-2 pr-4 font-medium">Message &amp; Route</th>
                        <th className="py-2 font-medium text-right">Severity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {filteredSecurityEvents.map((evt) => (
                        <tr key={evt.id}>
                          <td className="py-2.5 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums whitespace-nowrap">
                            {new Date(evt.createdAtIso).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[11px] text-[#FDE68A]">
                            {evt.type}
                          </td>
                          <td className="py-2.5 pr-4">
                            <p className="text-[#FAF7F2]">{evt.email || 'Anonymous'}</p>
                            <p className="font-mono text-[10px] text-[#9C8B86]">
                              {evt.ipAddress || '—'}
                            </p>
                          </td>
                          <td className="py-2.5 pr-4">
                            <p className="text-[#FAF7F2]">{evt.message}</p>
                            {evt.route && (
                              <p className="font-mono text-[10px] text-[#9C8B86]">{evt.route}</p>
                            )}
                          </td>
                          <td className="py-2.5 text-right">
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                evt.severity === 'critical'
                                  ? 'bg-rose-950/70 text-rose-300 border border-rose-500/40'
                                  : evt.severity === 'warning'
                                  ? 'bg-amber-950/70 text-amber-200 border border-amber-500/40'
                                  : 'bg-white/5 text-[#C7B7B2]'
                              }`}
                            >
                              {evt.severity}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {securitySubTab === 'sessions' && (
              <div className="overflow-x-auto">
                {userSessions.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[#9C8B86]">
                    No active user sessions recorded yet.
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[#9C8B86]">
                        <th className="py-2 pr-4 font-medium">Account</th>
                        <th className="py-2 pr-4 font-medium">IP &amp; Client</th>
                        <th className="py-2 pr-4 font-medium">Last Seen</th>
                        <th className="py-2 pr-4 font-medium">State</th>
                        <th className="py-2 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {userSessions.map((sess) => {
                        const isSelfSuper =
                          sess.email.toLowerCase() === SUPER_ADMIN_EMAIL;
                        return (
                          <tr key={sess.id}>
                            <td className="py-3 pr-4">
                              <p className="font-medium text-[#FAF7F2]">
                                {sess.displayName || sess.email}
                              </p>
                              <p className="text-[11px] text-[#9C8B86]">{sess.email}</p>
                            </td>
                            <td className="py-3 pr-4">
                              <p className="font-mono text-[11px] text-[#FDE68A]">
                                {sess.ipAddress || 'unknown'}
                              </p>
                              <p className="text-[10px] text-[#9C8B86] max-w-[260px] truncate">
                                {sess.userAgent || 'Browser'}
                              </p>
                            </td>
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums whitespace-nowrap">
                              {new Date(sess.lastSeenAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </td>
                            <td className="py-3 pr-4">
                              {sess.isRevoked ? (
                                <span className="text-rose-300 font-semibold">Revoked</span>
                              ) : (
                                <span className="text-emerald-300 font-semibold">Active</span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              {!sess.isRevoked && !isSelfSuper ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    handleRevokeSession(sess.id, sess.uid, sess.email)
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/60 cursor-pointer whitespace-nowrap"
                                >
                                  <LogOut className="w-3 h-3" />
                                  <span>Terminate Session</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#7D6C67]">
                                  {isSelfSuper ? 'Protected Admin' : 'Closed'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {securitySubTab === 'audit' && (
              <div className="overflow-x-auto">
                {adminAuditLogs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[#9C8B86]">
                    No admin audit trail entries recorded yet.
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[#9C8B86]">
                        <th className="py-2 pr-4 font-medium">Time</th>
                        <th className="py-2 pr-4 font-medium">Admin Actor</th>
                        <th className="py-2 pr-4 font-medium">Action</th>
                        <th className="py-2 font-medium">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {adminAuditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums whitespace-nowrap">
                            {new Date(log.createdAtIso).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="py-2.5 pr-4 text-[#FAF7F2]">{log.actorEmail}</td>
                          <td className="py-2.5 pr-4 font-mono text-[11px] text-[#FDE68A]">
                            {log.action}
                          </td>
                          <td className="py-2.5 text-[#C7B7B2]">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 8: WEBSITE MAINTENANCE MODE + LIVE PREVIEW */}
      {tab === 'maintenance' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Customizer Form */}
          <form
            onSubmit={(e) => handleSaveMaintenance(e)}
            className="xl:col-span-6 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4"
          >
            {/* Master Switch */}
            <div
              className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                maintDraft.enabled
                  ? 'border-amber-400/50 bg-amber-950/35'
                  : 'border-white/15 bg-[#0B0608]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <ShieldAlert
                  className={`w-5 h-5 ${
                    maintDraft.enabled ? 'text-amber-300' : 'text-[#9C8B86]'
                  }`}
                />
                <div>
                  <p className="text-sm font-semibold text-[#FAF7F2]">
                    Website Maintenance Mode: {maintDraft.enabled ? 'ON' : 'OFF'}
                  </p>
                  <p className="text-[11px] text-[#9C8B86]">
                    ON လုပ်ပါက User Website နှင့် User API များ ပိတ်သွားပြီး Admin Dashboard ပုံမှန်အလုပ်လုပ်မည်
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveMaintenance(undefined, !maintDraft.enabled)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  maintDraft.enabled
                    ? 'bg-emerald-700 hover:bg-emerald-600 text-white'
                    : 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                <span>{maintDraft.enabled ? 'Turn OFF Now' : 'Turn ON Now'}</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#C7B7B2] mb-1">Main Caption</label>
                <input
                  type="text"
                  required
                  value={maintDraft.mainCaption}
                  onChange={(e) =>
                    setMaintDraft((p) => ({ ...p, mainCaption: e.target.value }))
                  }
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-[#C7B7B2] mb-1">Subtitle</label>
                <input
                  type="text"
                  value={maintDraft.subtitle}
                  onChange={(e) =>
                    setMaintDraft((p) => ({ ...p, subtitle: e.target.value }))
                  }
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-[#C7B7B2] mb-1">Description</label>
                <textarea
                  rows={3}
                  value={maintDraft.description}
                  onChange={(e) =>
                    setMaintDraft((p) => ({ ...p, description: e.target.value }))
                  }
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>

              {/* Uploads: Logo + Background Image */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/10 bg-[#0B0608] p-3 space-y-2">
                  <label className="block text-[11px] text-[#C7B7B2]">
                    Maintenance Logo / Image
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-2.5 py-1.5 text-[11px] text-[#FDE68A] cursor-pointer">
                      <Upload className="w-3 h-3" />
                      <span>{maintUploading === 'logo' ? 'Uploading...' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => handleMaintenanceUpload('logo', e)}
                        className="hidden"
                      />
                    </label>
                    {maintDraft.logoUrl && (
                      <button
                        type="button"
                        onClick={() => setMaintDraft((p) => ({ ...p, logoUrl: '' }))}
                        className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#0B0608] p-3 space-y-2">
                  <label className="block text-[11px] text-[#C7B7B2]">
                    Background Image (Optional)
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 px-2.5 py-1.5 text-[11px] text-[#FDE68A] cursor-pointer">
                      <Upload className="w-3 h-3" />
                      <span>{maintUploading === 'bg' ? 'Uploading...' : 'Upload BG'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => handleMaintenanceUpload('bg', e)}
                        className="hidden"
                      />
                    </label>
                    {maintDraft.backgroundImageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setMaintDraft((p) => ({ ...p, backgroundImageUrl: '' }))
                        }
                        className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Colors */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    Background Color
                  </label>
                  <input
                    type="color"
                    value={maintDraft.backgroundColor || '#0B0608'}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, backgroundColor: e.target.value }))
                    }
                    className="h-9 w-full rounded-lg border border-white/15 bg-[#0B0608] px-1 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Text Color</label>
                  <input
                    type="color"
                    value={maintDraft.textColor || '#FAF7F2'}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, textColor: e.target.value }))
                    }
                    className="h-9 w-full rounded-lg border border-white/15 bg-[#0B0608] px-1 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Button Color</label>
                  <input
                    type="color"
                    value={maintDraft.buttonColor || '#D97706'}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, buttonColor: e.target.value }))
                    }
                    className="h-9 w-full rounded-lg border border-white/15 bg-[#0B0608] px-1 cursor-pointer"
                  />
                </div>
              </div>

              {/* CTA Button */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Button Action</label>
                  <select
                    value={maintDraft.buttonAction}
                    onChange={(e) =>
                      setMaintDraft((p) => ({
                        ...p,
                        buttonAction: e.target.value as MaintenanceButtonAction,
                      }))
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-2 text-xs text-white"
                  >
                    <option value="reload">Refresh Page</option>
                    <option value="link">Open Custom Link</option>
                    <option value="contact_telegram">Open Telegram</option>
                    <option value="contact_viber">Open Viber</option>
                    <option value="none">Hide Button</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Button Text</label>
                  <input
                    type="text"
                    value={maintDraft.buttonText}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, buttonText: e.target.value }))
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">Button Link</label>
                  <input
                    type="text"
                    value={maintDraft.buttonLink || ''}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, buttonLink: e.target.value }))
                    }
                    placeholder="https://..."
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-2 text-xs text-white"
                  />
                </div>
              </div>

              {/* Viber / Telegram Contact & Schedule */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    Viber Contact (Optional)
                  </label>
                  <input
                    type="text"
                    value={maintDraft.viberContact || ''}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, viberContact: e.target.value }))
                    }
                    placeholder="+959..."
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    Telegram Contact (Optional)
                  </label>
                  <input
                    type="text"
                    value={maintDraft.telegramContact || ''}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, telegramContact: e.target.value }))
                    }
                    placeholder="@admin"
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    Maintenance Start Time
                  </label>
                  <input
                    type="datetime-local"
                    value={maintDraft.startTime || ''}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, startTime: e.target.value }))
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B7B2] mb-1">
                    Expected Completion Time
                  </label>
                  <input
                    type="datetime-local"
                    value={maintDraft.expectedEndTime || ''}
                    onChange={(e) =>
                      setMaintDraft((p) => ({ ...p, expectedEndTime: e.target.value }))
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || maintUploading !== null}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>Save &amp; Publish Maintenance Page</span>
            </button>
          </form>

          {/* Live Preview */}
          <div className="xl:col-span-6 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#FDE68A] px-1">
              <span className="font-semibold">Live Maintenance Page Preview</span>
              <span className="text-[11px] text-[#9C8B86]">Updates as you type</span>
            </div>
            <MaintenanceView config={maintDraft} previewMode />
          </div>
        </div>
      )}

      {/* TAB 9: TELEGRAM OWNER NOTIFICATION ACCESS & USAGE CONTROL */}
      {tab === 'telegram_alerts' && (
        <div className="space-y-6">
          {/* Global Master Switch Card */}
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140A0D] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#FAF7F2]">
                  Telegram Owner Notification Master Control
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    adminTelegramNotifications?.globalEnabled !== false
                      ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                      : 'border-rose-500/40 bg-rose-950/50 text-rose-300'
                  }`}
                >
                  {adminTelegramNotifications?.globalEnabled !== false
                    ? 'Active Globally'
                    : 'Paused Globally'}
                </span>
              </div>
              <p className="text-xs text-[#9C8B86] leading-relaxed">
                Telegram Owner ထံ စာရောက်သည့် Function ကို တစ်ကမ္ဘာလုံး အတိုင်းအတာဖြင့် ခွင့်ပြု /
                ပိတ်ထားနိုင်သည် — ဘယ် User တွေ သုံးနေလဲ ကြည့်နိုင်ပြီး User တစ်ဦးချင်းစီကိုလည်း ခွင့်ပြုမယ် /
                ပိတ်မယ် ထိန်းချုပ်နိုင်ပါသည်။ (Customer စာသားနှင့် Privacy Data များ လုံးဝမပါဝင်ပါ)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await refreshAdminTelegramNotifications();
                  setBusy(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2 text-xs font-medium text-[#C7B7B2] hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const next = adminTelegramNotifications?.globalEnabled === false;
                  setBusy(true);
                  setFeedback(null);
                  try {
                    await setGlobalTelegramNotifyEnabled(next);
                    setFeedback({
                      type: 'ok',
                      text: next
                        ? 'Telegram Owner Notification enabled globally for allowed users.'
                        : 'Telegram Owner Notification paused globally across all users.',
                    });
                  } catch (err) {
                    setFeedback({
                      type: 'err',
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Failed to update global Telegram Owner Notification setting.',
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer transition ${
                  adminTelegramNotifications?.globalEnabled !== false
                    ? 'border border-rose-500/40 bg-rose-950/45 text-rose-200 hover:bg-rose-900/50'
                    : 'bg-gradient-to-r from-emerald-700 to-emerald-500 text-white hover:brightness-110'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                <span>
                  {adminTelegramNotifications?.globalEnabled !== false
                    ? 'Pause Globally (ပိတ်မယ်)'
                    : 'Allow Globally (ခွင့်ပြုမယ်)'}
                </span>
              </button>
            </div>
          </div>

          {/* Summary KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Total Users</p>
              <p className="font-display text-2xl font-bold text-[#FAF7F2] tabular-nums">
                {adminTelegramNotifications?.summary.totalUsers ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-500/25 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Actively Using (ON)</p>
              <p className="font-display text-2xl font-bold text-emerald-400 tabular-nums">
                {adminTelegramNotifications?.summary.activelyUsing ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Linked Telegram Accounts</p>
              <p className="font-display text-2xl font-bold text-[#FDE68A] tabular-nums">
                {adminTelegramNotifications?.summary.linkedCount ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-rose-500/25 bg-[#140A0D] p-4 space-y-1">
              <p className="text-xs text-[#9C8B86]">Blocked by Admin</p>
              <p className="font-display text-2xl font-bold text-rose-400 tabular-nums">
                {adminTelegramNotifications?.summary.blockedCount ?? 0}
              </p>
            </div>
          </div>

          {/* Search & Filters + User List */}
          <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Users' },
                    { id: 'using', label: 'Actively Using' },
                    { id: 'linked', label: 'Linked' },
                    { id: 'blocked', label: 'Blocked by Admin' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTgNotifyFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                      tgNotifyFilter === f.id
                        ? 'bg-[#D4AF37]/20 text-[#FDE68A] border border-[#D4AF37]/40'
                        : 'bg-[#0B0608] text-[#9C8B86] border border-white/10 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-[#9C8B86] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={tgNotifySearch}
                  onChange={(e) => setTgNotifySearch(e.target.value)}
                  placeholder="Search email, Chat ID, @handle..."
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-9 pr-3 py-2 text-xs text-white placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
            </div>

            {filteredTgNotifyUsers.length === 0 ? (
              <p className="text-xs text-[#9C8B86] py-8 text-center">
                No matching users found for Telegram Owner Notification status.
              </p>
            ) : (
              <div className="divide-y divide-white/10">
                {filteredTgNotifyUsers.map((u) => (
                  <div
                    key={u.uid}
                    className="py-4 flex flex-wrap items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#FAF7F2] truncate">{u.email}</span>
                        {u.planName && (
                          <span className="rounded border border-white/15 bg-[#0B0608] px-2 py-0.5 text-[10px] text-[#C7B7B2]">
                            {u.planName}
                          </span>
                        )}
                        {u.isUsing ? (
                          <span className="rounded border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            Using Now (ON)
                          </span>
                        ) : u.isLinked ? (
                          <span className="rounded border border-amber-500/40 bg-amber-950/50 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                            Linked (OFF)
                          </span>
                        ) : (
                          <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-[#9C8B86]">
                            Not Linked
                          </span>
                        )}
                        {!u.allowedByAdmin && (
                          <span className="rounded border border-rose-500/40 bg-rose-950/60 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                            Disabled by Admin
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#9C8B86]">
                        <span>
                          Target:{' '}
                          <span className="font-mono text-[#E5D5CF]">
                            {u.telegramChatId || '—'}
                          </span>
                          {u.telegramUsername ? ` (${u.telegramUsername})` : ''}
                        </span>
                        <span>
                          Delivery Bot:{' '}
                          <span className="text-[#FDE68A]">
                            {u.deliveryBotName || 'Auto / None'}
                          </span>
                        </span>
                        <span className="tabular-nums">
                          Connected TG Bots: <strong className="text-[#FAF7F2]">{u.connectedTelegramBots}</strong>
                        </span>
                        <span className="tabular-nums">
                          Sent Alerts: <strong className="text-[#FAF7F2]">{u.sentCount}</strong>
                          {u.lastSentAt
                            ? ` · Last: ${new Date(u.lastSentAt).toLocaleString()}`
                            : ''}
                        </span>
                      </div>

                      {u.lastError && (
                        <p className="text-[11px] text-rose-300 truncate">
                          Last Delivery Error: {u.lastError}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setFeedback(null);
                          const nextAllowed = !u.allowedByAdmin;
                          try {
                            await setUserTelegramNotifyAllowed(u.uid, nextAllowed);
                            setFeedback({
                              type: 'ok',
                              text: nextAllowed
                                ? `Allowed Telegram Owner Notification for ${u.email}.`
                                : `Disabled Telegram Owner Notification for ${u.email}.`,
                            });
                          } catch (err) {
                            setFeedback({
                              type: 'err',
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to update user permission.',
                            });
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer transition disabled:opacity-50 ${
                          u.allowedByAdmin
                            ? 'border border-rose-500/40 bg-rose-950/40 text-rose-200 hover:bg-rose-900/50'
                            : 'border border-emerald-500/40 bg-emerald-950/40 text-emerald-200 hover:bg-emerald-900/50'
                        }`}
                      >
                        {u.allowedByAdmin ? (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            <span>Disable (ပိတ်မယ်)</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Allow (ခွင့်ပြုမယ်)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PAYMENT SCREENSHOT INSPECTION & APPROVAL MODAL */}
      {inspectPayment && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="max-w-xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#FDE68A]">
                  Inspect Payment Request
                </h3>
                <p className="text-xs text-[#9C8B86]">{inspectPayment.userEmail}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectPayment(null)}
                className="p-1 text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs rounded-xl border border-white/10 bg-[#0B0608] p-3.5">
              <div>
                <p className="text-[#9C8B86]">Subscription Level</p>
                <p className="font-semibold text-[#FDE68A]">
                  {inspectPayment.subscriptionLevel}
                </p>
              </div>
              <div>
                <p className="text-[#9C8B86]">Amount</p>
                <p className="font-semibold text-[#FAF7F2] tabular-nums">
                  {inspectPayment.amount.toLocaleString()} {inspectPayment.currency || 'MMK'}
                </p>
              </div>
              <div>
                <p className="text-[#9C8B86]">Bank Type</p>
                <p className="text-[#FAF7F2]">{inspectPayment.bankType}</p>
              </div>
              <div>
                <p className="text-[#9C8B86]">Transaction ID</p>
                <p className="font-mono text-[#FAF7F2]">{inspectPayment.transactionId}</p>
              </div>
              <div className="col-span-2">
                <p className="text-[#9C8B86]">Sender Account ID</p>
                <p className="text-[#FAF7F2]">{inspectPayment.accountId}</p>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0B0608] p-2 flex items-center justify-center max-h-[340px] overflow-auto">
              <SecureAssetImage
                src={inspectPayment.screenshotUrl}
                alt="Payment screenshot proof"
                className="max-h-[320px] w-auto object-contain rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs text-[#C7B7B2] mb-1">
                Admin Note (Optional — shown to User)
              </label>
              <input
                type="text"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="e.g., Verified receipt / Invalid transaction reference"
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2 text-xs text-white"
              />
            </div>

            {inspectPayment.status === 'pending' ? (
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handlePaymentDecision(inspectPayment, 'rejected')}
                  className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 cursor-pointer"
                >
                  Reject Payment
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handlePaymentDecision(inspectPayment, 'approved')}
                  className="rounded-xl bg-gradient-to-r from-emerald-700 to-emerald-500 px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
                >
                  Approve &amp; Upgrade Level
                </button>
              </div>
            ) : (
              <p className="text-xs text-right text-[#9C8B86] capitalize">
                Decision already finalized: {inspectPayment.status}
              </p>
            )}
          </div>
        </div>
      )}

      {/* BANK ACCOUNT ADD/EDIT MODAL */}
      {bankEditorOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBank}
            className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-base font-bold text-[#FDE68A]">
                {editingBank ? `Edit ${editingBank.bankName}` : 'Add Bank / Wallet Account'}
              </h3>
              <button
                type="button"
                onClick={() => setBankEditorOpen(false)}
                className="p-1 text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Bank Name</label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Wave Money / KBZPay / AYA Pay"
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Bank Logo Upload</label>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-2 text-xs text-[#FDE68A] cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{bankUploading ? 'Uploading...' : 'Upload Logo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleBankLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {bankLogoUrl && (
                    <img
                      src={bankLogoUrl}
                      alt="Bank logo preview"
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded object-cover border border-white/15"
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Account Name</label>
                <input
                  type="text"
                  required
                  value={bankAccountName}
                  onChange={(e) => setBankAccountName(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Account Number</label>
                <input
                  type="text"
                  required
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Subscription Level</label>
                <input
                  type="text"
                  value={bankSubLevel}
                  onChange={(e) => setBankSubLevel(e.target.value)}
                  placeholder="Pro Monthly (30 Days)"
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B7B2] mb-1">Price (MMK)</label>
                <input
                  type="number"
                  min={0}
                  value={bankPrice}
                  onChange={(e) => setBankPrice(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">Caption</label>
              <input
                type="text"
                value={bankCaption}
                onChange={(e) => setBankCaption(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">Payment Instructions</label>
              <textarea
                rows={2}
                value={bankInstructions}
                onChange={(e) => setBankInstructions(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#FAF7F2] cursor-pointer">
              <input
                type="checkbox"
                checked={bankActive}
                onChange={(e) => setBankActive(e.target.checked)}
                className="accent-[#D4AF37]"
              />
              <span>Visible to Users (Active ON)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBankEditorOpen(false)}
                className="px-4 py-2 rounded-xl border border-white/15 text-xs text-[#C7B7B2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || bankUploading}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white cursor-pointer"
              >
                {editingBank ? 'Update Bank' : 'Save Bank'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CONTACT ADD/EDIT MODAL */}
      {contactEditorOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveContact}
            className="max-w-md w-full rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-base font-bold text-[#FDE68A]">
                {editingContact ? 'Edit Support Contact' : 'Add Support Contact'}
              </h3>
              <button
                type="button"
                onClick={() => setContactEditorOpen(false)}
                className="p-1 text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">Platform</label>
              <select
                value={contactPlatform}
                onChange={(e) => setContactPlatform(e.target.value as ContactPlatform)}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
              >
                <option value="telegram">Telegram</option>
                <option value="viber">Viber</option>
                <option value="phone">Phone</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">Contact Name</label>
              <input
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="e.g., Forever Bot Billing Support"
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">
                Handle / Phone Number / URL
              </label>
              <input
                type="text"
                required
                value={contactValue}
                onChange={(e) => setContactValue(e.target.value)}
                placeholder="@admin or +959..."
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs font-mono text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#C7B7B2] mb-1">Description</label>
              <textarea
                rows={2}
                value={contactDesc}
                onChange={(e) => setContactDesc(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3 py-2 text-xs text-white"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#FAF7F2] cursor-pointer">
              <input
                type="checkbox"
                checked={contactActive}
                onChange={(e) => setContactActive(e.target.checked)}
                className="accent-[#D4AF37]"
              />
              <span>Show to Users (Active ON)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setContactEditorOpen(false)}
                className="px-4 py-2 rounded-xl border border-white/15 text-xs text-[#C7B7B2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white cursor-pointer"
              >
                {editingContact ? 'Update Contact' : 'Save Contact'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
