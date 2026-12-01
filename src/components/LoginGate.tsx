import React, { useEffect, useRef, useState } from 'react';
import {
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import {
  ShieldCheck,
  MessageSquare,
  Send,
  GitBranch,
  Bot,
  AlertCircle,
  Check,
  CheckCircle2,
  PhoneCall,
  MessageCircle,
  ArrowLeft,
  Wrench,
  Mail,
  Lock,
  User,
  KeyRound,
  RefreshCw,
  Server,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  checkApiHealth,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  isApiReachabilityError,
  parseApiJson,
  publicFetch,
  setApiBaseUrlOverride,
} from '../lib/apiClient';
import { useStore } from '../context/StoreContext';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';
import { MaintenanceView } from './MaintenanceView';

type AuthMode = 'login' | 'register' | 'register_otp' | 'forgot' | 'verify_existing';

interface AuthApiResponse {
  ok?: boolean;
  code?: string;
  error?: string;
  retryAfterSeconds?: number;
  resendCooldownSeconds?: number;
  expiresInSeconds?: number;
  uid?: string;
  email?: string;
  customToken?: string | null;
  needsPasswordSignIn?: boolean;
}

export const LoginGate: React.FC = () => {
  const {
    pricingConfig,
    maintenanceConfig,
    adminContacts,
    sessionRevokedNotice,
    clearSessionRevokedNotice,
    unverifiedEmail,
    clearUnverifiedEmail,
  } = useStore();
  const { t, tf } = useLanguage();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [busyAction, setBusyAction] = useState<'none' | 'email' | 'google' | 'otp' | 'reset'>('none');
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [adminSignInOverride, setAdminSignInOverride] = useState(false);
  const [showApiFix, setShowApiFix] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getApiBaseUrlOverride() || getApiBaseUrl());
  const [apiFixBusy, setApiFixBusy] = useState(false);

  const emailInputRef = useRef<HTMLInputElement>(null);

  const activeContacts = adminContacts.filter((c) => c.isActive);
  const isBusy = busyAction !== 'none';

  useEffect(() => {
    if (unverifiedEmail) {
      setEmail(unverifiedEmail);
      setOtpCode('');
      setMode('verify_existing');
      setError(null);
      setInfoNotice(tf(t.auth.unverifiedNotice, { email: unverifiedEmail }));
    }
  }, [unverifiedEmail, t.auth.unverifiedNotice, tf]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  if (maintenanceConfig.enabled && !adminSignInOverride) {
    return (
      <MaintenanceView
        config={maintenanceConfig}
        onAdminSignIn={() => setAdminSignInOverride(true)}
      />
    );
  }

  const reportAuthFailure = (reason: string) => {
    publicFetch('/api/security/report-auth', {
      method: 'POST',
      body: JSON.stringify({ event: 'login_failed', reason }),
    }).catch(() => {});
  };

  const mapAuthCodeToMessage = (code: string | undefined, retryAfter?: number, fallback?: string): string => {
    switch (code) {
      case 'INVALID_EMAIL':
      case 'auth/invalid-email':
        return t.auth.errInvalidEmail;
      case 'WEAK_PASSWORD':
      case 'auth/weak-password':
        return t.auth.errWeakPassword;
      case 'PASSWORD_MISMATCH':
        return t.auth.errPasswordMismatch;
      case 'auth/popup-blocked':
        return t.auth.errPopupBlocked;
      case 'auth/popup-closed-by-user':
        return t.auth.errPopupClosed;
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return t.auth.errInvalidCreds;
      case 'auth/too-many-requests':
        return t.auth.errTooManyRequests;
      case 'auth/account-exists-with-different-credential':
        return t.auth.errAccountDifferentCred;
      case 'EMAIL_ALREADY_EXISTS':
      case 'auth/email-already-in-use':
        return t.auth.errEmailAlreadyInUse;
      case 'EMAIL_EXISTS_GOOGLE':
        return t.auth.errEmailExistsGoogle;
      case 'auth/user-disabled':
        return t.auth.errUserDisabled;
      case 'auth/network-request-failed':
        return t.auth.errNetworkFailed;
      case 'auth/operation-not-allowed':
        return t.auth.errOperationNotAllowed;
      case 'SMTP_NOT_CONFIGURED':
        return t.auth.errSmtpNotConfigured;
      case 'SMTP_SEND_FAILED':
        return t.auth.errSmtpSendFailed;
      case 'FIREBASE_ADMIN_IAM_REQUIRED':
        return t.auth.errAdminIamRequired;
      case 'INVALID_OTP_FORMAT':
        return t.auth.errOtpRequired;
      case 'INVALID_OTP':
        return t.auth.errOtpInvalid;
      case 'OTP_EXPIRED':
        return t.auth.errOtpExpired;
      case 'OTP_NOT_FOUND':
        return t.auth.errOtpNotFound;
      case 'OTP_TOO_MANY_ATTEMPTS':
        return t.auth.errOtpTooManyAttempts;
      case 'RESEND_COOLDOWN':
        return tf(t.auth.errResendCooldown, { seconds: retryAfter || 60 });
      case 'USER_NOT_FOUND':
        return t.auth.errUserNotFound;
      case 'ALREADY_VERIFIED':
        return t.auth.errAlreadyVerified;
      default:
        return fallback || t.auth.errGenericSignIn;
    }
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoNotice(null);
    setShowApiFix(false);
    if (nextMode !== 'verify_existing') {
      clearUnverifiedEmail();
    }
  };

  const handleTestOrResetApiUrl = async (resetToSameOrigin: boolean) => {
    setApiFixBusy(true);
    setError(null);
    setInfoNotice(null);
    try {
      if (resetToSameOrigin) {
        setApiBaseUrlOverride('');
        setApiUrlInput(getApiBaseUrl());
      } else {
        const saved = setApiBaseUrlOverride(apiUrlInput);
        setApiUrlInput(saved || getApiBaseUrl());
      }
      const health = await checkApiHealth();
      if (health.ok) {
        setShowApiFix(false);
        setInfoNotice(t.auth.apiConnectedOk);
      } else {
        setShowApiFix(true);
        setError(health.error || t.auth.errNetworkFailed);
      }
    } catch (err) {
      setShowApiFix(true);
      setError(err instanceof Error ? err.message : t.auth.errNetworkFailed);
    } finally {
      setApiFixBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setBusyAction('google');
    setError(null);
    setInfoNotice(null);
    clearSessionRevokedNotice();
    clearUnverifiedEmail();
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = mapAuthCodeToMessage(code, undefined, err instanceof Error ? err.message : undefined);
      setError(msg);
      reportAuthFailure(code || msg);
    } finally {
      setBusyAction('none');
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t.auth.errInvalidEmail);
      return;
    }
    if (password.length < 6) {
      setError(t.auth.errWeakPassword);
      return;
    }

    setBusyAction('email');
    setError(null);
    setInfoNotice(null);
    clearSessionRevokedNotice();
    clearUnverifiedEmail();

    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      if (cred.user && !cred.user.emailVerified) {
        setOtpCode('');
        setMode('verify_existing');
        setInfoNotice(tf(t.auth.unverifiedNotice, { email: cleanEmail }));
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = mapAuthCodeToMessage(code, undefined, err instanceof Error ? err.message : undefined);
      setError(msg);
      reportAuthFailure(code || msg);
    } finally {
      setBusyAction('none');
    }
  };

  const handleSendRegisterCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t.auth.errInvalidEmail);
      return;
    }
    if (password.length < 6) {
      setError(t.auth.errWeakPassword);
      return;
    }
    if (password !== confirmPassword) {
      setError(t.auth.errPasswordMismatch);
      return;
    }

    setBusyAction('otp');
    setError(null);
    setInfoNotice(null);
    setShowApiFix(false);
    clearSessionRevokedNotice();

    try {
      const res = await publicFetch('/api/auth/register/send-code', {
        method: 'POST',
        body: JSON.stringify({
          email: cleanEmail,
          password,
          confirmPassword,
        }),
      });
      const json = await parseApiJson<AuthApiResponse>(res);
      if (!res.ok || !json.ok) {
        if (json.retryAfterSeconds && json.retryAfterSeconds > 0) {
          setResendCooldown(json.retryAfterSeconds);
        }
        const msg = mapAuthCodeToMessage(json.code, json.retryAfterSeconds, json.error);
        setError(msg);
        return;
      }

      setMode('register_otp');
      setOtpCode('');
      setResendCooldown(json.resendCooldownSeconds || 60);
      setInfoNotice(tf(t.auth.codeSentNotice, { email: cleanEmail }));
    } catch (err) {
      if (isApiReachabilityError(err)) {
        setApiUrlInput(getApiBaseUrlOverride() || getApiBaseUrl());
        setShowApiFix(true);
      }
      setError(err instanceof Error ? err.message : t.auth.errNetworkFailed);
    } finally {
      setBusyAction('none');
    }
  };

  const handleVerifyRegisterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = otpCode.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError(t.auth.errOtpRequired);
      return;
    }

    setBusyAction('otp');
    setError(null);
    setInfoNotice(null);
    setShowApiFix(false);

    try {
      const res = await publicFetch('/api/auth/register/verify-code', {
        method: 'POST',
        body: JSON.stringify({
          email: cleanEmail,
          code: cleanOtp,
          password,
          displayName: displayName.trim(),
        }),
      });
      const json = await parseApiJson<AuthApiResponse>(res);
      if (!res.ok || !json.ok) {
        setError(mapAuthCodeToMessage(json.code, json.retryAfterSeconds, json.error));
        return;
      }

      clearUnverifiedEmail();
      if (json.customToken) {
        await signInWithCustomToken(auth, json.customToken);
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      if (isApiReachabilityError(err)) {
        setApiUrlInput(getApiBaseUrlOverride() || getApiBaseUrl());
        setShowApiFix(true);
      }
      const code = (err as { code?: string })?.code || '';
      setError(mapAuthCodeToMessage(code, undefined, err instanceof Error ? err.message : undefined));
    } finally {
      setBusyAction('none');
    }
  };

  const handleSendExistingVerifyCode = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t.auth.errInvalidEmail);
      return;
    }

    setBusyAction('otp');
    setError(null);
    setInfoNotice(null);
    setShowApiFix(false);

    try {
      const res = await publicFetch('/api/auth/verification/send-code', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail }),
      });
      const json = await parseApiJson<AuthApiResponse>(res);
      if (!res.ok || !json.ok) {
        if (json.retryAfterSeconds && json.retryAfterSeconds > 0) {
          setResendCooldown(json.retryAfterSeconds);
        }
        setError(mapAuthCodeToMessage(json.code, json.retryAfterSeconds, json.error));
        return;
      }

      setResendCooldown(json.resendCooldownSeconds || 60);
      setInfoNotice(tf(t.auth.codeSentNotice, { email: cleanEmail }));
    } catch (err) {
      if (isApiReachabilityError(err)) {
        setApiUrlInput(getApiBaseUrlOverride() || getApiBaseUrl());
        setShowApiFix(true);
      }
      setError(err instanceof Error ? err.message : t.auth.errNetworkFailed);
    } finally {
      setBusyAction('none');
    }
  };

  const handleVerifyExistingOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = otpCode.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError(t.auth.errOtpRequired);
      return;
    }

    setBusyAction('otp');
    setError(null);
    setInfoNotice(null);
    setShowApiFix(false);

    try {
      const res = await publicFetch('/api/auth/verification/verify-code', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, code: cleanOtp }),
      });
      const json = await parseApiJson<AuthApiResponse>(res);
      if (!res.ok || !json.ok) {
        setError(mapAuthCodeToMessage(json.code, json.retryAfterSeconds, json.error));
        return;
      }

      clearUnverifiedEmail();
      if (password.length >= 6) {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      } else {
        setMode('login');
        setInfoNotice(t.auth.errAlreadyVerified);
      }
    } catch (err) {
      if (isApiReachabilityError(err)) {
        setApiUrlInput(getApiBaseUrlOverride() || getApiBaseUrl());
        setShowApiFix(true);
      }
      const code = (err as { code?: string })?.code || '';
      setError(mapAuthCodeToMessage(code, undefined, err instanceof Error ? err.message : undefined));
    } finally {
      setBusyAction('none');
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError(t.auth.errInvalidEmail);
      return;
    }

    setBusyAction('reset');
    setError(null);
    setInfoNotice(null);

    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoNotice(tf(t.auth.resetSentMsg, { email: cleanEmail }));
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      setError(mapAuthCodeToMessage(code, undefined, err instanceof Error ? err.message : undefined));
    } finally {
      setBusyAction('none');
    }
  };

  const focusAuthCard = () => {
    emailInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    emailInputRef.current?.focus();
  };

  const cardTitle =
    mode === 'register' || mode === 'register_otp'
      ? t.auth.registerTitle
      : mode === 'forgot'
      ? t.auth.forgotTitle
      : mode === 'verify_existing'
      ? t.auth.verifyTitle
      : t.auth.loginTitle;

  const cardSubtitle =
    mode === 'register'
      ? t.auth.registerDesc
      : mode === 'register_otp' || mode === 'verify_existing'
      ? tf(t.auth.verifyDesc, { email: email.trim().toLowerCase() || '...' })
      : mode === 'forgot'
      ? t.auth.forgotDesc
      : t.auth.loginDesc;

  return (
    <div className="min-h-screen bg-[#0B0608] text-[#FAF7F2] flex flex-col justify-between">
      {/* Optional Maintenance Admin Login Banner */}
      {maintenanceConfig.enabled && adminSignInOverride && (
        <div className="bg-amber-950/70 border-b border-amber-400/40 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Wrench className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>{t.auth.maintenanceAdminNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAdminSignInOverride(false)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300/40 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-900/40 cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>{t.auth.returnToMaintenance}</span>
          </button>
        </div>
      )}

      {/* Top Header (preserves h-9 w-9 header FB badge) */}
      <header className="h-16 px-4 sm:px-6 lg:px-12 border-b border-[#D4AF37]/20 bg-[#11080B] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center font-display font-bold text-sm text-white">
            FB
          </div>
          <span className="font-display text-lg font-bold tracking-tight bg-gradient-to-r from-[#FAF7F2] via-[#FDE68A] to-[#D4AF37] bg-clip-text text-transparent">
            {t.common.brandName}
          </span>
        </div>

        <div className="hidden xl:flex items-center gap-6 text-xs text-[#C7B7B2]">
          <span className="whitespace-nowrap">{t.auth.headerSaas}</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">{t.auth.headerInbox}</span>
          <span aria-hidden="true">·</span>
          <span className="whitespace-nowrap">{t.auth.headerFlow}</span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <LanguageSwitcher compact />
          <button
            type="button"
            onClick={focusAuthCard}
            className="hidden sm:inline-flex px-4 py-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] text-xs font-semibold text-white hover:opacity-95 transition cursor-pointer whitespace-nowrap"
          >
            {t.auth.headerSignIn}
          </button>
        </div>
      </header>

      {/* Main Hero + Pricing + Auth Card */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-12 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Hero + Pricing Tiers */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-3">
            <p className="text-xs font-medium text-[#FDE68A]">
              {t.auth.platformSubtitle}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#FAF7F2] text-balance leading-tight">
              {pricingConfig.headline}
            </h1>
            <p className="text-sm sm:text-base text-[#D6C7C2] leading-relaxed max-w-2xl">
              {pricingConfig.caption}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <Bot className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">{t.auth.capBotsTitle}</p>
              <p className="text-[11px] text-[#9C8B86]">{t.auth.capBotsDesc}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <MessageSquare className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">{t.auth.capInboxTitle}</p>
              <p className="text-[11px] text-[#9C8B86]">{t.auth.capInboxDesc}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <Send className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">{t.auth.capBroadcastTitle}</p>
              <p className="text-[11px] text-[#9C8B86]">{t.auth.capBroadcastDesc}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#140A0D] p-3.5 space-y-1.5">
              <GitBranch className="w-4 h-4 text-[#FDE68A]" />
              <p className="text-xs font-semibold text-[#FAF7F2]">{t.auth.capFlowTitle}</p>
              <p className="text-[11px] text-[#9C8B86]">{t.auth.capFlowDesc}</p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-[#FDE68A]">
                {t.auth.plansHeading}
              </h2>
              <span className="text-xs text-[#9C8B86]">
                {pricingConfig.currency || 'MMK'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {pricingConfig.plans.map((plan) => {
                const vMax = plan.maxViberBots ?? Math.ceil((plan.maxBots ?? 4) / 2);
                const tMax = plan.maxTelegramBots ?? Math.floor((plan.maxBots ?? 4) / 2);
                const fbMax = plan.maxFacebookPages ?? 2;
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
                        {tf(t.auth.planSummary, {
                          days: plan.durationDays,
                          v: vMax,
                          t: tMax,
                          fb: fbMax,
                        })}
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

        {/* Right: Multi-Mode Authentication Card */}
        <aside className="lg:col-span-5">
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#140A0D] p-6 sm:p-8 space-y-5">
            {/* Mode Switch Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0608] border border-white/10">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => switchMode('login')}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  mode === 'login' || mode === 'forgot' || mode === 'verify_existing'
                    ? 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
                    : 'text-[#C7B7B2] hover:text-white'
                }`}
              >
                {t.auth.tabLogin}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => switchMode('register')}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  mode === 'register' || mode === 'register_otp'
                    ? 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
                    : 'text-[#C7B7B2] hover:text-white'
                }`}
              >
                {t.auth.tabRegister}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shrink-0">
                  {mode === 'register_otp' || mode === 'verify_existing' ? (
                    <KeyRound className="w-5 h-5" />
                  ) : (
                    <ShieldCheck className="w-5 h-5" />
                  )}
                </div>
                <h2 className="font-display text-xl font-bold text-[#FAF7F2]">
                  {cardTitle}
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-[#C7B7B2] leading-relaxed">
                {cardSubtitle}
              </p>
            </div>

            {sessionRevokedNotice && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>{sessionRevokedNotice}</span>
              </div>
            )}

            {infoNotice && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <span>{infoNotice}</span>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {showApiFix && (
              <div className="rounded-xl border border-[#D4AF37]/35 bg-[#0B0608] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[#FDE68A]">
                  <Server className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.auth.apiFixTitle}</span>
                </div>
                <p className="text-[11px] text-[#9C8B86] leading-relaxed">
                  {t.auth.apiFixDesc}
                </p>
                <input
                  type="url"
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                  placeholder={t.auth.apiUrlPlaceholder}
                  className="w-full rounded-lg border border-white/15 bg-[#140A0D] px-3 py-2 text-xs font-mono text-white placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={apiFixBusy}
                    onClick={() => void handleTestOrResetApiUrl(false)}
                    className="rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] hover:bg-white/5 cursor-pointer disabled:opacity-50"
                  >
                    {t.auth.apiTestSaveBtn}
                  </button>
                  <button
                    type="button"
                    disabled={apiFixBusy}
                    onClick={() => void handleTestOrResetApiUrl(true)}
                    className="rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-[11px] text-[#C7B7B2] hover:text-white cursor-pointer disabled:opacity-50"
                  >
                    {t.auth.apiResetDefaultBtn}
                  </button>
                </div>
              </div>
            )}

            {/* LOGIN FORM */}
            {mode === 'login' && (
              <form onSubmit={handleEmailLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.emailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={emailInputRef}
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[#C7B7B2]">
                      {t.auth.passwordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] font-medium text-[#FDE68A] hover:underline cursor-pointer"
                    >
                      {t.auth.forgotPasswordLink}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.auth.passwordPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'email' ? t.auth.signingInBtn : t.auth.signInBtn}
                </button>
              </form>
            )}

            {/* REGISTER STEP 1 FORM */}
            {mode === 'register' && (
              <form onSubmit={handleSendRegisterCode} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.displayNameLabel}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t.auth.displayNamePlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.emailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={emailInputRef}
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.passwordLabel}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.auth.passwordPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.confirmPasswordLabel}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t.auth.confirmPasswordPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'otp' ? t.auth.sendingCodeBtn : t.auth.sendCodeBtn}
                </button>
              </form>
            )}

            {/* REGISTER STEP 2 — 6-DIGIT OTP VERIFICATION */}
            {mode === 'register_otp' && (
              <form onSubmit={handleVerifyRegisterOtp} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.otpCodeLabel}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    placeholder={t.auth.otpCodePlaceholder}
                    className="w-full rounded-xl border border-[#D4AF37]/40 bg-[#0B0608] px-4 py-3 text-center font-mono text-xl tracking-[0.4em] text-[#FDE68A] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    autoFocus
                  />
                  <p className="text-[11px] text-[#9C8B86] leading-relaxed">
                    {t.auth.otpExpiryHint}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={isBusy || otpCode.trim().length !== 6}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'otp' ? t.auth.verifyingBtn : t.auth.verifyAndCreateBtn}
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    disabled={isBusy || resendCooldown > 0}
                    onClick={() => void handleSendRegisterCode()}
                    className="inline-flex items-center gap-1.5 text-[#FDE68A] hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {resendCooldown > 0
                        ? tf(t.auth.resendWaitBtn, { seconds: resendCooldown })
                        : t.auth.resendCodeBtn}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => switchMode('register')}
                    className="text-[#C7B7B2] hover:text-white cursor-pointer"
                  >
                    {t.auth.changeEmailBtn}
                  </button>
                </div>
              </form>
            )}

            {/* EXISTING UNVERIFIED EMAIL VERIFICATION */}
            {mode === 'verify_existing' && (
              <form onSubmit={handleVerifyExistingOtp} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.emailLabel}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-[#0B0608] px-3.5 py-2.5 text-sm text-[#FAF7F2] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={isBusy || resendCooldown > 0}
                  onClick={() => void handleSendExistingVerifyCode()}
                  className="w-full py-2.5 px-4 rounded-xl border border-[#D4AF37]/40 bg-[#1B0D12] text-xs font-semibold text-[#FDE68A] hover:bg-white/5 transition cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'otp'
                    ? t.auth.sendingCodeBtn
                    : resendCooldown > 0
                    ? tf(t.auth.resendWaitBtn, { seconds: resendCooldown })
                    : t.auth.verifyNowBtn}
                </button>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.otpCodeLabel}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    placeholder={t.auth.otpCodePlaceholder}
                    className="w-full rounded-xl border border-[#D4AF37]/40 bg-[#0B0608] px-4 py-3 text-center font-mono text-xl tracking-[0.4em] text-[#FDE68A] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                  />
                  <p className="text-[11px] text-[#9C8B86]">{t.auth.otpExpiryHint}</p>
                </div>

                <button
                  type="submit"
                  disabled={isBusy || otpCode.trim().length !== 6}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-50"
                >
                  {busyAction === 'otp' ? t.auth.verifyingBtn : t.auth.verifyExistingBtn}
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => switchMode('login')}
                  className="w-full text-center text-xs text-[#C7B7B2] hover:text-white cursor-pointer"
                >
                  {t.auth.backToLoginBtn}
                </button>
              </form>
            )}

            {/* FORGOT PASSWORD FORM */}
            {mode === 'forgot' && (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#C7B7B2]">
                    {t.auth.emailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#9C8B86] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={emailInputRef}
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full rounded-xl border border-white/15 bg-[#0B0608] pl-10 pr-3.5 py-2.5 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-[#991B1B] via-[#B91C1C] to-[#D97706] text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'reset' ? t.auth.sendingResetBtn : t.auth.sendResetBtn}
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => switchMode('login')}
                  className="w-full inline-flex items-center justify-center gap-1.5 text-xs text-[#C7B7B2] hover:text-white cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t.auth.backToLoginBtn}</span>
                </button>
              </form>
            )}

            {/* Divider + 1-Click Google Sign-In */}
            {(mode === 'login' || mode === 'register') && (
              <>
                <div className="flex items-center gap-3 text-[11px] text-[#7D6C67] uppercase tracking-wider">
                  <div className="h-px flex-1 bg-white/10" />
                  <span>{t.auth.orContinueWith}</span>
                  <div className="h-px flex-1 bg-white/10" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={isBusy}
                  className="w-full py-3 px-5 rounded-xl border border-[#D4AF37]/40 bg-[#0B0608] text-sm font-semibold text-[#FAF7F2] hover:border-[#D4AF37] hover:bg-white/[0.04] transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-3"
                >
                  <svg className="w-4 h-4 shrink-0 text-[#FDE68A]" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                    />
                  </svg>
                  <span>{busyAction === 'google' ? t.auth.googleBusyBtn : t.auth.googleBtn}</span>
                </button>
              </>
            )}

            <div className="space-y-2.5 pt-2 border-t border-white/10 text-xs text-[#C7B7B2]">
              <div className="flex items-start gap-2">
                <Check className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>{t.auth.bullet1}</span>
              </div>
              <div className="flex items-start gap-2">
                <Check className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                <span>{t.auth.bullet2}</span>
              </div>
            </div>
          </div>
        </aside>
      </main>

      <footer className="px-6 lg:px-12 py-4 border-t border-white/10 text-xs text-[#9C8B86] flex flex-col sm:flex-row items-center justify-between gap-2">
        <span>{t.auth.footerLeft}</span>
        <span>{t.auth.footerRight}</span>
      </footer>
    </div>
  );
};
