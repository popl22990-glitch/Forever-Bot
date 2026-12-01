import type {
  MaintenanceConfigRecord,
  PricingConfigRecord,
  UserProfileRecord,
} from '../types.ts';

export const SUPER_ADMIN_EMAIL = 'ultraspin168@gmail.com';
export const DEFAULT_MAX_VIBER_BOTS = 2;
export const DEFAULT_MAX_TELEGRAM_BOTS = 2;
export const DEFAULT_MAX_FACEBOOK_PAGES = 2;
export const DEFAULT_MAX_BOTS = DEFAULT_MAX_VIBER_BOTS + DEFAULT_MAX_TELEGRAM_BOTS;

export function normalizeMaxBots(value: unknown, fallback = DEFAULT_MAX_BOTS): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(50, Math.round(num)));
}

export function normalizePlatformBots(value: unknown, fallback = 2): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(50, Math.round(num)));
}

export function parsePriceAmount(priceText?: string | number): number {
  if (typeof priceText === 'number' && Number.isFinite(priceText)) {
    return Math.max(0, Math.round(priceText));
  }
  const digits = String(priceText || '').replace(/[^0-9]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? n : 0;
}

export interface SubscriptionEvaluation {
  active: boolean;
  isExpired: boolean;
  isPendingActivation: boolean;
  isUnlimited: boolean;
  isAdmin: boolean;
  daysRemaining: number;
  maxBots: number;
  maxViberBots: number;
  maxTelegramBots: number;
  maxFacebookPages: number;
  planName: string;
  planStartDate: string;
  expiresAt: string;
  reason: string;
  reasonCode: '' | 'pending_activation' | 'expired';
}

export function emailToInviteId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 120);
}

export function addDaysIso(days: number, fromDate = new Date()): string {
  const target = new Date(fromDate.getTime() + days * 24 * 60 * 60 * 1000);
  return target.toISOString();
}

export function evaluateSubscription(
  profile: UserProfileRecord | null | undefined,
  email?: string | null
): SubscriptionEvaluation {
  const cleanEmail = (email || profile?.email || '').trim().toLowerCase();
  const isAdmin =
    cleanEmail === SUPER_ADMIN_EMAIL ||
    profile?.role === 'super_admin' ||
    profile?.role === 'admin';

  const hasSplitLimits =
    typeof profile?.maxViberBots === 'number' || typeof profile?.maxTelegramBots === 'number';
  const fallbackTotal = normalizeMaxBots(profile?.maxBots, DEFAULT_MAX_BOTS);
  const maxViberBots = hasSplitLimits
    ? normalizePlatformBots(profile?.maxViberBots, Math.ceil(fallbackTotal / 2))
    : Math.ceil(fallbackTotal / 2);
  const maxTelegramBots = hasSplitLimits
    ? normalizePlatformBots(profile?.maxTelegramBots, Math.floor(fallbackTotal / 2))
    : Math.floor(fallbackTotal / 2);
  const maxFacebookPages =
    typeof profile?.maxFacebookPages === 'number'
      ? normalizePlatformBots(profile.maxFacebookPages, DEFAULT_MAX_FACEBOOK_PAGES)
      : Math.max(1, Math.min(50, Math.max(maxViberBots, maxTelegramBots, DEFAULT_MAX_FACEBOOK_PAGES)));
  const totalBots = Math.max(1, maxViberBots + maxTelegramBots + maxFacebookPages);

  const planName = profile?.planName || (isAdmin ? 'Super Admin' : 'Unactivated');
  const planStartDate =
    profile?.planStartDate ||
    (typeof profile?.createdAt === 'string' ? profile.createdAt : '') ||
    '';

  if (isAdmin) {
    return {
      active: true,
      isExpired: false,
      isPendingActivation: false,
      isUnlimited: true,
      isAdmin: true,
      daysRemaining: 9999,
      maxBots: 999,
      maxViberBots: 999,
      maxTelegramBots: 999,
      maxFacebookPages: 999,
      planName,
      planStartDate,
      expiresAt: '',
      reason: '',
      reasonCode: '',
    };
  }

  if (profile?.isLifetime) {
    return {
      active: true,
      isExpired: false,
      isPendingActivation: false,
      isUnlimited: true,
      isAdmin: false,
      daysRemaining: 9999,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: '',
      reason: '',
      reasonCode: '',
    };
  }

  if (!profile || !profile.expiresAt) {
    return {
      active: false,
      isExpired: true,
      isPendingActivation: true,
      isUnlimited: false,
      isAdmin: false,
      daysRemaining: 0,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: '',
      reason:
        'သင့်အကောင့်အတွက် အသုံးပြုရက် (Days) မသတ်မှတ်ရသေးပါ။ Bot/Page ချိတ်ဆက်ခြင်း/ဖြုတ်ခြင်းသာ ပြုလုပ်နိုင်ပြီး စာပြန်ခြင်းနှင့် Broadcast ပို့ခြင်း ပိတ်ထားပါသည်။',
      reasonCode: 'pending_activation',
    };
  }

  const expiresMs = Date.parse(profile.expiresAt);
  const msLeft = expiresMs - Date.now();
  if (Number.isNaN(expiresMs) || msLeft <= 0) {
    return {
      active: false,
      isExpired: true,
      isPendingActivation: false,
      isUnlimited: false,
      isAdmin: false,
      daysRemaining: 0,
      maxBots: totalBots,
      maxViberBots,
      maxTelegramBots,
      maxFacebookPages,
      planName,
      planStartDate,
      expiresAt: profile.expiresAt,
      reason:
        'သင့်အကောင့် သက်တမ်းရက်ပြည့်သွားပါပြီ။ Bot/Page ချိတ်ဆက်/ဖြုတ်ခြင်း ဆက်လက်လုပ်နိုင်သော်လည်း စာပြန်ခြင်းနှင့် Broadcast ပို့ခြင်း ပိတ်ထားပါသည်။',
      reasonCode: 'expired',
    };
  }

  const daysRemaining = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  return {
    active: true,
    isExpired: false,
    isPendingActivation: false,
    isUnlimited: false,
    isAdmin: false,
    daysRemaining,
    maxBots: totalBots,
    maxViberBots,
    maxTelegramBots,
    maxFacebookPages,
    planName,
    planStartDate,
    expiresAt: profile.expiresAt,
    reason: '',
    reasonCode: '',
  };
}

export const DEFAULT_PRICING_CONFIG: PricingConfigRecord = {
  id: 'pricing',
  headline: 'FOREVER BOT — Viber, Telegram & Facebook SaaS Platform',
  caption:
    'Viber, Telegram နှင့် Facebook Page Messenger များကို တစ်နေရာတည်းမှ အလွယ်တကူ စီမံခန့်ခွဲပြီး Customer Inbox၊ Manual Replies နှင့် Broadcast များကို မြန်ဆန်တိကျစွာ အသုံးပြုနိုင်ပါပြီ။',
  currency: 'MMK',
  contactText:
    'သက်တမ်းတိုးရန် သို့မဟုတ် Plan မြှင့်တင်ရန် Payments & Plans စာမျက်နှာမှ ငွေလွှဲ Screenshot တင်နိုင်ပါသည်။',
  defaultTrialDays: 0,
  plans: [
    {
      id: 'plan_starter',
      name: 'Starter (7 Days)',
      priceText: '10,000 MMK',
      priceAmount: 10000,
      durationDays: 7,
      maxViberBots: 1,
      maxTelegramBots: 1,
      maxFacebookPages: 1,
      maxBots: 3,
      badge: '1V + 1T + 1FB',
      features: 'Viber 1 · Telegram 1 · Facebook Page 1 · Unified Inbox · Broadcast',
    },
    {
      id: 'plan_monthly',
      name: 'Pro Monthly (30 Days)',
      priceText: '30,000 MMK',
      priceAmount: 30000,
      durationDays: 30,
      maxViberBots: 2,
      maxTelegramBots: 2,
      maxFacebookPages: 2,
      maxBots: 6,
      badge: '2V + 2T + 2FB',
      features: 'Viber 2 · Telegram 2 · Facebook Page 2 · Real-time Alerts · Broadcast · Flow Builder',
    },
    {
      id: 'plan_quarterly',
      name: 'Business (90 Days)',
      priceText: '80,000 MMK',
      priceAmount: 80000,
      durationDays: 90,
      maxViberBots: 5,
      maxTelegramBots: 5,
      maxFacebookPages: 5,
      maxBots: 15,
      badge: '5V + 5T + 5FB',
      features: 'Viber 5 · Telegram 5 · Facebook Page 5 · Priority Support · Full Media & Customer CRM',
    },
  ],
};

export const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfigRecord = {
  id: 'maintenance',
  enabled: false,
  mainCaption: 'FOREVER BOT — System Upgrade in Progress',
  subtitle: 'ဝန်ဆောင်မှု ပိုမိုကောင်းမွန်စေရန် စနစ်ပိုင်း အဆင့်မြှင့်တင်နေပါသည်',
  description:
    'လူကြီးမင်းတို့၏ Bot နှင့် Data များကို လုံခြုံစိတ်ချစွာ ထိန်းသိမ်းထားပါသည်။ ပြင်ဆင်ပြီးစီးသည်နှင့် ပုံမှန်အတိုင်း ပြန်လည်အသုံးပြုနိုင်ပါမည်။',
  logoUrl: '',
  buttonText: 'Refresh Status',
  buttonLink: '',
  buttonColor: '#D97706',
  buttonAction: 'reload',
  backgroundColor: '#0B0608',
  backgroundImageUrl: '',
  textColor: '#FAF7F2',
  viberContact: '',
  telegramContact: '',
  startTime: '',
  expectedEndTime: '',
  updatedBy: '',
  updatedAtIso: '',
};
