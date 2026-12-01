import React from 'react';
import {
  Users,
  MessageSquare,
  MailWarning,
  Bot,
  Send,
  Activity,
  ArrowUpRight,
  Radio,
  CreditCard,
  Calendar,
  Clock,
  Sparkles,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { BannerSlider } from '../components/BannerSlider';
import type { NavSection } from '../types';

interface DashboardPageProps {
  onNavigate: (section: NavSection, customerId?: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const {
    user,
    userProfile,
    subscriptionStatus,
    paymentRequests,
    bots,
    customers,
    messages,
    broadcasts,
    flows,
    wsConnected,
  } = useStore();
  const { t, tf, locale } = useLanguage();

  const connectedBots = bots.filter((b) => b.status === 'connected');
  const viberBots = bots.filter((b) => b.platform === 'viber');
  const telegramBots = bots.filter((b) => b.platform === 'telegram');
  const facebookBots = bots.filter((b) => b.platform === 'facebook');

  const myLatestPayment = paymentRequests.find((p) => p.uid === user?.uid);
  const paymentStatus = myLatestPayment?.status || userProfile?.lastPaymentStatus || 'none';

  const paymentStatusLabel =
    paymentStatus === 'approved'
      ? t.common.approved
      : paymentStatus === 'pending'
      ? t.common.pending
      : paymentStatus === 'rejected'
      ? t.common.rejected
      : t.common.none;

  const totalUnread = customers.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  const totalBroadcastSent = broadcasts.reduce((sum, b) => sum + (b.successCount || 0), 0);
  const totalBroadcastFailed = broadcasts.reduce((sum, b) => sum + (b.failedCount || 0), 0);
  const activeFlowsCount = flows.filter((f) => f.isActive).length;

  const recentCustomers = customers.slice(0, 6);
  const recentBroadcasts = broadcasts.slice(0, 4);

  const formatDate = (iso?: string) => {
    if (!iso) return t.common.na;
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? t.common.na
      : d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  };

  const viberPct = subscriptionStatus.isAdmin
    ? 0
    : Math.min(
        100,
        Math.round((viberBots.length / Math.max(1, subscriptionStatus.maxViberBots)) * 100)
      );
  const tgPct = subscriptionStatus.isAdmin
    ? 0
    : Math.min(
        100,
        Math.round((telegramBots.length / Math.max(1, subscriptionStatus.maxTelegramBots)) * 100)
      );
  const fbPct = subscriptionStatus.isAdmin
    ? 0
    : Math.min(
        100,
        Math.round((facebookBots.length / Math.max(1, subscriptionStatus.maxFacebookPages || 1)) * 100)
      );

  const stats = [
    {
      label: t.dashboard.kpiCustomers,
      value: customers.length,
      sub: `${customers.filter((c) => c.platform === 'viber').length} ${t.common.viber} · ${
        customers.filter((c) => c.platform === 'telegram').length
      } TG · ${customers.filter((c) => c.platform === 'facebook').length} FB`,
      icon: Users,
      onClick: () => onNavigate('customers'),
    },
    {
      label: t.dashboard.kpiMessages,
      value: messages.length,
      sub: tf(t.dashboard.kpiInboundOutbound, {
        in: messages.filter((m) => m.direction === 'incoming').length,
        out: messages.filter((m) => m.direction === 'outgoing').length,
      }),
      icon: MessageSquare,
      onClick: () => onNavigate('inbox'),
    },
    {
      label: t.dashboard.kpiUnread,
      value: totalUnread,
      sub: totalUnread > 0 ? t.dashboard.needsAttention : t.dashboard.allCaughtUp,
      icon: MailWarning,
      onClick: () => onNavigate('inbox'),
    },
    {
      label: t.dashboard.kpiChannels,
      value: subscriptionStatus.isAdmin
        ? `${connectedBots.length} / ∞`
        : `${connectedBots.length} / ${subscriptionStatus.maxBots}`,
      sub: subscriptionStatus.isAdmin
        ? `${viberBots.length} ${t.common.viber} · ${telegramBots.length} TG · ${facebookBots.length} FB (${t.dashboard.adminWord})`
        : `${viberBots.length}/${subscriptionStatus.maxViberBots} V · ${telegramBots.length}/${subscriptionStatus.maxTelegramBots} TG · ${facebookBots.length}/${subscriptionStatus.maxFacebookPages} FB`,
      icon: Bot,
      onClick: () => onNavigate('bots'),
    },
  ];

  const resolvedPlanName =
    subscriptionStatus.planName === 'Unactivated'
      ? t.subscription.unactivatedPlan
      : subscriptionStatus.planName || t.subscription.unactivatedPlan;

  return (
    <div className="space-y-6">
      <BannerSlider onNavigate={onNavigate} />

      {/* Subscription & Plan Overview Strip */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-gradient-to-r from-[#1A0C10] via-[#140A0D] to-[#11080B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-[#FAF7F2]">
                  {resolvedPlanName}
                </h2>
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    paymentStatus === 'approved'
                      ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                      : paymentStatus === 'pending'
                      ? 'border-amber-500/40 bg-amber-950/40 text-amber-200'
                      : paymentStatus === 'rejected'
                      ? 'border-rose-500/40 bg-rose-950/40 text-rose-300'
                      : 'border-white/15 bg-[#0B0608] text-[#C7B7B2]'
                  }`}
                >
                  {t.dashboard.paymentPrefix} {paymentStatusLabel}
                </span>
              </div>
              <p className="text-xs text-[#9C8B86] mt-0.5">
                {subscriptionStatus.isAdmin
                  ? t.dashboard.adminWorkspace
                  : subscriptionStatus.active
                  ? t.dashboard.planActiveDesc
                  : t.dashboard.planPausedDesc}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer whitespace-nowrap"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>{t.dashboard.renewNowBtn}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 pt-2 border-t border-white/10 text-xs">
          <div>
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t.dashboard.startDate}</span>
            </p>
            <p className="mt-1 font-mono text-[#FAF7F2] tabular-nums">
              {formatDate(subscriptionStatus.planStartDate)}
            </p>
          </div>
          <div>
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t.dashboard.expirationDate}</span>
            </p>
            <p className="mt-1 font-mono text-[#FAF7F2] tabular-nums">
              {subscriptionStatus.isUnlimited ? t.common.unlimited : formatDate(subscriptionStatus.expiresAt)}
            </p>
          </div>
          <div>
            <p className="text-[#9C8B86] flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t.dashboard.remainingDays}</span>
            </p>
            <p
              className={`mt-1 font-semibold tabular-nums ${
                subscriptionStatus.active ? 'text-[#FDE68A]' : 'text-rose-300'
              }`}
            >
              {subscriptionStatus.isUnlimited
                ? t.common.unlimited
                : `${subscriptionStatus.daysRemaining} ${t.common.days}`}
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[#C7B7B2] tabular-nums">
              <span>{t.dashboard.viberBots}</span>
              <span>
                {viberBots.length} /{' '}
                {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxViberBots}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-purple-500 to-[#D4AF37] rounded-full"
                style={{ width: `${viberPct}%` }}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[#C7B7B2] tabular-nums">
              <span>{t.dashboard.telegramBots}</span>
              <span>
                {telegramBots.length} /{' '}
                {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxTelegramBots}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-[#D4AF37] rounded-full"
                style={{ width: `${tgPct}%` }}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[#C7B7B2] tabular-nums">
              <span>{t.dashboard.facebookPages}</span>
              <span>
                {facebookBots.length} /{' '}
                {subscriptionStatus.isAdmin ? '∞' : subscriptionStatus.maxFacebookPages}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-blue-500 to-[#D4AF37] rounded-full"
                style={{ width: `${fbPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Core Database KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <button
              key={stat.label}
              type="button"
              onClick={stat.onClick}
              className="text-left rounded-xl border border-[#D4AF37]/20 bg-[#140A0D] p-5 hover:border-[#D4AF37]/50 transition group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#B8A8A3]">{stat.label}</span>
                <Icon className="w-4 h-4 text-[#D4AF37] group-hover:text-[#FDE68A] transition" />
              </div>
              <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-[#FAF7F2] tabular-nums">
                {stat.value}
              </div>
              <div className="mt-1.5 text-xs text-[#9C8B86] tabular-nums">{stat.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Broadcast Stats + Online Status + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#140A0D] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
              {t.dashboard.broadcastStatsTitle}
            </h3>
            <Send className="w-4 h-4 text-[#EF4444]" />
          </div>
          <div className="grid grid-cols-3 gap-3 border-t border-white/10 pt-4">
            <div>
              <p className="text-xs text-[#9C8B86]">{t.dashboard.campaigns}</p>
              <p className="mt-1 text-xl font-bold text-[#FAF7F2] tabular-nums">
                {broadcasts.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9C8B86]">{t.dashboard.delivered}</p>
              <p className="mt-1 text-xl font-bold text-emerald-400 tabular-nums">
                {totalBroadcastSent}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9C8B86]">{t.dashboard.failed}</p>
              <p className="mt-1 text-xl font-bold text-red-400 tabular-nums">
                {totalBroadcastFailed}
              </p>
            </div>
          </div>
          <div className="pt-2">
            {recentBroadcasts.length === 0 ? (
              <p className="text-xs text-[#9C8B86]">{t.dashboard.noBroadcasts}</p>
            ) : (
              <div className="space-y-2">
                {recentBroadcasts.map((bc) => (
                  <div
                    key={bc.id}
                    className="flex items-center justify-between text-xs border-b border-white/5 pb-2 last:border-b-0"
                  >
                    <span className="text-[#FAF7F2] truncate max-w-[170px]">{bc.title}</span>
                    <span className="text-[#B8A8A3] tabular-nums">
                      {bc.successCount}/{bc.totalTargets} · {bc.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#140A0D] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
              {t.dashboard.onlineStatusTitle}
            </h3>
            <Radio className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div className="space-y-3 border-t border-white/10 pt-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#B8A8A3]">{t.dashboard.realtimeSocket}</span>
              <span className={wsConnected ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {wsConnected ? t.common.connected : t.app.syncReconnecting}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#B8A8A3]">{t.dashboard.activeFlows}</span>
              <span className="text-[#FAF7F2] font-medium tabular-nums">
                {activeFlowsCount} / {flows.length}
              </span>
            </div>
            <div className="pt-1 space-y-2">
              {bots.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#D4AF37]/25 p-3 text-[#9C8B86]">
                  {t.dashboard.noBotsYet}{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('bots')}
                    className="text-[#FDE68A] underline hover:text-white cursor-pointer"
                  >
                    {t.dashboard.addChannelLink}
                  </button>
                </div>
              ) : (
                bots.map((bot) => (
                  <div
                    key={bot.id}
                    className="flex items-center justify-between border-b border-white/5 pb-2 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="text-[#FAF7F2] font-medium truncate">{bot.name}</p>
                      <p className="text-[11px] text-[#9C8B86]">
                        {bot.platform === 'viber'
                          ? t.common.viber
                          : bot.platform === 'facebook'
                          ? t.common.facebook
                          : t.common.telegram}{' '}
                        · {bot.syncMode || 'webhook'}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        bot.status === 'connected'
                          ? 'text-emerald-400'
                          : bot.status === 'error'
                          ? 'text-red-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {bot.status === 'connected'
                        ? t.common.online
                        : bot.status === 'awaiting_config'
                        ? t.dashboard.awaitingConfig
                        : bot.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#D4AF37]/20 bg-[#140A0D] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
              {t.dashboard.recentActivityTitle}
            </h3>
            <Activity className="w-4 h-4 text-[#FDE68A]" />
          </div>
          <div className="border-t border-white/10 pt-3">
            {recentCustomers.length === 0 ? (
              <div className="py-6 text-center space-y-2">
                <p className="text-xs text-[#9C8B86]">{t.dashboard.waitingCustomers}</p>
                <button
                  type="button"
                  onClick={() => onNavigate('channels')}
                  className="inline-flex items-center gap-1.5 text-xs text-[#FDE68A] hover:underline cursor-pointer"
                >
                  {t.dashboard.configureChannelsLink} <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="divide-y divide-white/5">
                {recentCustomers.map((cust) => (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => onNavigate('inbox', cust.id)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] rounded-lg px-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#FAF7F2] truncate">
                        {cust.displayName}
                      </p>
                      <p className="text-[11px] text-[#9C8B86] truncate">
                        {cust.platform === 'viber'
                          ? t.common.viber
                          : cust.platform === 'facebook'
                          ? t.common.facebook
                          : t.common.telegram}{' '}
                        · {cust.lastMessageText || t.dashboard.noMessages}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {cust.unreadCount > 0 && (
                        <span className="text-xs font-semibold text-[#F59E0B] tabular-nums">
                          {cust.unreadCount} {t.dashboard.newSuffix}
                        </span>
                      )}
                      {cust.lastMessageAt && (
                        <p className="text-[11px] text-[#7D6C67] font-mono tabular-nums">
                          {new Date(cust.lastMessageAt).toLocaleTimeString(locale, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
