import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Lang } from '@speak-right/shared';
import { TRANSLATIONS, type I18nCopy } from '../utils/i18n';

const LANG_STORAGE_KEY = 'sr_lang';
const THEME_STORAGE_KEY = 'sr_theme_v3';

export interface ThemeLangContextValue {
  lang: Lang;
  darkMode: boolean;
  t: I18nCopy;
  L: (vi: string, en: string, ko?: string) => string;
  cardBg: string;
  subCardBg: string;
  textPrimary: string;
  textSecondary: string;
  onChangeLang: (nextLang: Lang) => void;
  onToggleDarkMode: () => void;
}

const ThemeLangContext = createContext<ThemeLangContextValue | null>(null);

function readInitialLang(): Lang {
  if (typeof window === 'undefined') return 'vi';
  const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
  return saved === 'en' || saved === 'ko' || saved === 'vi' ? saved : 'vi';
}

function readInitialDarkMode(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
}

export function ThemeLangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<Lang>(readInitialLang);
  const [darkMode, setDarkMode] = useState<boolean>(readInitialDarkMode);

  useEffect(() => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (darkMode) {
        root.classList.add('dark');
        root.style.colorScheme = 'dark';
      } else {
        root.classList.remove('dark');
        root.style.colorScheme = 'light';
      }
    }
  }, [darkMode]);

  const value = useMemo<ThemeLangContextValue>(() => {
    const t = TRANSLATIONS[lang];
    const L = (vi: string, en: string, ko?: string) =>
      lang === 'en' ? en : lang === 'ko' && ko ? ko : vi;
    const cardBg = darkMode
      ? 'bg-slate-900/60 lg:bg-slate-900/80 border-slate-700/60 text-slate-100 backdrop-blur-[2px] lg:backdrop-blur-sm'
      : 'bg-white/60 lg:bg-white/80 border-white/70 text-slate-800 backdrop-blur-[2px] lg:backdrop-blur-sm';
    const subCardBg = darkMode
      ? 'bg-slate-800/55 lg:bg-slate-800/75 border-slate-700/60 text-slate-100'
      : 'bg-white/55 lg:bg-slate-50/80 border-white/70 text-slate-800';
    const textPrimary = darkMode ? 'text-white' : 'text-slate-900';
    const textSecondary = darkMode ? 'text-slate-300' : 'text-slate-600';

    return {
      lang,
      darkMode,
      t,
      L,
      cardBg,
      subCardBg,
      textPrimary,
      textSecondary,
      onChangeLang: setLang,
      onToggleDarkMode: () => setDarkMode((prev) => !prev),
    };
  }, [lang, darkMode]);

  return <ThemeLangContext.Provider value={value}>{children}</ThemeLangContext.Provider>;
}

export function useThemeLang(): ThemeLangContextValue {
  const ctx = useContext(ThemeLangContext);
  if (!ctx) {
    throw new Error('useThemeLang must be used within ThemeLangProvider');
  }
  return ctx;
}
