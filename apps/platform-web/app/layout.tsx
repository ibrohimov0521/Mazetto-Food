import { OverlayRuntime } from "../../../packages/ui/src/overlay-runtime";
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BestTeam | Boshqaruv",
  description: "BestTeam restoranlar boshqaruv markazi",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="uz"><body><OverlayRuntime />{children}</body></html>;
}
