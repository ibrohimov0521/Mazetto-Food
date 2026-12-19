"use client";

import { NextIntlClientProvider } from "next-intl";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import uz from "@/messages/uz.json";

export type TelegramLanguage = "uz" | "ru";
const languageKey = "mazetto.telegram.locale";
const LanguageContext = createContext<{
  locale: TelegramLanguage;
  setLocale: (locale: TelegramLanguage) => void;
  languageError: boolean;
} | null>(null);

export function useTelegramLanguage() {
  const language = useContext(LanguageContext);
  if (!language) throw new Error("Telegram language provider is missing");
  return language;
}

export function TelegramLocale({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<{ locale: TelegramLanguage; messages: typeof uz }>({ locale: "uz", messages: uz });
  const [languageError, setLanguageError] = useState(false);
  const revision = useRef(0);

  const setLocale = useCallback((next: TelegramLanguage) => {
    const current = ++revision.current;
    // Do not make Uzbek/default visitors download a second complete dictionary.
    const activate = (messages: typeof uz) => {
      if (revision.current !== current) return;
      setActive({ locale: next, messages });
      setLanguageError(false);
      try { localStorage.setItem(languageKey, next); } catch { /* local preference is optional */ }
    };
    if (next === "uz") activate(uz);
    else void import("@/messages/ru.json").then(({ default: ru }) => activate(ru)).catch(() => {
      if (revision.current === current) setLanguageError(true);
    });
  }, []);

  useEffect(() => {
    let saved = "";
    try { saved = localStorage.getItem(languageKey) ?? ""; } catch { /* keep Uzbek */ }
    if (saved === "ru") setLocale("ru");
    return () => { revision.current++; };
  }, [setLocale]);

  useEffect(() => {
    document.documentElement.lang = active.locale;
  }, [active.locale]);

  return (
    <LanguageContext.Provider value={{ locale: active.locale, setLocale, languageError }}>
      <NextIntlClientProvider locale={active.locale} messages={active.messages} timeZone="Asia/Tashkent">
        {children}
      </NextIntlClientProvider>
    </LanguageContext.Provider>
  );
}
