"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "@/i18n/navigation";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import { cartAriaLabel, isNavActive } from "../lib/storefront-navigation";
import { BrandLogo } from "./brand-logo";
import { LocaleSwitcher } from "./locale-switcher";
import styles from "./eclipse-theme.module.css";
import { ActiveCustomerOrders } from "./active-customer-orders";
import { ShoppingBag, UserRound, ReceiptText, Check } from "lucide-react";
import { formatMoney, useCart, type CartFlight } from "../lib/cart";

export function SiteShell({ children, bottomDock }: { children: React.ReactNode; bottomDock?: "product" | "cart" | undefined }) {
  const t = useTranslations("Customer");
  const navigation = useTranslations("Navigation");
  const locale = useLocale();
  const pathname = usePathname();
  const isCheckout = pathname === "/checkout" || pathname.startsWith("/checkout/");
  const { cartFlight, finishCartFlight, items, subtotal, toastMessage } = useCart();
  const compactCartNotice = Boolean(toastMessage && / savatga qo['‘’]shildi$/u.test(toastMessage));
  const itemCount = items.reduce((count, item) => count + item.quantity, 0);

  return (
    <main className="mf-shell mf-app-shell min-h-screen" data-customer-surface={pathname === "/" ? "home" : pathname.startsWith("/menu") ? "menu" : "account"} data-checkout={isCheckout || undefined} data-bottom-dock={bottomDock}>
        <header className="mf-topbar relative top-0 z-20 border-b pt-[env(safe-area-inset-top)] md:sticky">
          <div className="mf-header-inner mf-page-gutter flex items-center justify-between gap-3">
            <Link aria-label={t("mazetto_food_bosh_sahifa_2182bd78")} className="mf-header-logo shrink-0" href="/">
              <BrandLogo className="h-full w-full" priority sizes="(max-width: 767px) 240px, 220px" />
            </Link>
            <nav className="hidden min-w-0 flex-1 items-center justify-end gap-1 text-xs font-bold md:flex md:gap-2 md:text-sm">
              <Link aria-current={isNavActive(pathname, "/menu") ? "page" : undefined} className={topNavClass(isNavActive(pathname, "/menu"))} href="/menu">{navigation("menu")}</Link>
              <Link aria-current={isNavActive(pathname, "/cart") ? "page" : undefined} aria-label={cartAriaLabel(itemCount, subtotal, locale)} data-cart-target="true" className="pressable ripple mf-button-primary grid min-w-[9.75rem] shrink-0 grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-2 whitespace-nowrap px-4 py-2" href="/cart">
                <ShoppingBag aria-hidden="true" size={20} />
                <span className="block min-w-0 text-center">{items.length ? formatMoney(subtotal, locale) : navigation("cart")}</span>
              </Link>
            </nav>
            <div className="flex shrink-0 items-center gap-2">
              <ThemeToggle />
              <LocaleSwitcher />
              <details className="mf-account-menu">
                <summary aria-label={navigation("profile")}><UserRound size={20} aria-hidden="true" /></summary>
                <nav aria-label={navigation("profile")}>
                  <Link href="/profile"><UserRound size={18} aria-hidden="true" />{navigation("profile")}</Link>
                  <Link href="/orders"><ReceiptText size={18} aria-hidden="true" />{navigation("orders")}</Link>
                </nav>
              </details>
            </div>
          </div>
        </header>
        <div className="mf-route-content">{(pathname === "/" || pathname === "/menu") && <ActiveCustomerOrders />}{children}</div>
        <CartFlightOverlay flight={cartFlight} onDone={finishCartFlight} />
        {toastMessage ? (
          <div
            role="status"
            className={"mf-toast mf-shell-toast mf-toast-enter fixed inset-x-4 bottom-[calc(var(--mf-bottom-nav-space)+env(safe-area-inset-bottom)+0.5rem)] z-50 mx-auto max-w-sm rounded-xl px-4 py-3 text-sm font-bold md:bottom-5" + (compactCartNotice ? " mf-cart-added-toast" : "")}
          >
            {compactCartNotice ? <>
              <span className="sr-only">{localizeCustomerCopy(toastMessage, locale)}</span>
              <span aria-hidden="true" className="mf-cart-added-copy"><Check size={17} strokeWidth={2.5} />{locale === "ru" ? "Добавлено в корзину" : "Savatga qo‘shildi"}</span>
            </> : localizeCustomerCopy(toastMessage, locale)}
          </div>
        ) : null}
      </main>
  );
}

const themeKey = "mazetto.customer.theme";

function ThemeToggle() {
  const navigation = useTranslations("Navigation");
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const theme = document.documentElement.dataset.mazeTheme;
      setDark(theme === "dark" || (theme !== "light" && system.matches));
    };
    sync();
    system.addEventListener("change", sync);
    return () => system.removeEventListener("change", sync);
  }, []);

  function toggle() {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.mazeTheme = theme;
    try {
      window.localStorage.setItem(themeKey, theme);
    } catch {
      // In private browsing the choice can still apply to this page.
    }
    setDark(!dark);
  }

  return (
    <button
      aria-label={navigation("darkMode")}
      aria-pressed={dark}
      className={styles.button}
      data-eclipse-theme=""
      onClick={toggle}
      type="button"
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.sun} />
        <span className={styles.moon} />
      </span>
    </button>
  );
}

function topNavClass(active: boolean): string {
  return `pressable ripple mf-top-nav-link shrink-0 whitespace-nowrap px-3 py-2 transition-colors ${active ? "is-active" : ""}`;
}

function CartFlightOverlay({ flight, onDone }: { flight: CartFlight | null; onDone: () => void }) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [target, setTarget] = useState<DOMRect | null>(null);
  // The cart context hands back a fresh callback every render, so the flight
  // effects read it through a ref instead of restarting on each one.
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (!flight) {
      setTarget(null);
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      doneRef.current();
      return;
    }

    const targets = Array.from(document.querySelectorAll<HTMLElement>("[data-cart-target]")).reverse();
    const visibleTarget = targets.find((target) => {
      const rect = target.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    setTarget(visibleTarget?.getBoundingClientRect() ?? null);
  }, [flight]);

  useEffect(() => {
    const image = imageRef.current;
    if (!flight || !target || !image) {
      return;
    }

    const deltaX = target.left + target.width / 2 - (flight.source.left + flight.source.width / 2);
    const deltaY = target.top + target.height / 2 - (flight.source.top + flight.source.height / 2);
    const animation = image.animate(
      [
        { offset: 0, opacity: 0.92, transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)" },
        { offset: 0.5, opacity: 1, transform: `translate3d(${deltaX * 0.5}px, ${deltaY * 0.5}px, 0) scale(0.72) rotate(-8deg)` },
        { offset: 1, opacity: 0, transform: `translate3d(${deltaX}px, ${deltaY}px, 0) scale(0.18) rotate(10deg)` },
      ],
      { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );

    animation.onfinish = () => doneRef.current();
    return () => animation.cancel();
  }, [flight, target]);

  if (!flight || !target || !flight.imageUrl) {
    return null;
  }

  return (
    <img
      alt=""
      className="pointer-events-none fixed z-[60] rounded-2xl object-cover opacity-0 shadow-[0_18px_45px_rgba(245,207,0,0.28)] will-change-transform"
      ref={imageRef}
      src={flight.imageUrl}
      style={{
        height: flight.source.height,
        left: flight.source.left,
        top: flight.source.top,
        width: flight.source.width,
      }}
    />
  );
}
