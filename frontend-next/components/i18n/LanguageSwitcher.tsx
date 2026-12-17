"use client";

import { useLanguage } from "@/lib/i18n/LanguageContext";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";

interface LanguageSwitcherProps {
  className?: string;
}

export function LanguageSwitcher({ className }: LanguageSwitcherProps) {
  const { locale, setLocale, dict } = useLanguage();

  return (
    <div
      role="group"
      aria-label={dict.common.selectLanguageAria}
      className={cn(
        "inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold",
        className,
      )}
    >
      {SUPPORTED_LOCALES.map((item: Locale) => {
        const active = locale === item;
        return (
          <button
            key={item}
            type="button"
            onClick={() => setLocale(item)}
            aria-pressed={active}
            className={cn(
              "rounded-md px-2 py-1 uppercase transition-colors cursor-pointer",
              active
                ? "bg-[#0876CD] text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900",
            )}
          >
            {item}
          </button>
        );
      })}
    </div>
  );
}
