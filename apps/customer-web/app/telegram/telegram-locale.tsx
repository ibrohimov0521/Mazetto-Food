"use client";

import { NextIntlClientProvider } from "next-intl";
import uz from "@/messages/uz.json";

export function TelegramLocale({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider locale="uz" messages={uz} timeZone="Asia/Tashkent">
      {children}
    </NextIntlClientProvider>
  );
}
