import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ShieldCheck,
  MessageSquare,
  Send,
  GitBranch,
  Bot,
  AlertCircle,
  Check,
  PhoneCall,
  MessageCircle,
  ArrowLeft,
  Wrench,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';
import { resolveApiUrl } from '../lib/apiClient';
import { useStore } from '../context/StoreContext';
import { MaintenanceView } from './MaintenanceView';

export const LoginGate: React.FC = () => {
  const {
    pricingConfig,
    maintenanceConfig,
    adminContacts,
    sessionRevokedNotice,
    clearSessionRevokedNotice,
  } = useStore();

  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adminSignInOverride, setAdminSignInOverride] = useState(false);

  const activeContacts = adminContacts.filter((c) => c.isActive);

  if (maintenanceConfig.enabled && !adminSignInOverride) {
    return (
      <MaintenanceView
        config={maintenanceConfig}
        onAdminSignIn={() => setAdminSignInOverride(true)}
      />
    );
  }

  const reportAuthFailure = (reason: string) => {
    fetch(resolveApiUrl('/api/security/report-auth'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'login_failed', reason }),
    }).catch(() => {});
  };

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setError(null);
    clearSessionRevokedNotice();
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        const msg =
          'Browser popup ကို ပိတ်ထားပါသည်။ Browser popup ခွင့်ပြုပြီး ထပ်မံဝင်ရောက်ပါ။';
        setError(msg);
        reportAuthFailure('auth/popup-blocked');
      } else if (code === 'auth/popup-closed-by-user') {
        const msg = 'Google Sign-In window ကို ပိတ်လိုက်ပါသည်။ ထပ်မံကြိုးစားပါ။';
        setError(msg);
        reportAuthFailure('auth/popup-closed-by-user');
      } else {
        const msg = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
        setError(msg);
        reportAuthFailure(code || msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0608] text-[#FAF7F2] flex flex-col justify-between">
      {/* Optional Maintenance Admin Login Banner */}
      {maintenanceConfig.enabled && adminSignInOverride && (
        <div className="bg-amber-950/70 border-b border-amber-400/40 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Wrench className="w-3.5 h-3.5 text-amber-300" />
            <span>
              Maintenance Mode is ACTIVE — Regular User workspaces are paused. Sign in with an Administrator account to manage the system.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAdminSignInOverride(false)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300/40 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-900/40 cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>Return to Maintenance Notice</span>
          </button>
        </div>
      )}

      {/* Top Header */}
      <header className="h-16 px-6 lg:px-12 border-b border-[#D4AF37]/20 bg-[#11080B] flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center font-display font-bold text-sm text-white">
            FB
          </div>
          <span className="font-display text-lg font-bold tracking-tight bg-gradient-to-r from-[#FAF7F2] via-[#FDE68A] to-[#D4AF37] bg-clip-text text-transparent">
            FOREVER BOT
          </span>
        </div>

        <div className="hidden md:flex items-center gap-6 text-xs text-[#C7B7B2]">
          <span className="whitespace-nowrap">Viber &amp; Telegram SaaS</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Unified Support Inbox</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">Broadcast &amp; Flow Builder</span>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={signingIn}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:opacity-95 transition cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {signingIn ? 'Signing in...' : 'Sign In'}
        </button>
      </header>

      {/* Main Hero + Price & Caption Grid */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-6 lg:px-12 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Caption + Pricing Tiers */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-3">
            <p className="text-xs font-medium text-[#FDE68A]">
              Viber &amp; Telegram Multi-Bot Platform
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#FAF7F2] text-balance leading-tight">
              {pricingConfig.headline}
            </h1>
            <p className="text-sm sm:text-base text-[#D6C7C2] leading-relaxed max-w-2xl">
              {pricingConfig.caption}
            </p>
          </div>

          {/* Core Capabilities Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <Bot className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">Tiered Bot Slots</p>
              <p className="text-[11px] text-[#9C8B86]">Viber &amp; Telegram Quotas</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <MessageSquare className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">Real-Time Inbox</p>
              <p className="text-[11px] text-[#9C8B86]">Audio Alerts + Media</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <Send className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">Broadcast</p>
              <p className="text-[11px] text-[#9C8B86]">Rate-Limited Queue</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <GitBranch className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">Flow Builder</p>
              <p className="text-[11px] text-[#9C8B86]">Auto-Reply Nodes</p>
            </div>
          </div>

          {/* Pricing Section */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-[#FDE68A]">
                Subscription Plans &amp; Pricing
              </h2>
              <span className="text-xs text-[#9C8B86]">
                {pricingConfig.currency || 'MMK'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {pricingConfig.plans.map((plan) => {
                const vMax = plan.maxViberBots ?? Math.ceil((plan.maxBots ?? 4) / 2);
                const tMax = plan.maxTelegramBots ?? Math.floor((plan.maxBots ?? 4) / 2);
                return (
                  <div
                    key={plan.id}
                    className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#FDE68A]">
                        <span className="font-medium truncate">{plan.name}</span>
                        {plan.badge && (
                          <span className="text-[11px] font-semibold text-[#D4AF37] shrink-0">
                            {plan.badge}
                          </span>
                        )}
                      </div>
                      <p className="font-display text-2xl font-bold text-[#FAF7F2] tabular-nums">
                        {plan.priceText}
                      </p>
                      <p className="text-xs text-[#9C8B86] tabular-nums">
                        {plan.durationDays} Days · {vMax} Viber + {tMax} Telegram Bots
                      </p>
                    </div>

                    <p className="text-xs text-[#D6C7C2] leading-relaxed border-t border-white/10 pt-3">
                      {plan.features}
                    </p>
                  </div>
                );
              })}
            </div>

            {pricingConfig.contactText && (
              <div className="rounded-xl border border-[#D4AF37]/20 bg-[#160B0F] px-4 py-3 text-xs text-[#FDE68A]">
                {pricingConfig.contactText}
              </div>
            )}

            {activeContacts.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {activeContacts.map((cnt) => (
                  <div
                    key={cnt.id}
                    className="rounded-xl border border-white/10 bg-[#140A0D] px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#FDE68A] flex items-center gap-1.5">
                        {cnt.platform === 'telegram' ? (
                          <Send className="w-3.5 h-3.5 text-sky-300" />
                        ) : cnt.platform === 'viber' ? (
                          <MessageCircle className="w-3.5 h-3.5 text-purple-300" />
                        ) : (
                          <PhoneCall className="w-3.5 h-3.5 text-emerald-300" />
                        )}
                        <span className="truncate">{cnt.contactName}</span>
                      </p>
                      <p className="font-mono text-[#FAF7F2] truncate mt-0.5">{cnt.value}</p>
                      {cnt.description && (
                        <p className="text-[11px] text-[#9C8B86] truncate mt-0.5">
                          {cnt.description}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: Login Card */}
        <aside className="lg:col-span-5">
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140A0D] p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#FAF7F2]">
                Account Sign In
              </h2>
              <p className="text-xs sm:text-sm text-[#C7B7B2] leading-relaxed">
                သင့် Google (Gmail) အကောင့်ဖြင့် ဝင်ရောက်ပြီး Viber နှင့် Telegram Bot များကို စီမံခန့်ခွဲပါ။
              </p>
            </div>

            {sessionRevokedNotice && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>{sessionRevokedNotice}</span>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={signingIn}
              className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-3"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                />
              </svg>
              <span>{signingIn ? 'Signing in with Google...' : 'Sign in with Google'}</span>
            </button>

            <div className="space-y-2.5 pt-2 border-t border-white/10 text-xs text-[#C7B7B2]">
              <div className="flex items-start gap-2">
                <Check className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>အသုံးပြုရက် (Days) အတွင်း Inbox စာပြန်ခြင်း၊ Auto-Reply နှင့် Broadcast အပြည့်အဝ သုံးနိုင်ပါမည်</span>
              </div>
              <div className="flex items-start gap-2">
                <Check className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>ငွေလွှဲ Screenshot တင်၍ Admin Approve ဖြစ်ပြီးသည်နှင့် Plan Level ချက်ချင်း တက်ပါမည်</span>
              </div>
            </div>
          </div>
        </aside>
      </main>

      <footer className="px-6 lg:px-12 py-4 border-t border-white/10 text-xs text-[#9C8B86] flex flex-col sm:flex-row items-center justify-between gap-2">
        <span>FOREVER BOT · Professional Customer Service SaaS</span>
        <span>Secure Firebase Authentication &amp; Real-Time Cloud Sync</span>
      </footer>
    </div>
  );
};
