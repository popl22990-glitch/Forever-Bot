import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import {
  formatText,
  getLocaleTag,
  getStoredLanguage,
  getTranslations,
  LANGUAGE_OPTIONS,
  setStoredLanguage,
  type AppLanguage,
  type Translations,
} from '../i18n';

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: Translations;
  tf: (template: string, vars?: Record<string, string | number | undefined | null>) => string;
  locale: string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>(() => getStoredLanguage());

  useEffect(() => {
    setStoredLanguage(language);
  }, [language]);

  const setLanguage = useCallback((nextLang: AppLanguage) => {
    setStoredLanguage(nextLang);
    setLanguageState(nextLang);
  }, []);

  const t = useMemo(() => getTranslations(language), [language]);
  const locale = useMemo(() => getLocaleTag(language), [language]);

  const tf = useCallback(
    (template: string, vars?: Record<string, string | number | undefined | null>) =>
      formatText(template, vars),
    []
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      t,
      tf,
      locale,
    }),
    [language, setLanguage, t, tf, locale]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}

interface LanguageSwitcherProps {
  compact?: boolean;
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  compact = false,
  className = '',
}) => {
  const { language, setLanguage, t } = useLanguage();

  return (
    <div
      role="group"
      aria-label={t.common.selectLanguage}
      className={`inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/30 bg-[#0B0608] p-1 ${className}`}
    >
      {!compact && <Globe className="w-3.5 h-3.5 text-[#D4AF37] ml-1.5 mr-0.5 shrink-0" />}
      {LANGUAGE_OPTIONS.map((opt) => {
        const active = language === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => setLanguage(opt.code)}
            aria-pressed={active}
            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-gradient-to-r from-[#991B1B] to-[#D97706] text-white'
                : 'text-[#C7B7B2] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            {compact ? opt.shortLabel : opt.nativeLabel}
          </button>
        );
      })}
    </div>
  );
};
