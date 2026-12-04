"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import {
  Banknote,
  ChefHat,
  Clock3,
  History,
  ShoppingBasket,
} from "lucide-react";
import { hasPermission, type AuthUser } from "../../lib/auth";
import styles from "./staff.module.css";

export function CashierWorkspaceNavigation({
  user,
  onNavigate,
}: {
  user: AuthUser | null;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [waiting, setWaiting] = useState<number | null>(null);
  const canReceivePayment = hasPermission(user, "PAYMENT_CREATE");
  const branchId = user?.branchId;
  const userId = user?.id;

  useEffect(() => {
    if (!canReceivePayment) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const { count } = await apiFetch<{ count: number }>("/orders/payment-queue-count", {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setWaiting(Number.isInteger(count) ? count : null);
      } catch {
        if (!controller.signal.aborted) setWaiting(null);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [branchId, canReceivePayment, pathname, userId]);
  const entries = [
    hasPermission(user, "POS_USE")
      ? { href: "/pos", label: "Kassa", icon: ShoppingBasket }
      : null,
    canReceivePayment
      ? {
          href: "/pos/payment",
          label: "To'lov navbati",
          icon: Banknote,
        }
      : null,
    hasPermission(user, "SHIFT_VIEW_OWN") ||
    hasPermission(user, "SHIFT_VIEW_BRANCH")
      ? { href: "/pos/history", label: "Tarix", icon: History }
      : null,
    hasPermission(user, "SHIFT_VIEW_OWN")
      ? { href: "/shift", label: "Smena", icon: Clock3 }
      : null,
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  if (!entries.length) return null;

  return (
    <nav aria-label="Kassa bo'limlari" className={styles.panelNavigation}>
      <section className={styles.panelGroup}>
        <p className={styles.panelGroupLabel}>Kassa</p>
        <div className={styles.panelGroupItems}>
          {entries.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/pos"
                ? pathname === "/pos" || pathname.startsWith("/pos/receipt/")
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
                {href === "/pos/payment" && canReceivePayment && waiting !== null ? (
                  <span className={styles.paymentQueueCount}>{waiting}</span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </section>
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
    <nav aria-label="Oshxona bo'limlari" className={styles.panelNavigation}>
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
