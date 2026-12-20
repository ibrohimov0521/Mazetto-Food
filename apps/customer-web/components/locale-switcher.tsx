"use client";

import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "../i18n/navigation";
import type { CustomerLocale } from "../i18n/config";

export function LocaleSwitcher() {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("LocaleSwitcher");

  function changeLocale(nextLocale: CustomerLocale) {
    if (nextLocale === locale) return;
    router.replace(`${pathname}${window.location.search}${window.location.hash}`, {
      locale: nextLocale,
    });
  }

  return (
    <div
      aria-label={t("ariaLabel")}
      className="mf-locale-switch inline-flex shrink-0 items-center rounded-lg p-0.5"
      role="group"
    >
      {(["uz", "ru"] as const).map((option) => (
        <button
          aria-pressed={locale === option}
          className="min-h-11 min-w-11 rounded-md px-2 text-xs font-bold transition-colors"
          key={option}
          onClick={() => changeLocale(option)}
          type="button"
        >
          {option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
