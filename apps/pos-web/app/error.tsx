"use client";

import { PanelRecovery } from "../components/panel-recovery";

export default function PanelPageError({ reset, retry }: { reset: () => void; retry?: () => void }) {
  return <PanelRecovery scope="page" retry={retry ?? reset} />;
}
