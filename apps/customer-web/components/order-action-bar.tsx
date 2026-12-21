"use client";
import { useLocale, useTranslations } from "next-intl";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@/i18n/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { useCheckoutKeyboard } from "@/lib/use-checkout-keyboard";
import { formatStorefrontMoney } from "@/lib/storefront-format.mjs";
import "./order-action-bar.css";

type Props = {
  placement?: "cart" | "checkout";
  total?: number;
  feeLabel?: string;
  fee?: string;
  label: string;
  href?: string;
  onConfirm?: () => void;
  disabled?: boolean;
  busy?: boolean;
  totalLabel?: string;
  notice?: string | null;
};

export function OrderActionBar({
  placement = "cart",
  total,
  feeLabel,
  fee,
  label,
  href,
  onConfirm,
  disabled,
  busy,
  totalLabel,
  notice,
}: Props) {
  const t = useTranslations("Customer");
  const locale = useLocale();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [scrolling, setScrolling] = useState(false);
  const keyboardOpen = useCheckoutKeyboard();
  useEffect(() => {
    // Keep the viewport bar outside animated page containers.
    setHost(document.body);
    return () => setHost(null);
  }, []);
  useEffect(() => {
    if (placement === "cart") return;
    let previousY = window.scrollY;
    let idle = 0;
    function onScroll() {
      if (previousY === window.scrollY) return;
      previousY = window.scrollY;
      setScrolling(true);
      window.clearTimeout(idle);
      idle = window.setTimeout(() => setScrolling(false), 150);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(idle);
    };
  }, [placement]);
  if (!host) return null;
  const content = (
    <>
      <span>{label}</span>
      {busy ? (
        <LoaderCircle aria-hidden="true" className="mf-order-spinner" size={19} />
      ) : (
        <ArrowRight aria-hidden="true" size={19} />
      )}
    </>
  );
  return createPortal(
    <div
      className="mf-order-action"
      data-placement={placement}
      data-scrolling={scrolling || undefined}
      data-keyboard-open={keyboardOpen || undefined}
      role="region"
      aria-label={t("buyurtmani_yakunlash_52e18c4a")}
    >
      {notice ? (
        <p className="mf-order-action-notice" aria-hidden="true">
          {notice}
        </p>
      ) : null}
      <div className="mf-order-action-row" data-with-total={total !== undefined || undefined}>
        {total !== undefined ? (
          <div className="mf-order-action-total" aria-live="polite" aria-atomic="true">
            {fee && feeLabel ? (
              <span className="mf-order-action-fee">{feeLabel}: {fee}</span>
            ) : null}
            <strong>
              <span>{totalLabel ?? t("jami_52cea6a5")}: </span>
              <span className="mf-order-action-money">{formatStorefrontMoney(total, locale)}</span>
            </strong>
          </div>
        ) : null}
        {href ? (
          <Link className="mf-order-action-button" href={href}>
            {content}
          </Link>
        ) : (
          <button
            className="mf-order-action-button"
            type="button"
            disabled={disabled}
            aria-busy={busy}
            data-form-error-trigger={placement === "checkout" ? "customer-checkout-errors" : undefined}
            onClick={onConfirm}
          >
            {content}
          </button>
        )}
      </div>
    </div>,
    host,
  );
}
