import React, { useState } from 'react';
import {
  Wrench,
  Clock,
  ExternalLink,
  RefreshCw,
  MessageCircle,
  Send,
  ShieldCheck,
  LogOut,
  Check,
  Copy,
} from 'lucide-react';
import type { MaintenanceConfigRecord } from '../types';
import { resolveApiUrl } from '../lib/apiClient';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';

interface MaintenanceViewProps {
  config: MaintenanceConfigRecord;
  previewMode?: boolean;
  userEmail?: string;
  onAdminSignIn?: () => void;
  onSignOut?: () => void;
}

function buildSafeHref(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '#';
  if (/^(https?:\/\/|tg:\/\/|viber:\/\/|tel:|mailto:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('@')) {
    return `https://t.me/${trimmed.slice(1)}`;
  }
  return `https://${trimmed}`;
}

function buildTelegramHref(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '#';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const handle = trimmed.replace(/^@/, '');
  return `https://t.me/${handle}`;
}

function formatTimeDisplay(raw: string | undefined, locale: string): string {
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  return new Date(ts).toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MaintenanceView: React.FC<MaintenanceViewProps> = ({
  config,
  previewMode = false,
  userEmail,
  onAdminSignIn,
  onSignOut,
}) => {
  const { t, tf, locale } = useLanguage();
  const [copiedKey, setCopiedKey] = useState<'viber' | 'telegram' | null>(null);
  const [logoError, setLogoError] = useState(false);

  const bgColor = config.backgroundColor || '#0B0608';
  const textColor = config.textColor || '#FAF7F2';
  const btnColor = config.buttonColor || '#D97706';

  const handleCopy = (kind: 'viber' | 'telegram', value: string) => {
    if (!value) return;
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(kind);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const renderPrimaryButton = () => {
    if (config.buttonAction === 'none' || !config.buttonText.trim()) {
      return null;
    }

    const commonClass =
      'inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:brightness-110 cursor-pointer whitespace-nowrap shadow-lg';

    if (config.buttonAction === 'reload') {
      return (
        <button
          type="button"
          onClick={() => {
            if (!previewMode) window.location.reload();
          }}
          style={{ backgroundColor: btnColor }}
          className={commonClass}
        >
          <RefreshCw className="w-4 h-4" />
          <span>{config.buttonText}</span>
        </button>
      );
    }

    if (config.buttonAction === 'contact_telegram' && config.telegramContact) {
      return (
        <a
          href={buildTelegramHref(config.buttonLink || config.telegramContact)}
          target="_blank"
          rel="noopener noreferrer"
          style={{ backgroundColor: btnColor }}
          className={commonClass}
        >
          <Send className="w-4 h-4" />
          <span>{config.buttonText}</span>
        </a>
      );
    }

    if (config.buttonAction === 'contact_viber' && config.viberContact) {
      const target = config.buttonLink
        ? buildSafeHref(config.buttonLink)
        : `viber://chat?number=${encodeURIComponent(config.viberContact)}`;
      return (
        <a
          href={target}
          target="_blank"
          rel="noopener noreferrer"
          style={{ backgroundColor: btnColor }}
          className={commonClass}
        >
          <MessageCircle className="w-4 h-4" />
          <span>{config.buttonText}</span>
        </a>
      );
    }

    return (
      <a
        href={buildSafeHref(config.buttonLink)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          if (previewMode || !config.buttonLink) e.preventDefault();
        }}
        style={{ backgroundColor: btnColor }}
        className={commonClass}
      >
        <ExternalLink className="w-4 h-4" />
        <span>{config.buttonText}</span>
      </a>
    );
  };

  return (
    <div
      style={{ backgroundColor: bgColor, color: textColor }}
      className={`relative overflow-hidden flex flex-col justify-between ${
        previewMode
          ? 'min-h-[540px] rounded-2xl border border-[#D4AF37]/30'
          : 'min-h-screen w-full'
      }`}
    >
      {config.backgroundImageUrl && (
        <img
          src={resolveApiUrl(config.backgroundImageUrl)}
          alt="Maintenance background"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-25 pointer-events-none"
        />
      )}

      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at top center, rgba(212,175,55,0.14), rgba(11,6,8,0.88) 70%)',
        }}
      />

      {/* Top Strip (preserves exact h-8 w-8 header FB badge) */}
      <header className="relative z-10 px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center font-display font-bold text-xs text-white shrink-0">
            FB
          </div>
          <span className="font-display text-sm font-bold tracking-wide text-[#FDE68A]">
            {t.common.brandName}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {!previewMode && <LanguageSwitcher compact />}
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-950/50 px-3 py-1 text-[11px] font-semibold text-amber-200 whitespace-nowrap">
            <Wrench className="w-3 h-3" />
            {t.maintenance.badge}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="max-w-xl w-full rounded-2xl border border-[#D4AF37]/30 bg-[#140A0D]/90 p-6 sm:p-8 text-center space-y-6">
          <div className="flex justify-center">
            {config.logoUrl && !logoError ? (
              <img
                src={resolveApiUrl(config.logoUrl)}
                alt="Platform logo"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="h-20 max-w-[200px] object-contain rounded-xl border border-[#D4AF37]/30 bg-[#0B0608] p-2"
              />
            ) : (
              <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shadow-lg">
                <Wrench className="w-7 h-7" />
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold leading-tight text-balance">
              {config.mainCaption || t.maintenance.defaultCaption}
            </h1>
            {config.subtitle && (
              <p className="text-sm sm:text-base font-medium text-[#FDE68A]">
                {config.subtitle}
              </p>
            )}
            {config.description && (
              <p className="text-xs sm:text-sm opacity-85 leading-relaxed max-w-lg mx-auto">
                {config.description}
              </p>
            )}
          </div>

          {(config.startTime || config.expectedEndTime) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left rounded-xl border border-white/10 bg-[#0B0608]/80 p-4 text-xs">
              <div className="space-y-0.5">
                <p className="text-[11px] text-[#9C8B86] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{t.maintenance.startedLabel}</span>
                </p>
                <p className="font-mono text-[#FAF7F2] tabular-nums">
                  {formatTimeDisplay(config.startTime, locale) || t.maintenance.inProgress}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-[11px] text-[#9C8B86] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{t.maintenance.expectedLabel}</span>
                </p>
                <p className="font-mono text-[#FDE68A] tabular-nums">
                  {formatTimeDisplay(config.expectedEndTime, locale) || t.maintenance.shortly}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            {renderPrimaryButton()}
          </div>

          {(config.viberContact || config.telegramContact) && (
            <div className="border-t border-white/10 pt-5 space-y-2.5">
              <p className="text-[11px] uppercase tracking-wider text-[#9C8B86]">
                {t.maintenance.supportChannels}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs">
                {config.viberContact && (
                  <button
                    type="button"
                    onClick={() => handleCopy('viber', config.viberContact || '')}
                    className="inline-flex items-center gap-2 rounded-xl border border-purple-400/35 bg-purple-950/30 px-3.5 py-2 text-purple-200 hover:bg-purple-950/50 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{t.common.viber}: {config.viberContact}</span>
                    {copiedKey === 'viber' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 opacity-70" />
                    )}
                  </button>
                )}

                {config.telegramContact && (
                  <a
                    href={buildTelegramHref(config.telegramContact)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-950/30 px-3.5 py-2 text-sky-200 hover:bg-sky-950/50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t.common.telegram}: {config.telegramContact}</span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {!previewMode && (
        <footer className="relative z-10 px-6 py-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-[#9C8B86]">
          <span>
            {userEmail
              ? tf(t.maintenance.signedInPaused, { email: userEmail })
              : t.maintenance.footerBrand}
          </span>

          <div className="flex items-center gap-3">
            {onAdminSignIn && (
              <button
                type="button"
                onClick={onAdminSignIn}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/30 bg-[#140A0D] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:border-[#D4AF37] cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{t.maintenance.adminSignIn}</span>
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#140A0D] px-3 py-1.5 text-xs text-[#C7B7B2] hover:text-white cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.maintenance.signOut}</span>
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};
