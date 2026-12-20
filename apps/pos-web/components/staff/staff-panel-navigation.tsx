"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Banknote,
  ChefHat,
  Clock3,
  History,
} from "lucide-react";
import { canAccessStaffWorkspace, hasPermission, type AuthUser } from "../../lib/auth";
import { apiFetch } from "../../lib/api";
import { calculateOutstandingPaymentBalance } from "../../lib/payment-balance.mjs";
import styles from "./staff.module.css";

const cashierQueueChanged = "mazetto:cashier-queue-change";

export function notifyCashierQueueChanged() {
  window.dispatchEvent(new Event(cashierQueueChanged));
}

type QueuedOrder = {
  status: string;
  paymentStatus: string;
  type: string;
  total: string;
  payments: Parameters<typeof calculateOutstandingPaymentBalance>[1];
};

function useRemainingPayments(user: AuthUser | null, pathname: string) {
  const enabled = canAccessStaffWorkspace(user, "/pos/payment") && hasPermission(user, "ORDER_VIEW");
  const scope = enabled && user ? `${user.id}:${user.branchId}` : null;
  const [result, setResult] = useState<{ scope: string; unpaid: boolean } | null>(null);

  useEffect(() => {
    if (!scope) return;
    let stopped = false;
    let pending: AbortController | null = null;
    let refreshRequested = false;

    async function refresh() {
      if (!scope || stopped || document.visibilityState === "hidden") return;
      if (pending) { refreshRequested = true; return; }
      const controller = new AbortController();
      pending = controller;
      try {
        const limit = 20;
        const signal = requestSignal(8_000, controller.signal);
        for (let offset = 0; ; offset += limit) {
          const params = new URLSearchParams({
            paymentStatus: "PENDING",
            excludeStatus: "CANCELLED",
            excludeType: "DELIVERY",
            limit: String(limit),
            offset: String(offset),
          });
          const page = await apiFetch<QueuedOrder[]>(`/orders?${params}`, { cache: "no-store", signal });
          const unpaid = page.some((order) =>
            order.paymentStatus === "PENDING" && order.status !== "CANCELLED" && order.type !== "DELIVERY" &&
            (calculateOutstandingPaymentBalance(order.total, order.payments)?.outstanding ?? 0) > 0,
          );
          if (unpaid || page.length < limit) {
            if (!stopped) setResult({ scope, unpaid });
            return;
          }
        }
      } catch {
        // A failed lookup is not evidence of an unpaid balance.
        if (!stopped && !controller.signal.aborted) setResult(null);
      } finally {
        pending = null;
        if (refreshRequested) {
          refreshRequested = false;
          void refresh();
        }
      }
    }

    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    const visible = () => void refresh();
    const visibility = () => {
      if (document.visibilityState === "hidden") pending?.abort();
      else visible();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visible);
    window.addEventListener(cashierQueueChanged, visible);
    return () => {
      stopped = true;
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visible);
      window.removeEventListener(cashierQueueChanged, visible);
    };
  }, [scope, pathname]);

  return scope !== null && result?.scope === scope && result.unpaid;
}

export function CashierWorkspaceNavigation({ user }: { user: AuthUser | null }) {
  const pathname = usePathname() ?? "";
  const remaining = useRemainingPayments(user, pathname);
  const entries = [
    { href: "/pos/payment", label: "Qolgan to‘lovlar", icon: Banknote },
    { href: "/pos/history", label: "Tarix", icon: History },
    { href: "/shift", label: "Smena", icon: Clock3 },
  ].filter(({ href }) => canAccessStaffWorkspace(user, href));
  if (!entries.length) return null;

  return (
    <nav aria-label="Kassa bo‘limlari" className="mz-cashier-header-nav">
      {entries.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        const hasBadge = href === "/pos/payment" && remaining;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            aria-label={hasBadge ? `${label}: to‘lanmagan buyurtmalar bor` : label}
            href={href}
            key={href}
            title={label}
          >
            <Icon aria-hidden="true" size={16} />
            <span>{label}</span>
            {hasBadge ? <span aria-hidden="true" className="mz-cashier-payment-badge" data-unpaid-payment-badge /> : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function KitchenWorkspaceNavigation({
  onNavigate,
}: {
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const entries = [
    { href: "/kitchen", label: "Navbat", icon: ChefHat },
    { href: "/kitchen/history", label: "Tarix", icon: History },
  ];

  return (
    <nav aria-label="Oshxona bo'limlari" className={styles.panelNavigation} data-desktop-subnav>
      <section className={styles.panelGroup}>
        <p className={styles.panelGroupLabel}>Oshxona</p>
        <div className={styles.panelGroupItems}>
          {entries.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/kitchen"
                ? pathname === href
                : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={styles.panelLink}
                data-active={active}
                href={href}
                key={href}
                onClick={() => onNavigate?.()}
              >
                <Icon aria-hidden="true" size={18} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </section>
    </nav>
  );
}
