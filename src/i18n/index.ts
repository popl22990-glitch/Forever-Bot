import { enTranslations } from './en';
import { zhTranslations } from './zh';
import { myTranslations } from './my';
import type { AppLanguage, Translations } from './types';

export type { AppLanguage, Translations } from './types';

export const LANGUAGE_STORAGE_KEY = 'foreverbot_lang';

export const LANGUAGE_OPTIONS: Array<{
  code: AppLanguage;
  shortLabel: string;
  nativeLabel: string;
}> = [
  { code: 'en', shortLabel: 'EN', nativeLabel: 'English' },
  { code: 'zh', shortLabel: '中文', nativeLabel: '中文' },
  { code: 'my', shortLabel: 'မြန်မာ', nativeLabel: 'မြန်မာ' },
];

const DICTIONARIES: Record<AppLanguage, Translations> = {
  en: enTranslations,
  zh: zhTranslations,
  my: myTranslations,
};

export function normalizeLanguage(raw: unknown): AppLanguage {
  if (raw === 'zh' || raw === 'my' || raw === 'en') {
    return raw;
  }
  return 'en';
}

export function getStoredLanguage(): AppLanguage {
  try {
    const val = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return normalizeLanguage(val);
  } catch {
    return 'en';
  }
}

export function setStoredLanguage(lang: AppLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage restriction
  }
  try {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  } catch {
    // Ignore document access issues
  }
}

export function getTranslations(lang?: AppLanguage): Translations {
  const active = lang ? normalizeLanguage(lang) : getStoredLanguage();
  return DICTIONARIES[active] || enTranslations;
}

export function getLocaleTag(lang: AppLanguage): string {
  if (lang === 'zh') return 'zh-CN';
  if (lang === 'my') return 'my-MM';
  return 'en-US';
}

export function formatText(
  template: string,
  vars?: Record<string, string | number | undefined | null>
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}
