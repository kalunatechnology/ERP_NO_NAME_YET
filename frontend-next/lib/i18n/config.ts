export type Locale = "id" | "en";

export const SUPPORTED_LOCALES: readonly Locale[] = ["id", "en"] as const;
export const DEFAULT_LOCALE: Locale = "id";

export const LOCALE_COOKIE = "NEXT_LOCALE";
export const LOCALE_STORAGE_KEY = "marka_locale";
export const LEGACY_LOCALE_STORAGE_KEY = "arsalynk.language";
export const LOCALE_HEADER = "x-locale";

const INDONESIAN_TIMEZONES = new Set([
  "Asia/Jakarta",
  "Asia/Pontianak",
  "Asia/Makassar",
  "Asia/Jayapura",
  "Asia/Ujung_Pandang",
]);

export function isValidLocale(value: unknown): value is Locale {
  return value === "id" || value === "en";
}

export function parseAcceptLanguage(acceptLanguageHeader: string | null | undefined): Locale | null {
  if (!acceptLanguageHeader) return null;
  const parts = acceptLanguageHeader
    .split(",")
    .map((part) => {
      const [lang, qPart] = part.trim().split(";");
      const q = qPart ? parseFloat(qPart.replace("q=", "")) : 1;
      return { lang: lang.trim().toLowerCase(), q: Number.isNaN(q) ? 1 : q };
    })
    .sort((a, b) => b.q - a.q);

  for (const item of parts) {
    if (item.lang.startsWith("id") || item.lang.startsWith("in")) {
      return "id";
    }
    if (item.lang.startsWith("en")) {
      return "en";
    }
  }
  return null;
}

export function detectClientLocale(serverInitialLocale?: Locale): Locale {
  if (typeof window === "undefined") {
    return serverInitialLocale || DEFAULT_LOCALE;
  }

  // 1. Explicit query parameter (?lang=id|en)
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const queryLang = urlParams.get("lang")?.toLowerCase();
    if (isValidLocale(queryLang)) {
      return queryLang;
    }
  } catch {
    // Ignore URL parsing errors
  }

  // 2. Saved preference in localStorage (new key -> legacy key)
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isValidLocale(stored)) {
      return stored;
    }
    const legacyStored = window.localStorage.getItem(LEGACY_LOCALE_STORAGE_KEY);
    if (isValidLocale(legacyStored)) {
      return legacyStored;
    }
  } catch {
    // Ignore storage access errors
  }

  // 3. Saved preference in cookie
  if (typeof document !== "undefined") {
    const cookieMatch = document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`));
    const cookieVal = cookieMatch ? decodeURIComponent(cookieMatch[1]) : null;
    if (isValidLocale(cookieVal)) {
      return cookieVal;
    }
  }

  // 4. Server-detected locale if provided
  if (isValidLocale(serverInitialLocale)) {
    return serverInitialLocale;
  }

  // 5. Browser language settings
  if (typeof navigator !== "undefined") {
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const lang of languages) {
      if (!lang) continue;
      const lower = lang.toLowerCase();
      if (lower.startsWith("id") || lower.startsWith("in")) {
        return "id";
      }
      if (lower.startsWith("en")) {
        return "en";
      }
    }
  }

  // 6. Timezone fallback
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && INDONESIAN_TIMEZONES.has(tz)) {
      return "id";
    }
  } catch {
    // Ignore Intl errors
  }

  return DEFAULT_LOCALE;
}

export function persistClientLocale(locale: Locale): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
      window.localStorage.setItem(LEGACY_LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignore storage access errors
    }
  }

  if (typeof document !== "undefined") {
    const maxAge = 60 * 60 * 24 * 365; // 1 tahun
    const secureFlag = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secureFlag}`;
    document.documentElement.lang = locale;
  }
}
