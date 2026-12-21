"use client";

import { useLocale as useOrderLocale } from "next-intl";
import {
  formatStorefrontMoney as orderMoney,
  formatStorefrontProductCount as orderProductCount,
} from "@/lib/storefront-format.mjs";
import checkoutStyles from "./telegram-checkout.module.css";

export type OrderLine = {
  name: string;
  variant?: string | null;
  quantity: number;
  unitPrice?: string;
  lineTotal?: string;
  modifiers?: { name: string; quantity: number; price?: string }[];
};

export function OrderLines({ items }: { items: OrderLine[] }) {
  const locale = useOrderLocale();
  if (!items.length) return null;
  return (
    <ul className={checkoutStyles.lines}>
      {items.map((item, index) => (
        <li key={index}>
          <div className={checkoutStyles.line}>
            <div>
              <strong><span aria-hidden="true">{item.quantity} × </span><span className={checkoutStyles.lineQuantityLabel}>{orderProductCount(item.quantity, locale)}: </span>{item.name}</strong>
              {item.variant && <span>{item.variant}</span>}
              {item.modifiers?.length ? (
                <small>{item.modifiers.map((modifier) =>
                  modifier.name + (modifier.quantity > 1 ? " × " + modifier.quantity : ""),
                ).join(" · ")}</small>
              ) : null}
            </div>
            {item.lineTotal !== undefined && <strong>{orderMoney(item.lineTotal, locale)}</strong>}
          </div>
        </li>
      ))}
    </ul>
  );
}
