import type { Viewport } from "next";
import Script from "next/script";
import { TelegramLocale } from "./telegram-locale";
import "leaflet/dist/leaflet.css";
import "../[locale]/checkout/checkout.css";
import styles from "./telegram-menu.module.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function TelegramLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="uz">
      <body className={styles.body}>
        <Script
          src="https://telegram.org/js/telegram-web-app.js?65"
          strategy="beforeInteractive"
        />
        <TelegramLocale>{children}</TelegramLocale>
      </body>
    </html>
  );
}
