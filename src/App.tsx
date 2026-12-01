import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  MessageSquare,
  Bookmark,
  Send,
  Bot,
  Sliders,
  GitBranch,
  Users,
  Bell,
  Settings,
  Volume2,
  VolumeX,
  Menu,
  X,
  ShieldCheck,
  LogOut,
  Lock,
  Sparkles,
  CreditCard,
  Wrench,
} from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import { LanguageProvider, LanguageSwitcher, useLanguage } from './context/LanguageContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginGate } from './components/LoginGate';
import { MaintenanceView } from './components/MaintenanceView';
import { DashboardPage } from './pages/DashboardPage';
import { InboxPage } from './pages/InboxPage';
import { SavedNotesPage } from './pages/SavedNotesPage';
import { BroadcastPage } from './pages/BroadcastPage';
import { BotManagementPage } from './pages/BotManagementPage';
import { ChannelSettingsPage } from './pages/ChannelSettingsPage';
import { FlowBuilderPage } from './pages/FlowBuilderPage';
import { CustomersPage } from './pages/CustomersPage';
import { BillingAndSupportPage } from './pages/BillingAndSupportPage';
import { NotificationSettingsPage } from './pages/NotificationSettingsPage';
import { GeneralSettingsPage } from './pages/GeneralSettingsPage';
import { AdminPanelPage } from './pages/AdminPanelPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import type { NavSection } from './types';

const BASE_NAV_CONFIG: Array<{
  id: NavSection;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'inbox', icon: MessageSquare },
  { id: 'saved_notes', icon: Bookmark },
  { id: 'broadcast', icon: Send },
  { id: 'bots', icon: Bot },
  { id: 'channels', icon: Sliders },
  { id: 'flows', icon: GitBranch },
  { id: 'customers', icon: Users },
  { id: 'billing', icon: CreditCard },
  { id: 'notifications', icon: Bell },
  { id: 'settings', icon: Settings },
];

const AppShell: React.FC = () => {
  const {
    user,
    authReady,
    profileReady,
    userProfile,
    isAdmin,
    subscriptionStatus,
    pricingConfig,
    maintenanceConfig,
    toastAlerts,
    dismissToastAlert,
    signOut,
    customers,
    audioUnlocked,
    unlockAudio,
    settings,
    wsConnected,
  } = useStore();
  const { t, tf } = useLanguage();

  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [inboxCustomerId, setInboxCustomerId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [renewalModalOpen, setRenewalModalOpen] = useState(false);

  const navigateTo = useCallback((section: NavSection, customerId?: string) => {
    if (customerId) {
      setInboxCustomerId(customerId);
    }
    setActiveNav(section);
    setMobileMenuOpen(false);
  }, []);

  // Support deep links from Telegram/Viber notifications & Android FCM push notifications
  useEffect(() => {
    const applyQueryNavigation = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const navParam = params.get('nav') as NavSection | null;
        const custParam = params.get('customerId');
        const validNavs: NavSection[] = [
          'dashboard',
          'inbox',
          'saved_notes',
          'broadcast',
          'bots',
          'channels',
          'flows',
          'customers',
          'billing',
          'notifications',
          'settings',
          'admin',
        ];
        if (custParam) {
          setInboxCustomerId(custParam);
          setActiveNav(navParam && validNavs.includes(navParam) ? navParam : 'inbox');
        } else if (navParam && validNavs.includes(navParam)) {
          setActiveNav(navParam);
        }
        if (navParam || custParam) {
          params.delete('nav');
          params.delete('customerId');
          const remaining = params.toString();
          const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
          window.history.replaceState({}, '', cleanUrl);
        }
      } catch {
        // Ignore URL parsing issues
      }
    };

    applyQueryNavigation();

    const handleSwMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: string; customerId?: string; url?: string } | undefined;
      if (payload?.type === 'OPEN_CUSTOMER_CHAT') {
        navigateTo('inbox', payload.customerId);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }
    window.addEventListener('popstate', applyQueryNavigation);
    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
      window.removeEventListener('popstate', applyQueryNavigation);
    };
  }, [navigateTo]);

  const navItems = useMemo(() => {
    const list = BASE_NAV_CONFIG.map((item) => ({
      ...item,
      label: t.nav[item.id],
    }));
    if (!isAdmin) return list;
    return [
      ...list,
      { id: 'admin' as NavSection, label: t.nav.admin, icon: ShieldCheck },
    ];
  }, [isAdmin, t]);

  if (!authReady || (user && !profileReady)) {
    return (
      <div className="min-h-screen bg-[#0B0608] text-[#FAF7F2] flex flex-col items-center justify-center p-6">
        <div className="w-[72px] h-[72px] rounded-[22px] bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center font-display font-bold text-2xl text-white mb-4 shadow-lg">
          FB
        </div>
        <p className="text-sm font-medium text-[#FDE68A]">{t.common.brandName}</p>
        <p className="text-xs text-[#9C8B86] mt-1">{t.app.loadingSession}</p>
      </div>
    );
  }

  if (!user) {
    return <LoginGate />;
  }

  // Maintenance Mode Gate: Strictly block non-admin User UI while letting Admins enter Admin Dashboard
  if (maintenanceConfig.enabled && !isAdmin) {
    return (
      <MaintenanceView
        config={maintenanceConfig}
        userEmail={user.email || ''}
        onSignOut={() => void signOut()}
      />
    );
  }

  const totalUnread = customers.reduce((sum, c) => sum + (c.unreadCount || 0), 0);

  const resolvedNav = activeNav === 'admin' && !isAdmin ? 'dashboard' : activeNav;
  const activeNavMeta = navItems.find((n) => n.id === resolvedNav) || navItems[0];

  const subscriptionLabel = subscriptionStatus.isAdmin
    ? t.subscription.adminUnlimited
    : subscriptionStatus.isUnlimited
    ? t.subscription.lifetimeActive
    : subscriptionStatus.active
    ? tf(t.subscription.activeDaysLeft, { days: subscriptionStatus.daysRemaining })
    : subscriptionStatus.isPendingActivation
    ? t.subscription.pendingActivation
    : t.subscription.expiredBotOnly;

  const subscriptionLockReason =
    subscriptionStatus.reasonCode === 'pending_activation'
      ? t.subscription.pendingActivationReason
      : subscriptionStatus.reasonCode === 'expired'
      ? t.subscription.expiredReason
      : subscriptionStatus.reason;

  return (
    <div className="min-h-screen bg-[#0B0608] text-[#FAF7F2] flex">
      {/* Desktop Sidebar (preserves exact h-9 w-9 sidebar FB badge) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-[#D4AF37]/20 bg-[#11080B] shrink-0">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-[#D4AF37]/20">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center font-display font-bold text-sm text-white shrink-0">
            FB
          </div>
          <span className="font-display text-base font-bold tracking-tight bg-gradient-to-r from-[#FAF7F2] via-[#FDE68A] to-[#D4AF37] bg-clip-text text-transparent whitespace-nowrap">
            {settings.platformName || t.common.brandName}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = resolvedNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#991B1B] to-[#B45309] text-white'
                    : 'text-[#C7B7B2] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'inbox' && totalUnread > 0 && (
                  <span className="font-mono text-[11px] font-bold text-[#FDE68A] tabular-nums">
                    {totalUnread}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 text-xs space-y-3">
          <div>
            <p className="text-[#FAF7F2] font-medium truncate">
              {userProfile?.displayName || user.displayName || user.email}
            </p>
            <p className="text-[11px] text-[#9C8B86] truncate">{user.email}</p>
            <p
              className={`text-[11px] font-medium mt-1 tabular-nums ${
                subscriptionStatus.active ? 'text-[#FDE68A]' : 'text-red-300'
              }`}
            >
              {subscriptionLabel}
            </p>
            <p className="text-[11px] text-[#7D6C67] mt-0.5">
              {wsConnected ? t.app.liveSyncConnected : t.app.syncReconnecting}
            </p>
          </div>
          <button
            type="button"
            onClick={() => signOut()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs text-[#C7B7B2] hover:text-white hover:border-[#D4AF37]/40 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.app.signOut}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#11080B] border-r border-[#D4AF37]/25 flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/10">
              <span className="font-display text-base font-bold text-[#FDE68A]">
                {settings.platformName || t.common.brandName}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-[#C7B7B2]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = resolvedNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-medium ${
                      active
                        ? 'bg-gradient-to-r from-[#991B1B] to-[#B45309] text-white'
                        : 'text-[#C7B7B2]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'inbox' && totalUnread > 0 && (
                      <span className="font-mono text-[#FDE68A] tabular-nums">
                        {totalUnread}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10 text-xs space-y-2.5">
              <LanguageSwitcher compact className="w-full justify-between" />
              <p className="text-[#FAF7F2] font-medium truncate">{user.email}</p>
              <p
                className={`text-[11px] tabular-nums ${
                  subscriptionStatus.active ? 'text-[#FDE68A]' : 'text-red-300'
                }`}
              >
                {subscriptionLabel}
              </p>
              <button
                type="button"
                onClick={() => signOut()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs text-[#C7B7B2]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.app.signOut}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {isAdmin && maintenanceConfig.enabled && (
          <div className="px-4 sm:px-6 py-2 bg-amber-950/75 border-b border-amber-400/40 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <Wrench className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>{t.app.maintenanceActiveBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('admin')}
              className="rounded-md border border-amber-300/40 bg-[#0B0608] px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-900/40 cursor-pointer whitespace-nowrap"
            >
              {t.app.manageMaintenance}
            </button>
          </div>
        )}

        <header className="h-14 lg:h-16 px-4 sm:px-6 border-b border-[#D4AF37]/20 bg-[#11080B]/95 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t.app.openMenu}
              className="lg:hidden p-2 rounded-lg border border-white/10 text-[#FDE68A]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="font-display text-base sm:text-lg font-semibold text-[#FAF7F2] truncate">
              {activeNavMeta.label}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <LanguageSwitcher compact />
            </div>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setRenewalModalOpen(true)}
              className={`hidden md:inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer tabular-nums ${
                subscriptionStatus.active
                  ? 'border-[#D4AF37]/30 bg-[#1B0D12] text-[#FDE68A]'
                  : 'border-red-500/50 bg-red-950/60 text-red-200'
              }`}
            >
              {subscriptionStatus.active ? (
                <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-red-300" />
              )}
              <span>{subscriptionLabel}</span>
            </button>

            <button
              type="button"
              onClick={unlockAudio}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                audioUnlocked && settings.soundEnabled
                  ? 'border border-[#D4AF37]/30 bg-[#1B0D12] text-[#FDE68A]'
                  : 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
              }`}
            >
              {settings.soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
              <span>
                {!settings.soundEnabled
                  ? t.app.soundOff
                  : audioUnlocked
                  ? t.app.alertsActive
                  : t.app.enableSound}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 overflow-y-auto space-y-5">
          {!subscriptionStatus.active && (
            <div className="rounded-2xl border border-red-500/40 bg-gradient-to-r from-[#3B0A12] via-[#1B0A0F] to-[#140A0D] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="h-9 w-9 rounded-xl bg-red-950 border border-red-500/40 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-[#FDE68A]" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-semibold text-[#FAF7F2]">
                    {subscriptionStatus.isPendingActivation
                      ? t.app.pendingActivationTitle
                      : t.app.expiredBannerTitle}
                  </p>
                  <p className="text-xs text-[#E5D5CF] leading-relaxed">
                    {subscriptionLockReason}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateTo('bots')}
                  className="rounded-lg border border-[#D4AF37]/40 bg-[#0B0608] px-3 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer whitespace-nowrap"
                >
                  {t.app.manageBotsAllowed}
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('billing')}
                  className="rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer whitespace-nowrap"
                >
                  {t.app.submitPaymentRenew}
                </button>
              </div>
            </div>
          )}

          {resolvedNav === 'dashboard' && <DashboardPage onNavigate={navigateTo} />}
          {resolvedNav === 'inbox' && <InboxPage initialCustomerId={inboxCustomerId} />}
          {resolvedNav === 'saved_notes' && <SavedNotesPage onNavigate={navigateTo} />}
          {resolvedNav === 'broadcast' && <BroadcastPage />}
          {resolvedNav === 'bots' && <BotManagementPage />}
          {resolvedNav === 'channels' && <ChannelSettingsPage />}
          {resolvedNav === 'flows' && <FlowBuilderPage />}
          {resolvedNav === 'customers' && <CustomersPage onNavigate={navigateTo} />}
          {resolvedNav === 'billing' && <BillingAndSupportPage />}
          {resolvedNav === 'notifications' && <NotificationSettingsPage />}
          {resolvedNav === 'settings' && <GeneralSettingsPage />}
          {resolvedNav === 'admin' && isAdmin && <AdminPanelPage />}
        </main>
      </div>

      <OfflineIndicator />

      {/* Real-time Toast Notifications */}
      {toastAlerts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)]">
          {toastAlerts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl border px-4 py-3 shadow-xl flex items-start justify-between gap-3 text-xs ${
                toast.tone === 'emerald'
                  ? 'border-emerald-500/50 bg-[#091F17] text-emerald-100'
                  : toast.tone === 'crimson'
                  ? 'border-rose-500/50 bg-[#27090F] text-rose-100'
                  : 'border-[#D4AF37]/50 bg-[#1B0D12] text-[#FAF7F2]'
              }`}
            >
              <div className="space-y-0.5">
                <p className="font-semibold text-[#FDE68A]">{toast.title}</p>
                <p className="text-[11px] opacity-90 leading-relaxed">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => dismissToastAlert(toast.id)}
                className="text-[#C7B7B2] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Pricing & Subscription Renewal Modal */}
      {renewalModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D4AF37]/40 bg-[#140A0D] p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-[#FDE68A]">
                  {pricingConfig.headline}
                </h3>
                <p className="text-xs text-[#C7B7B2] mt-1 leading-relaxed">
                  {pricingConfig.caption}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewalModalOpen(false)}
                className="p-1.5 text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0B0608] p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-[#9C8B86]">{t.app.accountLabel} </span>
                <span className="text-[#FAF7F2] font-medium">{user.email}</span>
              </div>
              <span
                className={`font-semibold tabular-nums ${
                  subscriptionStatus.active ? 'text-[#FDE68A]' : 'text-red-300'
                }`}
              >
                {subscriptionLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {pricingConfig.plans.map((plan) => {
                const vMax = plan.maxViberBots ?? Math.ceil((plan.maxBots ?? 4) / 2);
                const tMax = plan.maxTelegramBots ?? Math.floor((plan.maxBots ?? 4) / 2);
                const fbMax = plan.maxFacebookPages ?? 2;
                return (
                  <div
                    key={plan.id}
                    className="rounded-xl border border-[#D4AF37]/25 bg-[#0B0608] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#FAF7F2]">{plan.name}</span>
                      {plan.badge && (
                        <span className="text-[10px] font-semibold text-[#FDE68A] uppercase tracking-wide">
                          {plan.badge}
                        </span>
                      )}
                    </div>
                    <p className="font-display text-lg font-bold text-[#FDE68A] tabular-nums">
                      {plan.priceText}
                    </p>
                    <p className="text-[11px] text-[#9C8B86] tabular-nums">
                      {tf(t.app.planDaysSummary, {
                        days: plan.durationDays,
                        v: vMax,
                        t: tMax,
                        fb: fbMax,
                      })}
                    </p>
                    <p className="text-xs text-[#C7B7B2] leading-relaxed">{plan.features}</p>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D4AF37]/30 bg-[#1B0D12] p-4 text-xs text-[#FAF7F2]">
              <span className="leading-relaxed">{pricingConfig.contactText}</span>
              <button
                type="button"
                onClick={() => {
                  setRenewalModalOpen(false);
                  navigateTo('billing');
                }}
                className="rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer whitespace-nowrap"
              >
                {t.app.goToBilling}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <StoreProvider>
          <AppShell />
        </StoreProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
