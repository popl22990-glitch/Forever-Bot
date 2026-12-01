import React, { useEffect, useState } from 'react';
import {
  Save,
  Download,
  RefreshCw,
  Database,
  ShieldCheck,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Globe,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';
import { testConnection } from '../lib/firebase';
import {
  getApiBaseUrl,
  getApiBaseUrlOverride,
  isFirebaseHostingOrigin,
  parseApiJson,
  resolveApiUrl,
  setApiBaseUrlOverride,
} from '../lib/apiClient';

interface HealthStatus {
  ok: boolean;
  uptimeSeconds?: number;
  activeBotsInVault?: number;
  totalBotsInVault?: number;
  wsClients?: number;
  database?: string;
  timestamp?: string;
}

export const GeneralSettingsPage: React.FC = () => {
  const {
    bots,
    customers,
    messages,
    broadcasts,
    flows,
    settings,
    errorLogs,
    saveSettings,
    clearErrorLog,
    checkApiReachability,
  } = useStore();
  const { t, tf } = useLanguage();

  const [platformName, setPlatformName] = useState(settings.platformName);
  const [webhookBaseUrl, setWebhookBaseUrl] = useState(
    settings.defaultWebhookBaseUrl || window.location.origin
  );
  const [rateLimitMs, setRateLimitMs] = useState(settings.broadcastRateLimitMs);
  const [requireConfirm, setRequireConfirm] = useState(settings.broadcastRequireConfirm);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [dbOnline, setDbOnline] = useState<boolean | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [apiOverrideInput, setApiOverrideInput] = useState(() => getApiBaseUrlOverride() || getApiBaseUrl());
  const [apiOverrideMsg, setApiOverrideMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    setPlatformName(settings.platformName);
    setWebhookBaseUrl(settings.defaultWebhookBaseUrl || getApiBaseUrl() || window.location.origin);
    setRateLimitMs(settings.broadcastRateLimitMs);
    setRequireConfirm(settings.broadcastRequireConfirm);
  }, [settings]);

  const runHealthCheck = async () => {
    setCheckingHealth(true);
    try {
      const [apiRes, firestoreOk] = await Promise.all([
        fetch(resolveApiUrl('/api/health')).then((r) => parseApiJson<HealthStatus>(r)),
        testConnection(),
      ]);
      setHealth(apiRes);
      setDbOnline(firestoreOk);
    } catch {
      setHealth({ ok: false });
      setDbOnline(false);
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    runHealthCheck();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    await saveSettings({
      platformName: platformName.trim() || 'FOREVER BOT',
      defaultWebhookBaseUrl: webhookBaseUrl.trim() || getApiBaseUrl() || window.location.origin,
      broadcastRateLimitMs: Number(rateLimitMs) || 180,
      broadcastRequireConfirm: requireConfirm,
    });
    setSaving(false);
    setNotice(t.generalSettings.savedNotice);
  };

  const handleSaveApiOverride = async () => {
    setApiOverrideMsg(null);
    try {
      const saved = setApiBaseUrlOverride(apiOverrideInput);
      setApiOverrideInput(saved || getApiBaseUrl());
      const ok = await checkApiReachability();
      await runHealthCheck();
      setApiOverrideMsg({
        type: ok ? 'ok' : 'err',
        text: `${saved || window.location.origin} — ${ok ? t.common.connected : t.generalSettings.unavailable}`,
      });
    } catch (err) {
      setApiOverrideMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t.generalSettings.unavailable,
      });
    }
  };

  const handleResetApiOverride = async () => {
    setApiOverrideMsg(null);
    setApiBaseUrlOverride('');
    setApiOverrideInput(getApiBaseUrl());
    const ok = await checkApiReachability();
    await runHealthCheck();
    setApiOverrideMsg({
      type: ok ? 'ok' : 'err',
      text: `${getApiBaseUrl() || window.location.origin} — ${ok ? t.common.connected : t.common.offline}`,
    });
  };

  const handleExportBackup = () => {
    const sanitizedBots = bots.map(({ encryptedToken: _omit, ...safe }) => safe);
    const backup = {
      exportedAt: new Date().toISOString(),
      platform: platformName,
      bots: sanitizedBots,
      customers,
      messages,
      broadcasts,
      flows,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `forever-bot-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Language Preferences Card */}
      <div className="rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-r from-[#1A0C10] via-[#140A0D] to-[#11080B] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shrink-0">
            <Globe className="w-5 h-5" />
          </div>
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-semibold text-[#FAF7F2]">
              {t.generalSettings.languageSectionTitle}
            </h2>
            <p className="text-xs text-[#9C8B86] leading-relaxed">
              {t.generalSettings.languageSectionDesc}
            </p>
          </div>
        </div>
        <LanguageSwitcher />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Platform & Broadcast Config */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-5"
        >
          <div className="border-b border-white/10 pb-3">
            <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
              {t.generalSettings.platformSectionTitle}
            </h2>
            <p className="text-xs text-[#9C8B86]">
              {t.generalSettings.platformSectionDesc}
            </p>
          </div>

          {notice && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              {t.generalSettings.platformNameLabel}
            </label>
            <input
              type="text"
              value={platformName}
              onChange={(e) => setPlatformName(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#C7B7B2]">
              {t.generalSettings.webhookBaseLabel}
            </label>
            <input
              type="url"
              value={webhookBaseUrl}
              onChange={(e) => setWebhookBaseUrl(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs font-mono text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#C7B7B2]">
                {t.generalSettings.rateLimitLabel}
              </label>
              <input
                type="number"
                min={80}
                max={5000}
                value={rateLimitMs}
                onChange={(e) => setRateLimitMs(Number(e.target.value))}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-sm font-mono text-white"
              />
            </div>

            <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0B0608] px-4 py-3 cursor-pointer">
              <div>
                <p className="text-xs font-medium text-[#FAF7F2]">
                  {t.generalSettings.confirmBroadcastLabel}
                </p>
                <p className="text-[11px] text-[#9C8B86]">
                  {t.generalSettings.confirmBroadcastSub}
                </p>
              </div>
              <input
                type="checkbox"
                checked={requireConfirm}
                onChange={(e) => setRequireConfirm(e.target.checked)}
                className="accent-[#D4AF37]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 rounded-lg border border-[#D4AF37]/40 px-4 py-2 text-xs font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {t.generalSettings.exportBackupBtn}
            </button>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-5 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving ? t.generalSettings.savingBtn : t.generalSettings.saveConfigBtn}
            </button>
          </div>
        </form>

        {/* System Health & Database Status */}
        <div className="lg:col-span-5 rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="font-display text-base font-semibold text-[#FAF7F2]">
              {t.generalSettings.healthTitle}
            </h2>
            <button
              type="button"
              onClick={runHealthCheck}
              className="inline-flex items-center gap-1.5 text-xs text-[#FDE68A] hover:underline cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              {t.common.refresh}
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-white/5">
              <span className="text-[#B8A8A3] inline-flex items-center gap-2">
                <Database className="w-4 h-4 text-[#D4AF37]" />
                {t.generalSettings.firestoreLabel}
              </span>
              <span className={dbOnline ? 'text-emerald-400 font-semibold' : 'text-red-400'}>
                {dbOnline === null
                  ? t.generalSettings.checking
                  : dbOnline
                  ? t.common.connected
                  : t.common.offline}
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-white/5">
              <span className="text-[#B8A8A3] inline-flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
                {t.generalSettings.vaultLabel}
              </span>
              <span className="text-emerald-400 font-semibold">{t.generalSettings.vaultValue}</span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-white/5">
              <span className="text-[#B8A8A3]">{t.generalSettings.backendServerLabel}</span>
              <span className={health?.ok ? 'text-emerald-400 font-semibold' : 'text-red-400'}>
                {health?.ok
                  ? tf(t.generalSettings.healthyUptime, { seconds: health.uptimeSeconds ?? 0 })
                  : t.generalSettings.unavailable}
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-white/5">
              <span className="text-[#B8A8A3]">{t.generalSettings.activeVaultBotsLabel}</span>
              <span className="font-mono text-[#FAF7F2] tabular-nums">
                {health?.activeBotsInVault ?? 0} / {health?.totalBotsInVault ?? 0}
              </span>
            </div>

            <div className="flex items-center justify-between py-1.5 border-b border-white/5">
              <span className="text-[#B8A8A3]">{t.generalSettings.adminSocketsLabel}</span>
              <span className="font-mono text-[#FAF7F2] tabular-nums">
                {health?.wsClients ?? 0}
              </span>
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#FDE68A]">
                  {t.generalSettings.apiUrlLabel}
                </label>
                {isFirebaseHostingOrigin() && (
                  <span className="text-[10px] text-[#9C8B86]">
                    {t.generalSettings.firebaseHostingBadge}
                  </span>
                )}
              </div>
              <input
                type="url"
                value={apiOverrideInput}
                onChange={(e) => setApiOverrideInput(e.target.value)}
                placeholder={t.generalSettings.apiUrlPlaceholder}
                className="w-full rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs font-mono text-white placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveApiOverride}
                  className="rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] hover:bg-white/5 cursor-pointer"
                >
                  {t.generalSettings.saveTestApiBtn}
                </button>
                <button
                  type="button"
                  onClick={handleResetApiOverride}
                  className="rounded-lg border border-white/15 bg-[#0B0608] px-3 py-1.5 text-[11px] text-[#C7B7B2] hover:text-white cursor-pointer"
                >
                  {t.generalSettings.resetApiBtn}
                </button>
              </div>
              {apiOverrideMsg && (
                <p
                  className={`text-[11px] leading-relaxed ${
                    apiOverrideMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {apiOverrideMsg.text}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Error Logs */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-[#FAF7F2]">
            {tf(t.generalSettings.errorLogsTitle, { count: errorLogs.length })}
          </h3>
        </div>

        {errorLogs.length === 0 ? (
          <p className="text-xs text-[#9C8B86]">{t.generalSettings.noErrors}</p>
        ) : (
          <div className="divide-y divide-white/5">
            {errorLogs.map((log) => (
              <div
                key={log.id}
                className="py-3 flex items-start justify-between gap-4 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    <span className="font-medium text-[#FAF7F2]">{log.message}</span>
                    <span className="text-[#9C8B86] font-mono">· {log.source}</span>
                  </div>
                  {log.details && (
                    <p className="text-[11px] text-[#9C8B86] break-words pl-5">
                      {log.details}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => clearErrorLog(log.id)}
                  aria-label={t.generalSettings.clearLogAria}
                  className="text-[#9C8B86] hover:text-red-400 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
