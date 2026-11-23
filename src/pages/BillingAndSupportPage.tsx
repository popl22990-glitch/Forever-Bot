import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Landmark,
  Upload,
  CheckCircle2,
  AlertCircle,
  Clock,
  Copy,
  Check,
  PhoneCall,
  Send,
  MessageCircle,
  Eye,
  X,
  Bot,
  Calendar,
  Sparkles,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { SecureAssetImage } from '../components/SecureAssetImage';
import { resolveApiUrl } from '../lib/apiClient';
import { DEFAULT_MAX_FACEBOOK_PAGES, parsePriceAmount } from '../lib/subscription';
import type { BankAccountRecord, PricingPlanItem } from '../types';

export const BillingAndSupportPage: React.FC = () => {
  const {
    user,
    userProfile,
    subscriptionStatus,
    pricingConfig,
    bankAccounts,
    paymentRequests,
    adminContacts,
    bots,
    uploadImageAsset,
    submitPaymentRequest,
  } = useStore();

  const activeBanks = useMemo(
    () => bankAccounts.filter((b) => b.isActive),
    [bankAccounts]
  );
  const activeContacts = useMemo(
    () => adminContacts.filter((c) => c.isActive),
    [adminContacts]
  );
  const myPayments = useMemo(
    () => paymentRequests.filter((p) => p.uid === user?.uid),
    [paymentRequests, user?.uid]
  );

  const latestPayment = myPayments[0];
  const currentPaymentStatus =
    latestPayment?.status || userProfile?.lastPaymentStatus || 'none';

  const viberCount = bots.filter((b) => b.platform === 'viber').length;
  const telegramCount = bots.filter((b) => b.platform === 'telegram').length;
  const facebookCount = bots.filter((b) => b.platform === 'facebook').length;

  const firstPlan = pricingConfig.plans[0];
  const [selectedPlanId, setSelectedPlanId] = useState<string>(firstPlan?.id || '');
  const [selectedBankId, setSelectedBankId] = useState<string>(activeBanks[0]?.id || '');
  const [customBankType, setCustomBankType] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>(() => {
    const initial = firstPlan ? parsePriceAmount(firstPlan.priceAmount ?? firstPlan.priceText) : 10000;
    return initial > 0 ? String(initial) : '10000';
  });
  const [accountId, setAccountId] = useState<string>(user?.email || '');
  const [transactionId, setTransactionId] = useState<string>('');
  const [screenshotUrl, setScreenshotUrl] = useState<string>('');

  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const selectedPlan: PricingPlanItem | undefined =
    pricingConfig.plans.find((p) => p.id === selectedPlanId) || pricingConfig.plans[0];

  const selectedBank: BankAccountRecord | undefined =
    activeBanks.find((b) => b.id === selectedBankId) || activeBanks[0];

  const handleSelectPlan = (plan: PricingPlanItem) => {
    setSelectedPlanId(plan.id);
    const numericPrice = parsePriceAmount(plan.priceAmount ?? plan.priceText);
    if (numericPrice > 0) {
      setAmountInput(String(numericPrice));
    }
    setFeedback(null);
  };

  const handleSelectBank = (bank: BankAccountRecord) => {
    setSelectedBankId(bank.id);
    setCustomBankType('');
    if (bank.price > 0) {
      setAmountInput(String(bank.price));
    }
    const matchingPlan = pricingConfig.plans.find(
      (p) => p.name.toLowerCase() === bank.subscriptionLevel.toLowerCase()
    );
    if (matchingPlan) {
      setSelectedPlanId(matchingPlan.id);
    }
    setFeedback(null);
  };

  const handleCopyText = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleScreenshotPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setFeedback(null);
    try {
      const assetUrl = await uploadImageAsset(file, 'payment_screenshot');
      setScreenshotUrl(assetUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Screenshot upload failed.',
      });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const parsedAmount = Math.round(Number(amountInput));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      setFeedback({ type: 'err', text: 'Please enter a valid payment amount (>= 1).' });
      return;
    }

    const bankTypeLabel = selectedBank?.bankName || customBankType.trim();
    if (!bankTypeLabel) {
      setFeedback({ type: 'err', text: 'Please select a payment bank or enter Bank Type.' });
      return;
    }

    if (!accountId.trim()) {
      setFeedback({ type: 'err', text: 'Please enter your Account ID or sender name.' });
      return;
    }

    if (!transactionId.trim()) {
      setFeedback({ type: 'err', text: 'Please enter your payment Transaction ID.' });
      return;
    }

    if (!screenshotUrl) {
      setFeedback({ type: 'err', text: 'Please upload your payment receipt screenshot.' });
      return;
    }

    setSubmitting(true);
    try {
      await submitPaymentRequest({
        accountId: accountId.trim(),
        amount: parsedAmount,
        bankId: selectedBank?.id || '',
        bankType: bankTypeLabel,
        transactionId: transactionId.trim(),
        screenshotUrl,
        subscriptionLevelId: selectedPlan?.id || '',
        subscriptionLevel: selectedPlan?.name || 'Custom Plan',
      });
      setTransactionId('');
      setScreenshotUrl('');
      setFeedback({
        type: 'ok',
        text: 'Payment request submitted with status Pending. Your subscription level will upgrade automatically once an Administrator approves your payment.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to submit payment request.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (iso?: string) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  };

  return (
    <div className="space-y-6">
      {/* 1. Current Subscription & Quota Overview */}
      <div className="rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-br from-[#1B0D12] via-[#140A0D] to-[#0B0608] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-[#FDE68A]">
              <Sparkles className="w-4 h-4 text-[#D4AF37]" />
              <span>Subscription &amp; Billing Status</span>
            </div>
            <h2 className="font-display text-xl font-bold text-[#FAF7F2]">
              {subscriptionStatus.planName || 'Unactivated'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                subscriptionStatus.active
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                  : 'border-red-500/40 bg-red-950/40 text-red-300'
              }`}
            >
              {subscriptionStatus.isAdmin
                ? 'Admin Unlimited'
                : subscriptionStatus.isUnlimited
                ? 'Lifetime Active'
                : subscriptionStatus.active
                ? 'Account Active'
                : subscriptionStatus.isPendingActivation
                ? 'Pending Activation'
                : 'Expired'}
            </span>

            <span
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize whitespace-nowrap ${
                currentPaymentStatus === 'approved'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                  : currentPaymentStatus === 'pending'
                  ? 'border-amber-500/40 bg-amber-950/40 text-amber-200'
                  : currentPaymentStatus === 'rejected'
                  ? 'border-rose-500/40 bg-rose-950/40 text-rose-300'
                  : 'border-white/15 bg-[#0B0608] text-[#C7B7B2]'
              }`}
            >
              Payment: {currentPaymentStatus}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 text-xs">
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86]">Current Level</p>
            <p className="font-semibold text-[#FDE68A] truncate">
              {subscriptionStatus.planName}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Start Date</span>
            </p>
            <p className="font-mono text-[#FAF7F2] tabular-nums">
              {formatDate(subscriptionStatus.planStartDate)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Expiration Date</span>
            </p>
            <p className="font-mono text-[#FAF7F2] tabular-nums">
              {subscriptionStatus.isUnlimited
                ? 'Unlimited'
                : formatDate(subscriptionStatus.expiresAt)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Remaining Days</span>
            </p>
            <p className="font-display text-lg font-bold text-[#FAF7F2] tabular-nums">
              {subscriptionStatus.isUnlimited
                ? '∞'
                : `${subscriptionStatus.daysRemaining} Days`}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Bot className="w-3.5 h-3.5 text-purple-300" />
              <span>Viber Bot Quota</span>
            </p>
            <p className="font-display text-lg font-bold text-[#FAF7F2] tabular-nums">
              {viberCount} /{' '}
              {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxViberBots}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Bot className="w-3.5 h-3.5 text-sky-300" />
              <span>Telegram Bot Quota</span>
            </p>
            <p className="font-display text-lg font-bold text-[#FAF7F2] tabular-nums">
              {telegramCount} /{' '}
              {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxTelegramBots}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B0608]/80 p-3.5 space-y-1">
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Bot className="w-3.5 h-3.5 text-blue-400" />
              <span>Facebook Page Quota</span>
            </p>
            <p className="font-display text-lg font-bold text-[#FAF7F2] tabular-nums">
              {facebookCount} /{' '}
              {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxFacebookPages}
            </p>
          </div>
        </div>
      </div>

      {/* 2. Subscription Packages */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-[#FDE68A]">
              Available Subscription Levels
            </h3>
            <p className="text-xs text-[#9C8B86]">
              Select a Subscription Level below to auto-fill the payment form.
            </p>
          </div>
          <span className="text-xs text-[#9C8B86]">{pricingConfig.currency || 'MMK'}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {pricingConfig.plans.map((plan) => {
            const isSelected = selectedPlan?.id === plan.id;
            const vMax = plan.maxViberBots ?? Math.ceil((plan.maxBots ?? 4) / 2);
            const tMax = plan.maxTelegramBots ?? Math.floor((plan.maxBots ?? 4) / 2);
            const fbMax = plan.maxFacebookPages ?? DEFAULT_MAX_FACEBOOK_PAGES;
            return (
              <div
                key={plan.id}
                onClick={() => handleSelectPlan(plan)}
                className={`rounded-2xl border p-5 space-y-3 transition cursor-pointer ${
                  isSelected
                    ? 'border-[#D4AF37] bg-[#1D0E14]'
                    : 'border-white/10 bg-[#140A0D] hover:border-[#D4AF37]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-display text-sm font-bold text-[#FAF7F2]">
                    {plan.name}
                  </h4>
                  {plan.badge && (
                    <span className="text-[11px] font-semibold text-[#FDE68A] whitespace-nowrap">
                      {plan.badge}
                    </span>
                  )}
                </div>

                <p className="font-display text-2xl font-bold text-[#FDE68A] tabular-nums">
                  {plan.priceText}
                </p>

                <div className="text-xs text-[#C7B7B2] tabular-nums space-y-1">
                  <p>Duration: {plan.durationDays} Days</p>
                  <p>
                    Channel Limits: {vMax} Viber · {tMax} Telegram · {fbMax} Facebook
                  </p>
                </div>

                <p className="text-xs text-[#9C8B86] border-t border-white/10 pt-2.5 leading-relaxed">
                  {plan.features}
                </p>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectPlan(plan);
                  }}
                  className={`w-full py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    isSelected
                      ? 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
                      : 'border border-white/15 bg-[#0B0608] text-[#FDE68A] hover:border-[#D4AF37]/50'
                  }`}
                >
                  {isSelected ? 'Selected Plan' : 'Choose Plan'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Active Bank Accounts + Payment Submission Form */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Active Banks */}
        <div className="xl:col-span-5 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#D4AF37]" />
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                Payment Bank Accounts
              </h3>
            </div>
            <span className="text-[11px] text-[#9C8B86] tabular-nums">
              {activeBanks.length} Active
            </span>
          </div>

          {activeBanks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0608] p-6 text-center text-xs text-[#9C8B86]">
              No active bank accounts have been published by the Administrator yet. Contact support below for manual transfer details.
            </div>
          ) : (
            <div className="space-y-3">
              {activeBanks.map((bank) => {
                const isSelected = selectedBank?.id === bank.id;
                return (
                  <div
                    key={bank.id}
                    onClick={() => handleSelectBank(bank)}
                    className={`rounded-xl border p-4 space-y-2.5 transition cursor-pointer ${
                      isSelected
                        ? 'border-[#D4AF37] bg-[#1B0D12]'
                        : 'border-white/10 bg-[#0B0608] hover:border-[#D4AF37]/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {bank.logoUrl ? (
                          <img
                            src={resolveApiUrl(bank.logoUrl)}
                            alt={bank.bankName}
                            referrerPolicy="no-referrer"
                            className="h-10 w-10 rounded-lg object-cover border border-white/15 bg-[#140A0D] shrink-0"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded-lg bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shrink-0">
                            <Landmark className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#FAF7F2] truncate">
                            {bank.bankName}
                          </p>
                          <p className="text-[11px] text-[#FDE68A] truncate">
                            {bank.subscriptionLevel} ·{' '}
                            <span className="tabular-nums">
                              {bank.priceText || `${bank.price.toLocaleString()} MMK`}
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#9C8B86] truncate">
                          {bank.accountName}
                        </p>
                        <p className="font-mono font-semibold text-[#FAF7F2] tabular-nums">
                          {bank.accountNumber}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyText(bank.id, bank.accountNumber);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1 text-[11px] text-[#FDE68A] hover:bg-white/5 cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        {copiedId === bank.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    {bank.caption && (
                      <p className="text-xs text-[#E5D5CF]">{bank.caption}</p>
                    )}
                    {bank.instructions && (
                      <p className="text-[11px] text-[#9C8B86] leading-relaxed">
                        {bank.instructions}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Payment Submission Form */}
        <form
          onSubmit={handleSubmitPayment}
          className="xl:col-span-7 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <CreditCard className="w-4 h-4 text-[#D4AF37]" />
            <div>
              <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
                Submit Payment Confirmation
              </h3>
              <p className="text-xs text-[#9C8B86]">
                ငွေလွှဲပြီးပါက အချက်အလက်နှင့် Screenshot တင်သွင်းပါ (Admin စစ်ဆေး Approve လုပ်မှ Level တက်ပါမည်)
              </p>
            </div>
          </div>

          {feedback && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2 ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                  : 'border-red-500/40 bg-red-950/40 text-red-200'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                Subscription Level
              </label>
              <select
                value={selectedPlan?.id || ''}
                onChange={(e) => {
                  const plan = pricingConfig.plans.find((p) => p.id === e.target.value);
                  if (plan) handleSelectPlan(plan);
                }}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
              >
                {pricingConfig.plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.priceText} ({p.durationDays}d)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                Bank Type
              </label>
              {activeBanks.length > 0 ? (
                <select
                  value={selectedBank?.id || ''}
                  onChange={(e) => {
                    const bank = activeBanks.find((b) => b.id === e.target.value);
                    if (bank) handleSelectBank(bank);
                  }}
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                >
                  {activeBanks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bankName} ({b.accountNumber})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={customBankType}
                  onChange={(e) => setCustomBankType(e.target.value)}
                  placeholder="e.g., KBZPay / Wave Money / AYA Pay"
                  className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                Amount ({pricingConfig.currency || 'MMK'})
              </label>
              <input
                type="number"
                required
                min={1}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white tabular-nums focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                Account ID (Sender Name / Account / Email)
              </label>
              <input
                type="text"
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="Your sending account or email"
                className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              Transaction ID / Reference Number
            </label>
            <input
              type="text"
              required
              value={transactionId}
              onChange={(e) => setTransactionId(e.target.value)}
              placeholder="e.g., KBZ-010099882211"
              className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-xs font-mono text-white focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              Payment Screenshot
            </label>
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 rounded-xl border border-dashed border-[#D4AF37]/35 bg-[#0B0608] p-4">
              <label className="inline-flex items-center gap-2 rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-4 py-2 text-xs font-semibold text-[#FDE68A] hover:bg-[#7F1D1D]/30 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading ? 'Uploading...' : 'Upload Screenshot'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleScreenshotPick}
                  disabled={uploading}
                  className="hidden"
                />
              </label>

              {screenshotUrl ? (
                <div className="flex items-center gap-3">
                  <div className="h-14 w-14 rounded-lg overflow-hidden border border-white/15 shrink-0">
                    <SecureAssetImage
                      src={screenshotUrl}
                      alt="Uploaded payment receipt"
                      className="w-full h-full object-cover cursor-pointer"
                      onClick={() => setPreviewUrl(screenshotUrl)}
                    />
                  </div>
                  <div className="text-xs space-y-0.5">
                    <p className="text-emerald-300 font-medium">Screenshot attached</p>
                    <button
                      type="button"
                      onClick={() => setPreviewUrl(screenshotUrl)}
                      className="text-[11px] text-[#FDE68A] hover:underline cursor-pointer"
                    >
                      Click to inspect
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#9C8B86]">
                  PNG, JPG, WEBP receipt image required for Administrator verification.
                </p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || uploading}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs sm:text-sm font-semibold text-white hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Submitting Payment...' : 'Submit Payment Request'}
          </button>
        </form>
      </div>

      {/* 4. My Payment History */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
            My Payment Submissions ({myPayments.length})
          </h3>
        </div>

        {myPayments.length === 0 ? (
          <p className="text-xs text-[#9C8B86] py-6 text-center">
            No payment requests submitted yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[#9C8B86]">
                  <th className="py-2.5 pr-4 font-medium">Date</th>
                  <th className="py-2.5 pr-4 font-medium">Level</th>
                  <th className="py-2.5 pr-4 font-medium">Bank / Tx ID</th>
                  <th className="py-2.5 pr-4 font-medium">Amount</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Admin Note</th>
                  <th className="py-2.5 font-medium text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {myPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 pr-4 font-mono text-[11px] text-[#C7B7B2] tabular-nums whitespace-nowrap">
                      {p.createdAtIso
                        ? new Date(p.createdAtIso).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="py-3 pr-4 font-medium text-[#FAF7F2]">
                      {p.subscriptionLevel}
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
                    <td className="py-3 pr-4 text-[#C7B7B2] max-w-[200px] truncate">
                      {p.adminNote || '—'}
                    </td>
                    <td className="py-3 text-right">
                      {p.screenshotUrl ? (
                        <button
                          type="button"
                          onClick={() => setPreviewUrl(p.screenshotUrl)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0608] px-2.5 py-1 text-[11px] text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 5. Active Admin Support Contacts */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-[#D4AF37]" />
            <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
              Official Admin Support Contacts
            </h3>
          </div>
          <span className="text-[11px] text-[#9C8B86] tabular-nums">
            {activeContacts.length} Active
          </span>
        </div>

        {activeContacts.length === 0 ? (
          <p className="text-xs text-[#9C8B86]">
            {pricingConfig.contactText ||
              'Support contact details will appear here once published by the Administrator.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {activeContacts.map((cnt) => (
              <div
                key={cnt.id}
                className="rounded-xl border border-white/10 bg-[#0B0608] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FDE68A] capitalize">
                    {cnt.platform === 'telegram' ? (
                      <Send className="w-3.5 h-3.5 text-sky-300" />
                    ) : cnt.platform === 'viber' ? (
                      <MessageCircle className="w-3.5 h-3.5 text-purple-300" />
                    ) : (
                      <PhoneCall className="w-3.5 h-3.5 text-emerald-300" />
                    )}
                    <span>{cnt.contactName}</span>
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-[#9C8B86]">
                    {cnt.platform}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#140A0D] px-3 py-2 text-xs">
                  <span className="font-mono text-[#FAF7F2] truncate">{cnt.value}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(cnt.id, cnt.value)}
                    className="text-[#FDE68A] hover:text-white cursor-pointer shrink-0"
                  >
                    {copiedId === cnt.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {cnt.description && (
                  <p className="text-[11px] text-[#9C8B86] leading-relaxed">
                    {cnt.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Receipt Image Modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="text-xs font-semibold text-[#FDE68A]">
                Payment Receipt Screenshot
              </span>
              <button
                type="button"
                onClick={() => setPreviewUrl(null)}
                className="p-1 text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto rounded-xl bg-[#0B0608] flex items-center justify-center p-2">
              <SecureAssetImage
                src={previewUrl}
                alt="Payment screenshot"
                className="max-h-[65vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
