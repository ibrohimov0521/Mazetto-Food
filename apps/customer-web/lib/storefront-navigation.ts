import { formatMoney } from "./cart";
import { formatStorefrontProductCount } from "./storefront-format.mjs";

export function cartAriaLabel(itemCount: number, subtotal: number, locale: string): string {
  if (!itemCount) return locale === "ru" ? "Корзина" : "Savat";
  const total = formatMoney(subtotal, locale);
  return (locale === "ru" ? "Корзина, итого " : "Savat, jami ") + total + ", " + formatStorefrontProductCount(itemCount, locale);
}

export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }

  if (href === "/menu") {
    return pathname.startsWith("/menu") || pathname.startsWith("/product");
  }

  if (href === "/orders") {
    return pathname.startsWith("/orders") || pathname.startsWith("/order-success");
  }

  if (href === "/cart") {
    return pathname.startsWith("/cart") || pathname.startsWith("/checkout");
  }

  return pathname.startsWith(href);
}
