"use client";

import { PanelRecovery } from "../components/panel-recovery";

export default function GlobalPanelError({ reset, retry }: { reset: () => void; retry?: () => void }) {
  return (
    <html lang="uz">
      <body style={{ minHeight: "100vh", margin: 0, fontFamily: "system-ui, sans-serif" }}>
        <PanelRecovery scope="application" retry={retry ?? reset} />
      </body>
    </html>
  );
}
