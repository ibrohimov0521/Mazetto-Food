"use client";

import { useLocale, useTranslations } from "next-intl";
import { getPathname, usePathname, useRouter } from "../i18n/navigation";
import { defaultLocale, type CustomerLocale } from "../i18n/config";
import styles from "./locale-switcher.module.css";

export function LocaleSwitcher() {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("LocaleSwitcher");

  function changeLocale(nextLocale: CustomerLocale) {
    if (nextLocale === locale) return;
    const { search, hash } = window.location;
    // The app router drops fragments when /uz/... redirects to its canonical
    // unprefixed URL. A browser redirect keeps the fragment and locale cookie.
    if (hash && nextLocale === defaultLocale) {
      const url = getPathname({ href: pathname, locale: nextLocale, forcePrefix: true });
      window.location.replace(url + search + hash);
      return;
    }
    router.replace(pathname + search + hash, { locale: nextLocale });
  }

  return (
    <div
      aria-label={t("ariaLabel")}
      className={`mf-locale-switch ${styles.switcher}`}
      data-locale={locale}
      role="group"
    >
      {(["uz", "ru"] as const).map((option) => (
        <button
          aria-pressed={locale === option}
          className={styles.option}
          key={option}
          lang={option}
          onClick={() => changeLocale(option)}
          title={option === "uz" ? "O‘zbekcha" : "Русский"}
          type="button"
        >
          {option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
