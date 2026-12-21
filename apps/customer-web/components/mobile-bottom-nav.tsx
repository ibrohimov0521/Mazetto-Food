"use client";

import type { CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { House, ReceiptText, ShoppingBag, UserRound, UtensilsCrossed } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { useCart } from "../lib/cart";
import { cartAriaLabel, isNavActive } from "../lib/storefront-navigation";

const tabs = [
  { href: "/", label: "home", shortLabel: "homeShort", icon: House },
  { href: "/menu", label: "menu", shortLabel: "menu", icon: UtensilsCrossed },
  { href: "/cart", label: "cart", shortLabel: "cart", icon: ShoppingBag },
  { href: "/orders", label: "orders", shortLabel: "orderShort", icon: ReceiptText },
  { href: "/profile", label: "profile", shortLabel: "profile", icon: UserRound },
] as const;

export function MobileBottomNav() {
  const pathname = usePathname();
  const locale = useLocale();
  const navigation = useTranslations("Navigation");
  const t = useTranslations("Customer");
  const { items, subtotal } = useCart();
  const itemCount = items.reduce((count, item) => count + item.quantity, 0);
  const activeIndex = tabs.findIndex(({ href }) => isNavActive(pathname, href));
  // These screens keep their existing purchase dock instead of global tabs.
  const hasPurchaseDock =
    pathname === "/checkout" || pathname.startsWith("/checkout/") ||
    pathname.startsWith("/product/") || (pathname === "/cart" && itemCount > 0);

  if (hasPurchaseDock || activeIndex < 0) return null;

  return (
    <nav aria-label={t("asosiy_navigatsiya_e68de837")} className="mf-bottom-nav mf-sliding-nav">
      <div className="mf-bottom-nav-items" style={{ "--mf-active-index": activeIndex } as CSSProperties}>
        <span className="mf-nav-indicator" aria-hidden="true" />
        {tabs.map(({ href, label, shortLabel, icon: Icon }, index) => {
          const cart = href === "/cart";
          return (
            <Link
              key={href}
              href={href}
              aria-current={index === activeIndex ? "page" : undefined}
              aria-label={cart ? cartAriaLabel(itemCount, subtotal, locale) : navigation(label)}
              className={cart ? "mf-mobile-nav-link mf-nav-cart" : "mf-mobile-nav-link"}
              data-cart-target={cart ? "true" : undefined}
            >
              <span className="mf-mobile-nav-icon">
                <Icon aria-hidden="true" size={20} />
                {cart && itemCount > 0 ? (
                  <span aria-hidden="true" className="mf-mobile-nav-count">{itemCount > 99 ? "99+" : itemCount}</span>
                ) : null}
              </span>
              <span className="mf-mobile-nav-label">{navigation(shortLabel)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
