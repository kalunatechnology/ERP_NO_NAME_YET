"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  DEFAULT_LOCALE,
  detectClientLocale,
  persistClientLocale,
  type Locale,
} from "./config";
import {
  getDictionary,
  translatePhrase,
  type Dictionary,
} from "./dictionaries";
import { DocumentLanguageRuntime, getLoadedPhrases, translateText } from "./runtime";

export type AppLanguage = Locale;

export interface LanguageContextValue {
  /** Locale aktif ('id' | 'en') — pola standar arsalynt */
  locale: Locale;
  /** Alias kompatibel untuk komponen lama */
  language: Locale;
  setLocale: (nextLocale: Locale) => void;
  setLanguage: (nextLocale: Locale) => void;
  toggleLocale: () => void;
  toggleLanguage: () => void;
  /** Kamus terstruktur & type-safe (100% simetris id & en) */
  dict: Dictionary;
  /** Helper terjemahan frasa bersih untuk label navigasi/dinamis */
  t: (text: string) => string;
}

const defaultDict = getDictionary(DEFAULT_LOCALE);

const LanguageContext = createContext<LanguageContextValue>({
  locale: DEFAULT_LOCALE,
  language: DEFAULT_LOCALE,
  setLocale: () => {},
  setLanguage: () => {},
  toggleLocale: () => {},
  toggleLanguage: () => {},
  dict: defaultDict,
  t: (text: string) => translatePhrase(text, DEFAULT_LOCALE),
});

export function LanguageProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    const detected = detectClientLocale(initialLocale);
    setLocaleState(detected);
    if (typeof document !== "undefined") {
      document.documentElement.lang = detected;
    }
  }, [initialLocale]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const setLocale = useCallback((nextLocale: Locale) => {
    setLocaleState(nextLocale);
    persistClientLocale(nextLocale);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: Locale = prev === "id" ? "en" : "id";
      persistClientLocale(next);
      return next;
    });
  }, []);

  const dict = useMemo(() => getDictionary(locale), [locale]);

  const t = useCallback(
    (text: string) => {
      const fromRuntime = translateText(text, locale, getLoadedPhrases());
      if (fromRuntime !== text) return fromRuntime;
      return translatePhrase(text, locale);
    },
    [locale],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      language: locale,
      setLocale,
      setLanguage: setLocale,
      toggleLocale,
      toggleLanguage: toggleLocale,
      dict,
      t,
    }),
    [locale, setLocale, toggleLocale, dict, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
      <DocumentLanguageRuntime locale={locale} />
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
