import type { Metadata } from "next";
import { KitchenTvWorkspaceGate } from "../components/auth/kitchen-tv-workspace-gate";
import { AuthProvider } from "../components/auth/auth-provider";
import { KeyboardShortcuts } from "../components/keyboard-shortcuts";
import { StaffAppearanceRuntime } from "../components/auth/staff-appearance";
import { staffThemeBootstrap } from "../lib/staff-appearance";
import "./globals.css";
import "./search-input.css";

export const metadata: Metadata = {
  title: {
    default: "Mazetto Food boshqaruv paneli",
    template: "%s | Mazetto Food",
  },
  description:
    "Mazetto Food xodimlari uchun kassa, oshxona, kuryer va admin boshqaruv paneli.",
  applicationName: "Mazetto Food",
  icons: {
    icon: [
      {
        url: "/brand/mazetto-m-icon-192-v2.png",
        type: "image/png",
        sizes: "192x192",
      },
      {
        url: "/brand/mazetto-icon-512.png",
        type: "image/png",
        sizes: "512x512",
      },
    ],
    shortcut: [
      {
        url: "/brand/mazetto-m-icon-192-v2.png",
        type: "image/png",
        sizes: "192x192",
      },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="uz" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: staffThemeBootstrap }} />
      </head>
      <body>
        <AuthProvider>
          <StaffAppearanceRuntime />
          <KitchenTvWorkspaceGate>
            <KeyboardShortcuts />
            {children}
          </KitchenTvWorkspaceGate>
        </AuthProvider>
      </body>
    </html>
  );
}
