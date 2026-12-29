import { OverlayRuntime } from "@mazetto/ui";
import { FormErrorScroll } from "@/components/form-error-scroll";
import type { Viewport } from "next";
import { TelegramLocale } from "./telegram-locale";
import "@mazetto/ui/design-tokens.css";
import "../../components/signature-type/signature-type.css";
import "../../components/search-motion.css";
import "leaflet/dist/leaflet.css";
import "../[locale]/checkout/checkout.css";
import "../../components/compact-order-controls.css";
import "../control-interactions.css";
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
      <body className={styles.body + " mz-signature-type"}>
        <FormErrorScroll />
        <OverlayRuntime />
        <TelegramLocale>{children}</TelegramLocale>
      </body>
    </html>
  );
}
