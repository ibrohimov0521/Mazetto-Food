export const telegramStatusPresentation = {
  NEW: { label: "Yangi", tone: "warning" },
  CONFIRMED: { label: "Tasdiqlangan", tone: "warning" },
  PREPARING: { label: "Tayyorlanmoqda", tone: "warning" },
  READY: { label: "Tayyor", tone: "success" },
  EN_ROUTE: { label: "Kuryer yo‘lda", tone: "warning" },
  DELIVERED: { label: "Yetkazildi", tone: "success" },
  HANDED_OVER: { label: "Topshirildi", tone: "success" },
  SERVED: { label: "Xizmat ko‘rsatildi", tone: "neutral" },
  COMPLETED: { label: "Yakunlangan", tone: "success" },
  CANCELLED: { label: "Bekor qilingan", tone: "danger" },
  OTHER: { label: "Boshqa holat", tone: "neutral" },
} as const;

type StatusKey = keyof typeof telegramStatusPresentation;

function bucket(type: string | undefined, status: string): StatusKey {
  if (type === "DELIVERY" && status === "SERVED") return "EN_ROUTE";
  if (type === "DELIVERY" && status === "COMPLETED") return "DELIVERED";
  if (type === "TAKEAWAY" && (status === "SERVED" || status === "COMPLETED")) return "HANDED_OVER";
  if (status === "SERVED" && !type) return "OTHER";
  if (status === "NEW" || status === "CONFIRMED" || status === "PREPARING" ||
      status === "READY" || status === "SERVED" || status === "COMPLETED" || status === "CANCELLED") return status;
  return "OTHER";
}

export function telegramStatusSummary(entries: readonly { type?: string; status: string; count: number }[]) {
  const counts = new Map<StatusKey, number>();
  for (const { type, status, count } of entries) {
    const key = bucket(type, status);
    counts.set(key, (counts.get(key) ?? 0) + count);
  }
  return {
    statuses: (Object.keys(telegramStatusPresentation) as StatusKey[])
      .filter((status) => status !== "OTHER" || counts.has(status))
      .map((status) => ({ status, count: counts.get(status) ?? 0 })),
    totalStatusCount: entries.reduce((sum, entry) => sum + entry.count, 0),
    recentCompletedOrders: (counts.get("DELIVERED") ?? 0) + (counts.get("HANDED_OVER") ?? 0) + (counts.get("COMPLETED") ?? 0),
  };
}
