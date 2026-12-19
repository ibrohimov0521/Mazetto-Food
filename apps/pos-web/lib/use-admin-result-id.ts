"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Key = "productId" | "customerId" | "staffId" | "receiptId";

/** Only opaque record IDs, never search text or customer contact data, belong in these links. */
export function useAdminResultId(key: Key) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const raw = params.get(key);
  const id = raw && /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : "";
  function clear() {
    if (!raw) return;
    const next = new URLSearchParams(params);
    next.delete(key);
    router.replace(next.size ? pathname + "?" + next : pathname, { scroll: false });
  }
  return { id, clear };
}
