import type { Metadata } from "next";
import { TelegramMenu } from "./telegram-menu";

export const metadata: Metadata = {
  title: "Telegram menyusi",
  robots: { index: false, follow: false },
};

export default function TelegramMenuPage() {
  return <TelegramMenu />;
}
